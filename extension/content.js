// Content script for Agent in Chrome extension.
// Injected into every page. Provides:
// - Accessibility tree generation (read_page)
// - Element ref mapping with WeakRef (persistent across calls)
// - Form input handling
// - Page text extraction
// - Element finding by text/attributes

(function () {
  if (window.__unblockedChromeLoaded) return;
  window.__unblockedChromeLoaded = true;

  // --- Element reference map ---
  // Persistent ref IDs stored as WeakRefs so GC still works
  let refCounter = 0;
  const elementMap = {}; // refId -> WeakRef<Element>
  const reverseMap = new WeakMap(); // Element -> refId
  let currentIndexedElements = [];
  let autoAdvanceController = null;
  let autoAdvanceLast = { active: false, advances: 0, reason: "not started" };

  function getOrAssignRef(el) {
    const existing = reverseMap.get(el);
    if (existing && elementMap[existing]?.deref() === el) return existing;
    const ref = `ref_${++refCounter}`;
    elementMap[ref] = new WeakRef(el);
    reverseMap.set(el, ref);
    return ref;
  }

  function resolveRef(refId) {
    if (/^\d+$/.test(String(refId))) {
      const el = currentIndexedElements[Number(refId) - 1]?.el;
      return el?.isConnected ? el : null;
    }
    const wr = elementMap[refId];
    if (!wr) return null;
    const el = wr.deref();
    if (!el) {
      delete elementMap[refId];
      return null;
    }
    return el;
  }

  // --- ARIA role mapping ---
  const TAG_TO_ROLE = {
    a: "link",
    button: "button",
    input: "textbox",
    textarea: "textbox",
    select: "combobox",
    img: "img",
    h1: "heading",
    h2: "heading",
    h3: "heading",
    h4: "heading",
    h5: "heading",
    h6: "heading",
    nav: "navigation",
    main: "main",
    header: "banner",
    footer: "contentinfo",
    aside: "complementary",
    form: "form",
    table: "table",
    tr: "row",
    th: "columnheader",
    td: "cell",
    ul: "list",
    ol: "list",
    li: "listitem",
    dialog: "dialog",
    details: "group",
    summary: "button",
    progress: "progressbar",
    meter: "meter",
    video: "video",
    audio: "audio",
    section: "region",
    article: "article",
  };

  function getRole(el) {
    if (el.getAttribute("role")) return el.getAttribute("role");
    const tag = el.tagName.toLowerCase();
    if (tag === "input") {
      const type = (el.type || "text").toLowerCase();
      const typeRoles = {
        checkbox: "checkbox",
        radio: "radio",
        range: "slider",
        button: "button",
        submit: "button",
        reset: "button",
        search: "searchbox",
        number: "spinbutton",
      };
      return typeRoles[type] || "textbox";
    }
    return TAG_TO_ROLE[tag] || null;
  }

  // --- Accessible name ---
  function getAccessibleName(el) {
    // Priority: aria-label > aria-labelledby > placeholder > title > alt > label > text
    const ariaLabel = el.getAttribute("aria-label");
    if (ariaLabel) return ariaLabel.trim();

    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const names = labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent?.trim())
        .filter(Boolean);
      if (names.length) return names.join(" ");
    }

    // typeof guards: a <form> (or <fieldset>) exposes its named controls as
    // properties via a [LegacyOverrideBuiltIns] named getter, so an
    // <input name="title"> makes form.title the ELEMENT, not the string —
    // and .trim() on it throws, taking down read_page/find for the whole
    // page. Same shadowing applies to placeholder and alt.
    if (typeof el.placeholder === "string" && el.placeholder) return el.placeholder.trim();
    if (typeof el.title === "string" && el.title) return el.title.trim();
    if (typeof el.alt === "string" && el.alt) return el.alt.trim();

    // Associated <label>
    if (el.id) {
      const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (label) return label.textContent.trim();
    }
    if (el.closest("label")) {
      const labelText = el.closest("label").textContent.trim();
      if (labelText) return labelText;
    }

    // Direct text content (only for leaf-ish elements)
    const tag = el.tagName.toLowerCase();
    if (["a", "button", "h1", "h2", "h3", "h4", "h5", "h6", "li", "summary", "label", "th", "td", "span"].includes(tag)) {
      const text = el.textContent?.trim();
      if (text && text.length < 200) return text;
    }

    return "";
  }

  // --- Interactivity check ---
  // Toggle state, in the compact one-line form. Small models decide "did my
  // click work?" from this line, so pressed/checked must be visible, not only
  // for form inputs.
  function describeState(el) {
    const tag = el.tagName.toLowerCase();
    const parts = [];
    if (tag === "input" && ["checkbox", "radio"].includes(el.type)) {
      parts.push(el.checked ? "checked" : "unchecked");
    }
    const pressed = el.getAttribute("aria-pressed");
    if (pressed !== null) parts.push(`${pressed === "true" ? "pressed" : "not-pressed"}`);
    const selected = el.getAttribute("aria-selected");
    if (selected !== null) parts.push(`selected=${selected}`);
    const expanded = el.getAttribute("aria-expanded");
    if (expanded !== null) parts.push(`expanded=${expanded}`);
    if (el.disabled || el.getAttribute("aria-disabled") === "true") parts.push("disabled");
    if (el.value && ["input", "textarea"].includes(tag) && el.type !== "password") {
      parts.push(`value="${String(el.value).slice(0, 40)}"`);
    }
    return parts.length ? " " + parts.join(" ") : "";
  }

  function isInteractive(el) {
    const tag = el.tagName.toLowerCase();
    if (el.matches(":disabled") || el.getAttribute("aria-disabled") === "true") return false;
    if (tag === "input" && el.type === "hidden") return false;
    if ((tag === "a" && el.hasAttribute("href")) ||
        ["button", "input", "textarea", "select", "summary"].includes(tag)) return true;
    if ((tag === "audio" || tag === "video") && el.hasAttribute("controls")) return true;
    if (el.getAttribute("role") && ["button", "link", "textbox", "checkbox", "radio", "tab", "menuitem", "switch", "combobox", "slider", "spinbutton", "searchbox", "option"].includes(el.getAttribute("role").toLowerCase())) return true;
    if (el.isContentEditable) return true;
    if (el.tabIndex >= 0) return true;
    if (typeof el.onclick === "function" || el.hasAttribute("onclick")) return true;
    return false;
  }

  // --- Visibility check ---
  function isVisible(el) {
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height || rect.right <= 0 || rect.bottom <= 0 ||
        rect.left >= window.innerWidth || rect.top >= window.innerHeight) return false;
    let visibleRect = {
      left: Math.max(0, rect.left),
      top: Math.max(0, rect.top),
      right: Math.min(window.innerWidth, rect.right),
      bottom: Math.min(window.innerHeight, rect.bottom)
    };
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" ||
          style.visibility === "collapse" || Number(style.opacity) <= 0.01 ||
          node.getAttribute("aria-hidden") === "true" ||
          style.pointerEvents === "none") return false;
      if (node !== el && node !== document.body && node !== document.documentElement &&
          /(hidden|clip|scroll|auto)/.test(
        `${style.overflow} ${style.overflowX} ${style.overflowY}`
      )) {
        const clip = node.getBoundingClientRect();
        visibleRect = {
          left: Math.max(visibleRect.left, clip.left),
          top: Math.max(visibleRect.top, clip.top),
          right: Math.min(visibleRect.right, clip.right),
          bottom: Math.min(visibleRect.bottom, clip.bottom)
        };
        if (visibleRect.right <= visibleRect.left ||
            visibleRect.bottom <= visibleRect.top) return false;
      }
    }
    return true;
  }

  // --- Accessibility tree generation ---
  function generateAccessibilityTree(options = {}) {
    const maxBytes = 700;
    const startRefId = options.ref_id || null;
    const lines = [];
    const encoder = new TextEncoder();
    let byteCount = 0;
    let truncated = false;
    currentIndexedElements = [];

    function walk(el) {
      if (truncated || !el || el.nodeType !== 1) return;

      const tag = el.tagName.toLowerCase();
      if (["script", "style", "noscript", "template"].includes(tag)) return;
      if (isInteractive(el) && isVisible(el)) {
        const ref = getOrAssignRef(el);
        const index = currentIndexedElements.length + 1;
        const role = getRole(el) || tag;
        const name = (getAccessibleName(el) || "")
          .replace(/[\u0000-\u001f\u007f]/g, " ")
          .replace(/\s+/g, " ")
          .replace(/"/g, "'")
          .trim()
          .slice(0, 48);
        const state = describeState(el);
        const line = `[${index}] ${role}${name ? ` "${name}"` : ""}${state}\n`;
        const lineBytes = encoder.encode(line).length;
        if (byteCount + lineBytes > maxBytes) {
          truncated = true;
        } else {
          currentIndexedElements.push({ index, ref, el });
          lines.push(line);
          byteCount += lineBytes;
        }
      }
      if (el.shadowRoot) {
        for (const child of el.shadowRoot.children) walk(child);
      }
      for (const child of el.children) walk(child);
    }

    let root = document.body;
    if (startRefId) {
      const el = resolveRef(startRefId);
      if (el) root = el;
      else return `Error: ref_id "${String(startRefId).slice(0, 100)}" not found.`;
    }

    walk(root);
    if (!lines.length) return "(no visible interactive elements)";
    let output = lines.join("");
    if (truncated && byteCount + 3 <= maxBytes) output += "…";
    return output;
  }

  function getIndexedElements() {
    generateAccessibilityTree();
    return currentIndexedElements.map(({ index, ref, el }) => {
      const rect = el.getBoundingClientRect();
      const left = Math.max(0, rect.left);
      const top = Math.max(0, rect.top);
      const right = Math.min(window.innerWidth, rect.right);
      const bottom = Math.min(window.innerHeight, rect.bottom);
      return {
        index,
        ref,
        x: (left + right) / 2,
        y: (top + bottom) / 2,
        role: getRole(el) || el.tagName.toLowerCase(),
        name: getAccessibleName(el).slice(0, 48)
      };
    });
  }

  // --- Page text extraction ---
  function getPageText() {
    const selectors = [
      "article",
      "main",
      '[class*="articleBody"]',
      '[class*="post-content"]',
      '[class*="entry-content"]',
      '[role="main"]',
      ".content",
      "#content",
    ];
    let source = null;
    for (const sel of selectors) {
      source = document.querySelector(sel);
      if (source) break;
    }
    if (!source) source = document.body;

    const title = document.title || "";
    const url = location.href;
    const tag = source.tagName.toLowerCase();

    // Clean text: remove script/style content, collapse whitespace
    const clone = source.cloneNode(true);
    clone.querySelectorAll("script, style, noscript, template, svg").forEach((el) => el.remove());
    const text = clone.textContent.replace(/\s+/g, " ").trim();

    return JSON.stringify({ title, url, sourceTag: tag, text: text.substring(0, 100000) });
  }

  // --- Element finding ---
  // `opts.role` / `opts.name` are the semantic-locator form: a role narrows the
  // candidate set to controls of that kind, and the name matches the accessible
  // name only. Free-text search still picks up body copy, which is how "Beğen
  // like" used to select a paragraph instead of the like button.
  function findElements(query, opts = {}) {
    const q = String(query || "").toLowerCase().trim();
    const roleFilter = String(opts.role || "").toLowerCase().trim();
    const nameFilter = String(opts.name || "").toLowerCase().trim();
    // A small model often sends several words ("beğen like"). Exact substring
    // matching then fails on a page that does have the control, costing a whole
    // turn; fall back to any-word matching before giving up.
    const words = q.split(/\s+/).filter((w) => w.length > 2);
    const matches = (haystack) =>
      haystack.includes(q) || (words.length > 1 && words.some((w) => haystack.includes(w)));
    const results = [];
    for (const entry of getIndexedElements()) {
      if (results.length >= 20) break;
      const el = resolveRef(entry.ref);
      if (!el) continue;
      const tag = el.tagName.toLowerCase();
      const role = getRole(el) || "";
      const name = getAccessibleName(el) || "";
      const text = el.textContent?.trim()?.substring(0, 200) || "";
      // Coerce to "" unless it's really a string: a form control named
      // title/placeholder/type shadows the built-in property with an ELEMENT,
      // which would stringify to "[object HTMLInputElement]" and silently
      // pollute matching (see the typeof guards in getAccessibleName).
      const placeholder = typeof el.placeholder === "string" ? el.placeholder : "";
      const ariaLabel = el.getAttribute("aria-label") || "";
      const title = typeof el.title === "string" ? el.title : "";
      const type = typeof el.type === "string" ? el.type : "";

      const searchable = `${role} ${name} ${text} ${placeholder} ${ariaLabel} ${title} ${type} ${tag}`.toLowerCase();
      const nameHaystack = `${name} ${ariaLabel} ${title} ${placeholder} ${tag}`.toLowerCase();

      if (roleFilter && (role || tag).toLowerCase() !== roleFilter) continue;
      const ok = roleFilter || nameFilter ? matches(nameHaystack) : matches(searchable);
      if (!ok) continue;
      results.push({
        index: entry.index,
        ref: entry.ref,
        role: role || tag,
        name: name || text.substring(0, 80),
        coordinates: [Math.round(entry.x), Math.round(entry.y)],
      });
    }
    return results;
  }

  // --- Form input ---

  // Find the actual input/textarea/select inside an element, traversing shadow DOM
  function findInputInside(el) {
    const tag = el.tagName.toLowerCase();
    if (["input", "textarea", "select"].includes(tag)) return el;

    // Check shadow DOM first
    const root = el.shadowRoot || el;
    const inner = root.querySelector("input, textarea, select");
    if (inner) return inner;

    // Recurse into shadow roots of children
    for (const child of root.querySelectorAll("*")) {
      if (child.shadowRoot) {
        const deep = child.shadowRoot.querySelector("input, textarea, select");
        if (deep) return deep;
      }
    }
    return null;
  }

  function setFormValue(refId, value) {
    const el = resolveRef(refId);
    if (!el) return { error: `Element ${refId} not found or was garbage collected.` };

    el.scrollIntoView({ block: "center", behavior: "instant" });

    // Resolve the actual form element (may be inside shadow DOM)
    const target = findInputInside(el) || el;
    const tag = target.tagName.toLowerCase();
    const type = (target.type || "").toLowerCase();

    if (tag === "select") {
      const opt = Array.from(target.options).find(
        (o) => o.value === String(value) || o.textContent.trim() === String(value)
      );
      if (opt) {
        target.value = opt.value;
      } else {
        target.value = String(value);
      }
    } else if (type === "checkbox" || type === "radio") {
      const shouldCheck = typeof value === "boolean" ? value : value === "true";
      if (target.checked !== shouldCheck) target.click();
      return { success: true, checked: target.checked };
    } else if (target.contentEditable === "true") {
      target.textContent = String(value);
    } else if (["input", "textarea"].includes(tag)) {
      // Use the native setter for actual input/textarea elements
      const proto = tag === "textarea" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) {
        setter.call(target, String(value));
      } else {
        target.value = String(value);
      }
    } else {
      // Fallback for unknown elements — try direct assignment
      try {
        target.value = String(value);
      } catch {
        return { error: `Cannot set value on <${tag}> element. No input found inside.` };
      }
    }

    // Dispatch events on the target (bubbles up through shadow DOM)
    target.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    target.dispatchEvent(new Event("change", { bubbles: true, composed: true }));

    return { success: true, value: target.value };
  }

  // --- What is actually at a point ---
  // A dispatched click lands on whatever occupies its coordinates, which is not
  // necessarily what the caller aimed at: the target may have scrolled out of
  // view, or something transparent may be sitting on top of it. The dispatch
  // succeeds either way, so without this a hit and a miss are indistinguishable
  // from the tool result. Runs in the isolated world, so it can also report the
  // ref of the element it found — the same ref space read_page/find hand out.
  function describePoint(x, y) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const outside = x < 0 || y < 0 || x >= vw || y >= vh;
    const el = outside ? null : document.elementFromPoint(x, y);
    if (!el) return { hit: null, outside, viewport: [vw, vh] };

    // Shadow DOM: elementFromPoint stops at the host, so walk into the shadow
    // tree to name the node that will really receive the event.
    let node = el;
    for (let depth = 0; depth < 4 && node.shadowRoot; depth++) {
      const inner = node.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === node) break;
      node = inner;
    }

    const tag = node.tagName.toLowerCase();
    const attrs = {};
    for (const a of ["id", "name", "type", "role", "data-testid", "data-test", "aria-label"]) {
      const v = node.getAttribute && node.getAttribute(a);
      if (v) attrs[a] = v.length > 40 ? v.slice(0, 40) + "…" : v;
    }
    const cls =
      typeof node.className === "string" && node.className.trim()
        ? node.className.trim().split(/\s+/).slice(0, 2).join(".")
        : "";
    const text = (node.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60);
    // Only report a ref the element already has; assigning a new one here would
    // grow the ref map on every click.
    const existing = reverseMap.get(node);
    const ref = existing && elementMap[existing]?.deref() === node ? existing : null;
    // Whether a click here can be a no-op a caller can't tell apart from a hit.
    // Flag it only when the point is on/inside a <label> whose associated
    // control is missing OR not natively activatable, AND no live interactive
    // element is present to receive the bubbled click. A click on a label with
    // a working control, or on a label under a real interactive ancestor, still
    // reaches a target and must not read as dead.
    //
    // The effective disabled state is deliberate: ctrl.disabled is the control's
    // own attribute, so it misses a control disabled by being inside a
    // <fieldset disabled>, while ctrl.matches(":disabled") reflects the real,
    // inheritable state. Testing :disabled (not :enabled) also matters because
    // :enabled only matches button/input/select/textarea/option — it would
    // wrongly mark non-disabled labelable elements like <meter>/<output>/
    // <progress> as non-activatable and flag a healthy label as dead.
    //
    // The hit must be resolved through the DOM, not just the direct
    // elementFromPoint result: labels usually wrap a <span>/<svg> child, so the
    // point often lands on the child, not the <label> itself.
    //
    // The ancestor selector matches only LIVE interactive elements: enabled form
    // controls, acted-on anchors, and interactive ARIA roles. Bare [role] would
    // match presentational/landmark roles like banner or presentation; bare
    // input/button would count a DISABLED control as "still gets the click".
    const labelEl = node.closest ? node.closest("label") : null;
    const ctrl = labelEl && labelEl.control;
    const noNativeActivation = !ctrl || ctrl.matches(":disabled");
    // [onclick]/[tabindex] must also exclude disabled controls: a disabled
    // control that happens to carry one still never receives the click.
    // ARIA roles are ASCII case-insensitive, so use the `i` flag. contenteditable
    // and media controls are natively interactive targets of their own.
    const interactiveAncestor = node.closest(
      "a[href],a[onclick]," +
      "button:enabled,input:enabled,textarea:enabled,select:enabled," +
      "summary," +
      "[onclick]:not(:disabled),[tabindex]:not(:disabled)," +
      "[contenteditable]:not([contenteditable=\"false\"]),audio[controls],video[controls]," +
      "[role=button i],[role=combobox i],[role=link i],[role=menuitem i],[role=menuitemradio i]," +
      "[role=menuitemcheckbox i],[role=option i],[role=radio i],[role=checkbox i],[role=tab i]," +
      "[role=switch i],[role=textbox i],[role=spinbutton i],[role=slider i],[role=listbox i]," +
      "[role=treeitem i]"
    );
    const deadLabel = !!labelEl && noNativeActivation && !interactiveAncestor;
    return {
      hit: { tag, attrs, cls, text, ref },
      // <html>/<body> means the point is over page background — nothing
      // interactive there, which is almost always a miss worth flagging.
      bare: tag === "html" || tag === "body",
      deadLabel,
      viewport: [vw, vh]
    };
  }

  // --- Get element coordinates for ref ---
  function getRefCoordinates(refId, opts = {}) {
    const el = resolveRef(refId);
    if (!el) return null;

    // Bring the element into view before reading its position.
    //
    // Coordinates are viewport-relative, so an element scrolled out of view has
    // coordinates that cannot be clicked at all: the dispatch lands on the
    // document root instead. That is not a reporting problem, it is a targeting
    // one — the caller named an element, and the element is reachable, it just
    // is not on screen yet. Scrolling first is what a person does, and what
    // Playwright/Puppeteer do before every click, so the click lands on what
    // was actually asked for.
    //
    // block/inline "center" (rather than the default "start") keeps the element
    // clear of sticky headers and footers, which are a common way for a
    // technically-in-viewport element to still be covered.
    let scrolledFrom = null;
    if (opts.scrollIntoView !== false) {
      const r = el.getBoundingClientRect();
      const off =
        r.left < 0 || r.top < 0 || r.right > window.innerWidth || r.bottom > window.innerHeight;
      if (off) {
        // Remember where it was, so the caller can record that a scroll
        // happened. A move this large silently changing the coordinates is
        // exactly the kind of thing a debug log has to show.
        scrolledFrom = [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)];
        try {
          el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        } catch {
          el.scrollIntoView(true);
        }
      }
    }

    const rect = el.getBoundingClientRect();
    const x = Math.round(rect.x + rect.width / 2);
    const y = Math.round(rect.y + rect.height / 2);
    // Report what is actually at the resulting point, so the caller learns when
    // something else (an overlay, a sticky bar) will receive the click. That
    // case is NOT auto-corrected: a person clicking there would hit the overlay
    // too, so silently clicking through it would be the unfaithful choice.
    let covering = null;
    if (x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight) {
      const at = document.elementFromPoint(x, y);
      if (at && at !== el && !el.contains(at) && !at.contains(el)) {
        covering = describeBrief(at);
      }
    }
    return {
      x,
      y,
      reachable: x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight,
      covering,
      scrolledFrom,
      // Reported so a click can refuse instead of dispatching into a dead
      // control: "Clicked at (x, y)" for a disabled button is a lie the caller
      // then repeats.
      disabled: !!el.disabled || el.getAttribute("aria-disabled") === "true",
      visible: isVisible(el) && rect.width > 0 && rect.height > 0,
    };
  }

  function describeBrief(el) {
    const id = el.id ? `#${el.id}` : "";
    const cls =
      typeof el.className === "string" && el.className.trim()
        ? "." + el.className.trim().split(/\s+/)[0]
        : "";
    const t = (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40);
    return `<${el.tagName.toLowerCase()}${id}${cls}>${t ? ` "${t}"` : ""}`;
  }

  function stopAutoAdvance(reason) {
    const controller = autoAdvanceController;
    if (controller) {
      clearTimeout(controller.deadline);
      clearTimeout(controller.scanTimer);
      controller.observer?.disconnect();
      for (const [video, listener] of controller.videos) {
        video.removeEventListener("ended", listener);
      }
      autoAdvanceController = null;
    }
    autoAdvanceLast = {
      active: false,
      advances: controller?.advances ?? autoAdvanceLast.advances,
      reason
    };
    return autoAdvanceLast;
  }

  function hasConfirmationPrompt() {
    return Array.from(document.querySelectorAll(
      'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"], ' +
      '[class*="modal" i], [class*="confirm" i], [class*="prompt" i]'
    )).some((el) => {
      if (!isVisible(el)) return false;
      const role = el.getAttribute("role") || "";
      const promptText = (el.innerText || el.textContent || "").trim();
      return /dialog|alertdialog/i.test(role) ||
        el.hasAttribute("aria-modal") ||
        /are you sure|confirm|approval required|approve this/i.test(promptText) ||
        (promptText.length < 300 && promptText.includes("?"));
    });
  }

  function startAutoAdvance(maxDurationSeconds = 300) {
    if (autoAdvanceController) stopAutoAdvance("restarted");
    const controller = {
      startedAt: Date.now(),
      advances: 0,
      lastActionKey: "",
      videos: new Map(),
      observer: null,
      deadline: null,
      scanTimer: null
    };
    autoAdvanceController = controller;
    autoAdvanceLast = { active: true, advances: 0, reason: "running" };

    const scan = (videoEnded = false) => {
      if (autoAdvanceController !== controller) return;
      if (Date.now() - controller.startedAt >= maxDurationSeconds * 1000) {
        stopAutoAdvance("time limit reached");
        return;
      }
      if (hasConfirmationPrompt()) {
        stopAutoAdvance("confirmation or dialog detected");
        return;
      }

      const videos = Array.from(document.querySelectorAll("video"));
      const mayAdvance = videoEnded || videos.some((video) => video.ended) || videos.length === 0;
      for (const video of videos) {
        if (controller.videos.has(video)) continue;
        const ended = () => scan(true);
        controller.videos.set(video, ended);
        video.addEventListener("ended", ended);
      }
      const candidates = Array.from(document.querySelectorAll(
        'button, a[href], [role="button"]'
      )).filter((el) => {
        if (!isVisible(el) || !isInteractive(el)) return false;
        const label = [
          el.getAttribute("aria-label"),
          el.getAttribute("title"),
          el.innerText,
          el.textContent
        ].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
        return mayAdvance &&
          /^(next(\s+(video|episode|lesson|chapter))?|continue to next|play next|forward)$/i.test(label);
      });
      if (!candidates.length) return;

      const target = candidates[0];
      const videoKey = videos.map((video) => video.currentSrc || video.src || "").join(",");
      const key = `${location.href}|${target.href || target.textContent.trim()}|${videoKey}`;
      if (key === controller.lastActionKey) return;
      if (controller.advances >= 100) {
        stopAutoAdvance("advance limit reached");
        return;
      }
      controller.lastActionKey = key;
      controller.advances += 1;
      autoAdvanceLast = { active: true, advances: controller.advances, reason: "running" };
      target.click();
    };

    const scheduleScan = () => {
      if (controller.scanTimer) return;
      controller.scanTimer = setTimeout(() => {
        controller.scanTimer = null;
        scan(false);
      }, 100);
    };
    controller.observer = new MutationObserver(scheduleScan);
    controller.observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["aria-label", "aria-modal", "aria-hidden", "class", "disabled", "src", "style"]
    });
    controller.deadline = setTimeout(
      () => stopAutoAdvance("time limit reached"),
      maxDurationSeconds * 1000
    );
    scan(false);
    return { active: !!autoAdvanceController, advances: autoAdvanceLast.advances, reason: autoAdvanceLast.reason };
  }

  // --- Message handler ---
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "generateAccessibilityTree") {
      const result = generateAccessibilityTree(msg.options || {});
      sendResponse({ result });
      return true;
    }

    if (msg.type === "getIndexedElements") {
      sendResponse({ result: getIndexedElements() });
      return true;
    }

    if (msg.type === "autoAdvance") {
      let result;
      if (msg.action === "start") {
        const duration = Math.max(1, Math.min(Number(msg.maxDurationSeconds) || 300, 600));
        result = startAutoAdvance(duration);
      } else if (msg.action === "stop") {
        result = stopAutoAdvance("stopped by request");
      } else {
        result = autoAdvanceController
          ? { active: true, advances: autoAdvanceController.advances, reason: "running" }
          : autoAdvanceLast;
      }
      sendResponse({ result });
      return true;
    }

    if (msg.type === "autoAdvanceStop") {
      sendResponse({ result: stopAutoAdvance(msg.reason || "browser dialog detected") });
      return true;
    }

    if (msg.type === "getPageText") {
      const result = getPageText();
      sendResponse({ result });
      return true;
    }

    if (msg.type === "findElements") {
      const result = findElements(msg.query, { role: msg.role, name: msg.name });
      sendResponse({ result });
      return true;
    }

    if (msg.type === "setFormValue") {
      const result = setFormValue(msg.ref, msg.value);
      sendResponse({ result });
      return true;
    }

    if (msg.type === "describePoint") {
      sendResponse({ result: describePoint(msg.x, msg.y) });
      return true;
    }

    if (msg.type === "getRefCoordinates") {
      const result = getRefCoordinates(msg.ref, { scrollIntoView: msg.scrollIntoView });
      sendResponse({ result });
      return true;
    }

    // Resolve a ref in THIS (isolated) world — where resolveRef/elementMap live —
    // and stamp a DOM attribute on the element so the background page can find it
    // via CDP. CDP Runtime.evaluate runs in the page's MAIN world and cannot see
    // window.__unblockedChrome, so a main-world resolveRef always returns null;
    // the DOM is shared across worlds, so an attribute set here IS visible to CDP.
    // Used by file_upload / upload_image to reach a (possibly hidden) file input.
    if (msg.type === "markElementForUpload") {
      const el = resolveRef(msg.ref);
      if (!el) {
        sendResponse({ ok: false });
        return true;
      }
      const isFileInput =
        el.tagName &&
        el.tagName.toLowerCase() === "input" &&
        (el.type || "").toLowerCase() === "file";
      try { el.setAttribute("data-ocic-upload-target", "1"); } catch {}
      try { el.scrollIntoView({ block: "center", behavior: "instant" }); } catch {}
      sendResponse({ ok: true, isFileInput, tag: el.tagName.toLowerCase() });
      return true;
    }

    if (msg.type === "unmarkElementForUpload") {
      try {
        document
          .querySelectorAll("[data-ocic-upload-target]")
          .forEach((e) => e.removeAttribute("data-ocic-upload-target"));
      } catch {}
      sendResponse({ ok: true });
      return true;
    }

    if (msg.type === "describeRef") {
      const el = resolveRef(msg.ref);
      const result = el
        ? {
            ok: true,
            role: getRole(el) || el.tagName.toLowerCase(),
            name: (getAccessibleName(el) || "").replace(/\s+/g, " ").trim().slice(0, 48),
            state: describeState(el),
            visible: isVisible(el),
            enabled: !el.disabled && el.getAttribute("aria-disabled") !== "true",
            checked:
              typeof el.checked === "boolean" ? el.checked : null,
            pressed: el.getAttribute("aria-pressed")
          }
        : { ok: false };
      sendResponse({ result });
      return true;
    }

    if (msg.type === "visualCursor") {
      updateVisualCursor(msg.action, msg.x, msg.y);
      sendResponse({ ok: true });
      return true;
    }

    if (msg.type === "workingIndicator") {
      updateWorkingIndicator(!!msg.active);
      sendResponse({ ok: true });
      return true;
    }

    return false;
  });

  // --- "Agent is working on this page" frame ---
  //
  // The tab-group title is only visible from the tab strip; while the agent is
  // driving a page the operator is usually looking at the page. This is the
  // in-page equivalent: a blue edge glow plus a small pill, shown while a tool
  // call runs and for a moment after, so a fast call still reads as activity.
  let workingState = null;

  function ensureWorkingIndicator() {
    if (workingState && document.documentElement.contains(workingState.host)) {
      return workingState;
    }
    // Renkler theme.js'ten gelir (manifest onu content.js'ten önce yükler);
    // yine de eksiklik halinde eski sabit değerlere düşülür.
    const T = self.AGENT_THEME || {
      ringRGB: "147, 197, 253", glowRGB: "96, 165, 250", pulseRGB: "37, 99, 235",
      pulseSoftRGB: "59, 130, 246", paleRGB: "219, 234, 254", burstRGB: "191, 219, 254",
      pillGradient: "linear-gradient(135deg, #1d4ed8 0%, #2563eb 45%, #6366f1 100%)"
    };
    const host = document.createElement("div");
    host.id = "__agy_working_host";
    host.style.cssText =
      "position:fixed;inset:0;pointer-events:none;z-index:2147483646;overflow:hidden;";
    const shadow = host.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = `
      .agent-frame {
        position: fixed;
        inset: 0;
        pointer-events: none;
        border: 2px solid rgba(${T.ringRGB}, 0.9);
        overflow: hidden;
        opacity: 0;
        transition: opacity 280ms ease;
        animation: agyFramePulse 2.6s ease-in-out infinite;
      }
      .agent-frame::before {
        content: "";
        position: absolute;
        inset: 0;
        background:
          radial-gradient(180px 180px at 0% 0%, rgba(${T.glowRGB}, 0.75), transparent 70%),
          radial-gradient(180px 180px at 100% 0%, rgba(${T.glowRGB}, 0.75), transparent 70%),
          radial-gradient(180px 180px at 0% 100%, rgba(${T.glowRGB}, 0.75), transparent 70%),
          radial-gradient(180px 180px at 100% 100%, rgba(${T.glowRGB}, 0.75), transparent 70%);
        animation: agyCorners 2.6s ease-in-out infinite;
      }
      .agent-frame.on { opacity: 1; }
      .agent-frame.burst { animation: agentBurst 700ms ease-out; }
      @keyframes agyFramePulse {
        0%, 100% { box-shadow: inset 0 0 0 1px rgba(${T.paleRGB}, 0.35), inset 0 0 55px rgba(${T.pulseRGB}, 0.50), inset 0 0 110px rgba(${T.pulseRGB}, 0.22); }
        50%      { box-shadow: inset 0 0 0 1px rgba(${T.paleRGB}, 0.60), inset 0 0 85px rgba(${T.pulseSoftRGB}, 0.75), inset 0 0 170px rgba(${T.pulseRGB}, 0.35); }
      }
      @keyframes agyCorners {
        0%, 100% { opacity: 0.55; }
        50%      { opacity: 1; }
      }
      @keyframes agyBurst {
        0%   { box-shadow: inset 0 0 0 2px rgba(${T.burstRGB}, 0.95), inset 0 0 130px rgba(${T.glowRGB}, 0.85); }
        100% { box-shadow: inset 0 0 0 1px rgba(${T.paleRGB}, 0.35), inset 0 0 55px rgba(${T.pulseRGB}, 0.50); }
      }
      .agent-pill {
        position: fixed;
        left: 50%;
        top: 26px;
        transform: translate(-50%, -10px) scale(0.94);
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 15px 24px;
        border-radius: 9999px;
        background: ${T.pillGradient};
        color: #fff;
        font: 600 15px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        letter-spacing: 0.2px;
        box-shadow: 0 10px 26px rgba(${T.pulseRGB}, 0.45);
        overflow: hidden;
        opacity: 0;
        transition: opacity 280ms ease, transform 300ms cubic-bezier(0.22, 1, 0.36, 1);
        white-space: nowrap;
      }
      .agent-pill::after {
        content: "";
        position: absolute;
        inset: 0;
        background: linear-gradient(110deg, transparent 20%, rgba(255, 255, 255, 0.42) 45%, transparent 70%);
        transform: translateX(-120%);
        animation: agySheen 2.8s ease-in-out 1s infinite;
      }
      .agent-pill.on { opacity: 1; transform: translate(-50%, 0) scale(1); }
      .agent-dot {
        width: 11px;
        height: 11px;
        border-radius: 9999px;
        background: #7cf5c7;
        box-shadow: 0 0 10px 2px rgba(124, 245, 199, 0.9);
        animation: agyDotPulse 1.7s ease-out infinite;
      }
      @keyframes agySheen {
        0%        { transform: translateX(-120%); }
        55%, 100% { transform: translateX(120%); }
      }
      @keyframes agyDotPulse {
        0%   { box-shadow: 0 0 0 0 rgba(124, 245, 199, 0.65); }
        70%  { box-shadow: 0 0 0 11px rgba(124, 245, 199, 0); }
        100% { box-shadow: 0 0 0 0 rgba(124, 245, 199, 0); }
      }
      @media (prefers-reduced-motion: reduce) {
        .agent-frame, .agent-frame::before, .agent-pill::after, .agent-dot { animation: none; }
      }
    `;

    const frame = document.createElement("div");
    frame.className = "agent-frame";
    const pill = document.createElement("div");
    pill.className = "agent-pill";
    pill.innerHTML = `<span class="agent-dot"></span><span>Agent is working on this page</span>`;

    shadow.appendChild(style);
    shadow.appendChild(frame);
    shadow.appendChild(pill);
    (document.documentElement || document.body).appendChild(host);

    workingState = { host, shadow, frame, pill, hideTimer: null };
    return workingState;
  }

  // active=true shows it and keeps it up until told otherwise: the gap between
  // two tool calls is the model thinking, which is still "working". active=false
  // is the end of the turn — the host sends it when the agent answers, and as a
  // fallback when no tool call has arrived for a while.
  function updateWorkingIndicator(active) {
    const st = ensureWorkingIndicator();
    if (!active) {
      st.frame.classList.remove("on");
      st.pill.classList.remove("on");
      return;
    }
    st.frame.classList.add("on");
    st.pill.classList.add("on");
    st.frame.classList.remove("burst");
    void st.frame.offsetWidth;
    st.frame.classList.add("burst");
    setTimeout(() => st.frame.classList.remove("burst"), 720);
  }

  // --- Visual cursor overlay (Claude-style pointer + click ripple) ---
  let cursorState = null;

  function ensureVisualCursor() {
    if (cursorState && document.documentElement.contains(cursorState.host)) {
      return cursorState;
    }
    const host = document.createElement("div");
    host.id = "__agy_visual_cursor_host";
    host.style.cssText =
      "position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:visible;";
    const shadow = host.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = `
      .agent-cursor-wrap {
        position: fixed;
        top: 0;
        left: 0;
        pointer-events: none;
        will-change: transform, opacity;
        transition: transform 65ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease;
        opacity: 0;
        filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.35));
      }
      .agent-cursor-svg {
        display: block;
        transform-origin: 3px 2px;
        transition: transform 90ms ease;
      }
      .agent-cursor-wrap.pressed .agent-cursor-svg {
        transform: scale(0.86);
      }
      .agent-click-ripple {
        position: fixed;
        top: 0;
        left: 0;
        width: 28px;
        height: 28px;
        margin-left: -14px;
        margin-top: -14px;
        border-radius: 9999px;
        border: 2.5px solid #d97757;
        background: rgba(217, 119, 87, 0.22);
        pointer-events: none;
        animation: agyRipple 420ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
      }
      @keyframes agyRipple {
        0% { transform: translate3d(var(--x), var(--y), 0) scale(0.25); opacity: 0.95; }
        100% { transform: translate3d(var(--x), var(--y), 0) scale(1.7); opacity: 0; }
      }
    `;

    const wrap = document.createElement("div");
    wrap.className = "agent-cursor-wrap";
    wrap.innerHTML = `
      <svg class="agent-cursor-svg" width="26" height="26" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M4 2.5L20 11.2L12.7 13.4L9.5 20.5L4 2.5Z" fill="#d97757" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/>
      </svg>
    `;

    shadow.appendChild(style);
    shadow.appendChild(wrap);
    (document.documentElement || document.body).appendChild(host);

    cursorState = { host, shadow, wrap, hideTimer: null };
    return cursorState;
  }

  function updateVisualCursor(action, x, y) {
    if (typeof x !== "number" || typeof y !== "number") return;
    const st = ensureVisualCursor();
    st.wrap.style.transform = `translate3d(${Math.round(x - 3)}px, ${Math.round(y - 2)}px, 0)`;
    st.wrap.style.opacity = "1";

    if (action === "down") {
      st.wrap.classList.add("pressed");
      const ripple = document.createElement("div");
      ripple.className = "agent-click-ripple";
      ripple.style.setProperty("--x", `${Math.round(x)}px`);
      ripple.style.setProperty("--y", `${Math.round(y)}px`);
      st.shadow.appendChild(ripple);
      ripple.addEventListener("animationend", () => ripple.remove(), { once: true });
      setTimeout(() => ripple.remove(), 500);
    } else if (action === "up") {
      st.wrap.classList.remove("pressed");
    }

    clearTimeout(st.hideTimer);
    st.hideTimer = setTimeout(() => {
      st.wrap.style.opacity = "0";
    }, 3000);
  }

  // Expose globally for executeScript fallback
  window.__unblockedChrome = {
    describePoint,
    generateAccessibilityTree,
    getIndexedElements,
    startAutoAdvance,
    getPageText,
    findElements,
    setFormValue,
    getRefCoordinates,
    resolveRef,
    elementMap,
  };
})();
