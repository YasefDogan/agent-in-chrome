// Deneysel web sohbet modu: Gemini/ChatGPT sayfalarını DOM otomasyonu ile sürer.
// background.js, web backend'li panel:chat-* mesajlarını native host'a geçirmeden
// önce buraya yönlendirir. Sayfa turu boyunca panel'e chat_session/delta/done
// olayları aynı kanaldan (chrome.runtime.sendMessage) yayınlanır.

import {
  SITES, isWebBackend, nextDelta, turnState, sleep,
  POLL_MS, READY_TIMEOUT_MS, MAX_WAIT_MS, STABLE_POLLS,
  MAX_REACT_STEPS, parseToolCall, buildReactPrompt, buildResultMessage, truncate
} from "./webchat-core.js";

const STORE_KEY = "webchat_tabs";
// Süren turlar: requestId -> { tabId, backend, targetTabId, aborted }
const turns = new Map();

// --- ReAct çalıştırıcıları --------------------------------------------------
// background.js, content script/CDP kapaklarını (dom_al/tikla/yaz) buraya
// kaydeder. webchat.js background.js'i import EDEMEZ (döngüsel bağımlılık),
// bu yüzden enjeksiyon ters yönde yapılır.
let reactExecutors = null;
export function setReactExecutors(executors) {
  reactExecutors = executors;
}

// ReAct turunun sürdüğü sekmeler (Gemini sekmesi + hedef sekme). background.js
// isInGroup() bu Set'teki sekmelere MCP araçlarına erişim izni verir: tur
// sekmeleri MCP grubu DIŞINDA olduğundan aksi halde tüm sayfa araçları
// "not in MCP group" hatası dönerdi (PLAN.md adım 4).
export const reactDrivenTabs = new Set();

// ReAct döngüsüyle çalışan backend'ler: *-react son ekiyle eşleşir.
const REACT_BACKENDS = new Set(["gemini-react", "chatgpt-react"]);

// Tur olaylarını panel'e (ve dinleyicilere) yayınlar. Gözlemci hatası sohbet
// akışını asla bozmaz.
function notify(type, data) {
  const msg = { type: `panel:${type}`, ...data };
  chrome.runtime.sendMessage(msg).catch(() => {});
}

// --- Kalıcı sekme haritası (chrome.storage.local) --------------------------

async function readTabsMap() {
  const stored = await chrome.storage.local.get(STORE_KEY);
  const map = stored[STORE_KEY];
  return map && typeof map === "object" ? map : {};
}

async function lookupTab(backend, convKey) {
  const map = await readTabsMap();
  const tabId = map[`${backend}:${convKey}`];
  return Number.isInteger(tabId) ? tabId : null;
}

async function rememberTab(backend, convKey, tabId) {
  const map = await readTabsMap();
  map[`${backend}:${convKey}`] = tabId;
  await chrome.storage.local.set({ [STORE_KEY]: map });
}

// Sohbet başına kalıcı sekme: ilk turda oluşturulur, sonraki turlar aynı sekmeyi
// kullanır (sessionID = tabId). Sekme kapandıysa yenisi açılır; kullanıcı site
// dışına gittiyse siteye geri dönülür.
async function ensureTab(backend, convKey) {
  const site = SITES[backend];
  const existing = await lookupTab(backend, convKey);
  if (Number.isInteger(existing)) {
    try {
      const tab = await chrome.tabs.get(existing);
      if (tab?.id === existing) {
        const origin = new URL(site.url).origin;
        if (!String(tab.url || "").startsWith(origin)) {
          await chrome.tabs.update(existing, { url: site.url, active: false });
        }
        return existing;
      }
    } catch { /* sekme yok; aşağıda yeniden oluşturulacak */ }
  }
  const tab = await chrome.tabs.create({ url: site.url, active: false, pinned: true });
  await rememberTab(backend, convKey, tab.id);
  return tab.id;
}

// --- Sayfaya enjekte edilen safe fonksiyonlar ------------------------------
// executeScript bu fonksiyonların KAYNAĞINI taşır; modül kapsamına asla
// kapak (closure) kurmamalıdırlar. Site seçicileri args ile verilir.

function webProbe(sels) {
  const pick = (list) => {
    for (const sel of list || []) {
      try { const el = document.querySelector(sel); if (el) return el; } catch { /* geçersiz seçici */ }
    }
    return null;
  };
  const input = pick(sels.input);
  const found = [];
  for (const sel of sels.response || []) {
    try { document.querySelectorAll(sel).forEach((el) => found.push(el)); } catch { /* yoksay */ }
  }
  const uniq = [...new Set(found)];
  const last = uniq[uniq.length - 1] || null;
  const stop = pick(sels.stopButton);
  return {
    inputReady: !!input,
    responseCount: uniq.length,
    fullText: last ? String(last.innerText || "").trim() : "",
    stopVisible: !!(stop && stop.offsetParent !== null),
    // Yanıt DOM'u hâlâ "yazıyor" mu? (akış donmasını ayırt etmek için)
    busy: !!(last && last.querySelector('[aria-busy="true"]'))
  };
}

// Sayfa tarafı SENKRON parçalar: bekleme YOK. Arka plan sekmelerinde sayfa
// zamanlayıcıları kısılır/donar; bu yüzden tüm bekleme SW tarafında yapılır.
// Besteciye odaklanır ve önceki içeriği temizler. Yazma işi CDP ile yapılır
// (aşağıdaki webInsert yalnızca yedek): execCommand ile çok satırlı metin
// girişinde Gemini yalnızca İLK satırı gönderiyor — CDP Input.insertText ise
// gerçek klavye girişi sayılıp metnin tamamını gönderiyor.
function webFocusComposer(sels) {
  const pick = (list) => {
    for (const sel of list || []) {
      try { const el = document.querySelector(sel); if (el) return el; } catch { /* geçersiz */ }
    }
    return null;
  };
  const input = pick(sels.input);
  if (!input) return { ok: false, hasSend: !!pick(sels.sendButton) };
  input.focus();
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(input);
  selection.removeAllRanges();
  selection.addRange(range);
  try { document.execCommand("delete"); } catch { /* yoksay */ }
  const range2 = document.createRange();
  range2.selectNodeContents(input);
  range2.collapse(false); // imleç sona
  selection.removeAllRanges();
  selection.addRange(range2);
  const send = pick(sels.sendButton);
  return {
    ok: true,
    hasSend: !!send,
    sendEnabled: send ? !(send.disabled === true || send.getAttribute("aria-disabled") === "true") : false
  };
}

function webInsert(text, sels) {
  const pick = (list) => {
    for (const sel of list || []) {
      try { const el = document.querySelector(sel); if (el) return el; } catch { /* geçersiz */ }
    }
    return null;
  };
  const input = pick(sels.input);
  if (!input) return { inserted: false, hasSend: false, sendEnabled: false };
  input.focus();
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(input);
  selection.removeAllRanges();
  selection.addRange(range);
  // Önceki denemeden kalan metin varsa temizle (üst üste yazılmasın).
  try { document.execCommand("delete"); } catch { /* yoksay */ }
  const range2 = document.createRange();
  range2.selectNodeContents(input);
  range2.collapse(false); // imleç sona
  selection.removeAllRanges();
  selection.addRange(range2);
  let inserted = false;
  try { inserted = document.execCommand("insertText", false, text); } catch { /* yoksay */ }
  if (!inserted && input.isContentEditable) {
    // Yedek: doğrudan iç metin + input olayı (bazı siteler execCommand'u reddeder).
    input.innerText = `${input.innerText || ""}${text}`;
    input.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
    inserted = true;
  }
  const send = pick(sels.sendButton);
  return {
    inserted,
    hasSend: !!send,
    sendEnabled: send ? !(send.disabled === true || send.getAttribute("aria-disabled") === "true") : false
  };
}

// Besteci uzunluğu + gönder düğmesi durumu (senkron).
// sendIsStop: gönder öğesi akış sırasında "durdur" kontrolüne dönüşür; o hâlde
// tıklamak yanıtı keser. Bu yüzden bu bayrak tıklama kararında kullanılır.
function webComposer(sels) {
  const pick = (list) => {
    for (const sel of list || []) {
      try { const el = document.querySelector(sel); if (el) return el; } catch { /* geçersiz */ }
    }
    return null;
  };
  const looksStop = (el) => {
    if (!el) return false;
    const label = `${el.getAttribute("aria-label") || ""} ${el.getAttribute("title") || ""} ${el.className || ""}`;
    if (/durdur|stop|cancel|iptal/i.test(label)) return true;
    const icon = el.querySelector ? el.querySelector("mat-icon, [data-mat-icon-name]") : null;
    const iconName = icon ? `${icon.getAttribute("data-mat-icon-name") || ""} ${icon.className || ""} ${icon.textContent || ""}` : "";
    return /stop/i.test(iconName);
  };
  const input = pick(sels.input);
  const send = pick(sels.sendButton);
  const stop = pick(sels.stopButton);
  return {
    len: input ? String(input.innerText || "").trim().length : -1,
    hasSend: !!send,
    sendEnabled: send ? !(send.disabled === true || send.getAttribute("aria-disabled") === "true") : false,
    sendIsStop: looksStop(send),
    stopVisible: !!(stop && stop.offsetParent !== null)
  };
}

function webClickSend(sels) {
  for (const sel of sels.sendButton || []) {
    try {
      const send = document.querySelector(sel);
      if (!send) continue;
      // Durdur kontrolüne dönüşmüşse ASLA tıklama (yanıtı keser).
      const label = `${send.getAttribute("aria-label") || ""} ${send.getAttribute("title") || ""} ${send.className || ""}`;
      if (/durdur|stop|cancel|iptal/i.test(label)) return false;
      const icon = send.querySelector ? send.querySelector("mat-icon, [data-mat-icon-name]") : null;
      const iconName = icon ? `${icon.getAttribute("data-mat-icon-name") || ""} ${icon.className || ""} ${icon.textContent || ""}` : "";
      if (/stop/i.test(iconName)) return false;
      // Bazı özel öğeler yalnız gerçek işaretçi dizisine tepki verir.
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
        try { send.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window })); } catch { /* yoksay */ }
      }
      send.click();
      return true;
    } catch { /* geçersiz */ }
  }
  return false;
}

function webPressEnter(sels) {
  const pick = (list) => {
    for (const sel of list || []) {
      try { const el = document.querySelector(sel); if (el) return el; } catch { /* geçersiz */ }
    }
    return null;
  };
  const input = pick(sels.input);
  if (!input) return false;
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
  input.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", bubbles: true }));
  return true;
}

// Giriş alanı merkezi (viewport koordinatı): gerçek CDP tıkla ile GÜVENİLİR
// odak — editör odak almadan yazma bazen sessizce kaybolur.
function webInputRect(sels) {
  const pick = (list) => {
    for (const sel of list || []) {
      try { const el = document.querySelector(sel); if (el) return el; } catch { /* geçersiz */ }
    }
    return null;
  };
  const input = pick(sels.input);
  if (!input) return null;
  const r = input.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return null;
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
}

// Gönder düğmesi merkezi (viewport koordinatı). Durdur'a dönüşmüşse atlanır;
// özel öğelerde (gem-icon-button) scrollIntoView + rect güvenlidir.
function webSendTarget(sels) {
  for (const sel of sels.sendButton || []) {
    let el = null;
    try { el = document.querySelector(sel); } catch { continue; }
    if (!el) continue;
    const label = `${el.getAttribute("aria-label") || ""} ${el.getAttribute("title") || ""} ${el.className || ""}`;
    if (/durdur|stop|cancel|iptal/i.test(label)) continue;
    try { el.scrollIntoView({ block: "center", inline: "center" }); } catch { /* yoksay */ }
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }
  return null;
}

// Gönderme doğrulama sinyalleri: besteci uzunluğu + durdur görünürlüğü +
// yanıt sayısı. Gönderme BAŞARILI = besteci boşaldı VEYA akış başladı.
function webSendState(sels) {
  const pick = (list) => {
    for (const sel of list || []) {
      try { const el = document.querySelector(sel); if (el) return el; } catch { /* geçersiz */ }
    }
    return null;
  };
  const input = pick(sels.input);
  const stop = pick(sels.stopButton);
  let responseCount = 0;
  for (const sel of sels.response || []) {
    try { responseCount = Math.max(responseCount, document.querySelectorAll(sel).length); } catch { /* yoksay */ }
  }
  return {
    len: input ? String(input.innerText || "").trim().length : -1,
    stopVisible: !!(stop && stop.offsetParent !== null),
    responseCount
  };
}

// SW tarafı: yaz → düğme etkinleşmesini bekle (≤4 sn) → tıkla → besteci
// boşalmasını doğrula (≤6 sn) → olmadıysa Enter yedeği (≤5 sn).
// Güvenlik: yanıt akışı sürerken (durdur görünür) veya gönder kontrolü
// durdur'a dönüşmüşse TIKLANMAZ; aksi halde yanıt ortadan kesilirdi.
async function insertAndSend(tabId, text, sels) {
  // Süren akış varsa bitmesini bekle (en çok 30 sn).
  const streamDeadline = Date.now() + 30000;
  for (;;) {
    const st = await evalInTab(tabId, webComposer, [sels]).catch(() => null);
    if (!st || !st.stopVisible) break;
    if (Date.now() >= streamDeadline) return { inserted: false, sent: false };
    await sleep(POLL_MS);
  }

  const before = await evalInTab(tabId, webSendState, [sels]).catch(() => null);
  // Giriş alanına GERÇEK tık (CDP fare ile güvenilir odak): editör odak
  // almadan yapılan yazma bazen sessizce kaybolur.
  const inRect = await evalInTab(tabId, webInputRect, [sels]).catch(() => null);
  if (inRect && Number.isFinite(inRect.x)) {
    await reactExecutors?.click?.(tabId, null, { x: inRect.x, y: inRect.y }).catch(() => {});
  }
  // Besteciyi hazırla (odak + temizle), sonra metni CDP ile gerçek giriş gibi
  // yaz. CDP yoksa sayfa içi execCommand yedeğine düşülür.
  const focus = await evalInTab(tabId, webFocusComposer, [sels]).catch(() => null);
  if (!focus?.ok) return { inserted: false, sent: false };
  let ins = null;
  let wrote = false;
  if (typeof reactExecutors?.insertText === "function") {
    wrote = await reactExecutors.insertText(tabId, text).then(() => true).catch(() => false);
  }
  if (wrote) {
    // Yazının gerçekten tamamı girdi mi? (kısa kalırsa execCommand yedeği)
    const st = await evalInTab(tabId, webComposer, [sels]).catch(() => null);
    const want = String(text).length;
    ins = { inserted: !!st && st.len >= Math.min(want, 40), hasSend: !!focus.hasSend };
  }
  if (!ins?.inserted) {
    ins = await evalInTab(tabId, webInsert, [text, sels]).catch(() => null);
  }
  if (!ins?.inserted) return { inserted: false, sent: false };
  // Gönderme zinciri: düğmeye GERÇEK CDP fare tıklaması → sentetik tıklama →
  // GERÇEK CDP Enter → sentetik Enter. Başarı = besteci boşaldı VEYA yanıt
  // başlamaya başladı (durdur belirdi / yanıt sayısı arttı); yalnızca "boşaldı"
  // beklemek yavaş sitelerde yanlış "gönderilemedi" hatası üretiyordu.
  const confirmed = (ms) => sendConfirmed(tabId, sels, before, ms);
  if (ins.hasSend) {
    const deadline = Date.now() + 4000;
    for (;;) {
      const st = await evalInTab(tabId, webComposer, [sels]).catch(() => null);
      if (st && st.sendEnabled && !st.sendIsStop && !st.stopVisible) break;
      if (Date.now() >= deadline) break;
      await sleep(POLL_MS);
    }
    const st = await evalInTab(tabId, webComposer, [sels]).catch(() => null);
    if (st && !st.sendIsStop && !st.stopVisible) {
      const rect = await evalInTab(tabId, webSendTarget, [sels]).catch(() => null);
      let clicked = false;
      if (rect && Number.isFinite(rect.x)) {
        clicked = await reactExecutors?.click?.(tabId, null, { x: rect.x, y: rect.y })
          .then(() => true).catch(() => false);
      }
      if (!clicked) {
        clicked = !!(await evalInTab(tabId, webClickSend, [sels]).catch(() => null));
      }
      if (clicked && (await confirmed(8000))) return { inserted: true, sent: true };
    }
    // Tıklama işe yaramadı; güvenilir Enter'a düş.
  }
  if (typeof reactExecutors?.pressEnter === "function") {
    const okEnter = await reactExecutors.pressEnter(tabId).then(() => true).catch(() => false);
    if (okEnter && (await confirmed(6000))) return { inserted: true, sent: true };
  }
  // Son çare: sentetik Enter.
  await evalInTab(tabId, webPressEnter, [sels]).catch(() => null);
  return { inserted: true, sent: await confirmed(5000) };
}

// Mesaj gönderildi mi? İki sinyerden biri yeterli: besteci boşaldı ya da
// yanıt başlamaya başladı (durdur düğmesi belirdi / yanıt sayısı arttı).
// `before` null ise taban ilk yoklamadan alınır.
async function sendConfirmed(tabId, sels, before, ms) {
  let base = Number(before?.responseCount);
  if (!Number.isFinite(base)) base = null;
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const st = await evalInTab(tabId, webSendState, [sels]).catch(() => null);
    if (st) {
      if (base === null) base = st.responseCount;
      if (st.len === 0) return true;
      if (st.stopVisible) return true;
      if (st.responseCount > base) return true;
    }
    await sleep(300);
  }
  return false;
}

function webClickStop(sels) {
  for (const sel of sels.stopButton || []) {
    try {
      const stop = document.querySelector(sel);
      if (stop) { stop.click(); return true; }
    } catch { /* geçersiz */ }
  }
  return false;
}

async function evalInTab(tabId, func, args) {
  const [result] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return result?.result ?? null;
}

async function waitForInput(tabId, sels) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const probe = await evalInTab(tabId, webProbe, [sels]).catch(() => null);
    if (probe?.inputReady) return true;
    await sleep(POLL_MS);
  }
  return false;
}

// --- Tur döngüsü ------------------------------------------------------------

async function runTurn(msg) {
  const { requestId, backend, text } = msg;
  const site = SITES[backend];
  const convKey = msg.sessionID || msg.chatId || "new";
  const turn = { aborted: false, tabId: null, backend };
  turns.set(requestId, turn);
  try {
    const tabId = await ensureTab(backend, convKey);
    turn.tabId = tabId;
    // Arka plandaki sekmede akış animasyonu donar; tur boyunca görünür tut.
    const ownTab = await chrome.tabs.get(tabId).catch(() => null);
    let prevActive = null;
    if (ownTab?.windowId !== undefined) {
      const actives = await chrome.tabs.query({ windowId: ownTab.windowId, active: true }).catch(() => []);
      prevActive = Array.isArray(actives) ? actives.find((t) => t.id !== tabId) || null : null;
    }
    turn.prevActiveTabId = prevActive?.id ?? null;
    // Sayfaya "odaktasın/görünürsün" emüle edilir: akış arka planda da sürer.
    await reactExecutors?.wake?.(tabId).catch(() => {});
    await rememberTab(backend, convKey, tabId);
    notify("chat_session", { requestId, sessionID: String(tabId), backend });

    if (!(await waitForInput(tabId, site))) {
      throw new Error(`${site.name} sayfası hazır değil. Sekmede giriş yaptığınızdan emin olun.`);
    }

    let baseline = { responseCount: 0 };
    try { baseline = (await evalInTab(tabId, webProbe, [site])) || baseline; } catch { /* yoksay */ }

    // Yaz + gönder; site kabul etmezse bir kez daha dene.
    let sendRes = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      sendRes = await insertAndSend(tabId, text, site);
      if (sendRes?.sent) break;
      if (sendRes?.inserted) break; // çift gönderimi önle (akışı kesmesin)
      await sleep(1500);
    }
    if (!sendRes) throw new Error(`${site.name} mesaj kutusu bulunamadı.`);
    if (!sendRes.sent) throw new Error(`${site.name} mesaj gönderilemedi (gönder düğmesi/Enter çalışmadı).`);

    // Akış: durdur düğmesi kaybolup metin kararlı hale gelene kadar yokla.
    const startedAt = Date.now();
    let emitted = "";
    let stableCount = 0;
    let lastFull = null;
    let seenResponse = false;
    for (;;) {
      if (turn.aborted) {
        await evalInTab(tabId, webClickStop, [site]).catch(() => null);
        notify("chat_done", { requestId, sessionID: String(tabId), backend, stopped: true });
        return;
      }
      await sleep(POLL_MS);
      let probe;
      try { probe = await evalInTab(tabId, webProbe, [site]); }
      catch { throw new Error("Web sekmesi kapandı veya erişilemiyor."); }
      if (!probe) continue;

      if (probe.responseCount > baseline.responseCount) seenResponse = true;
      const full = probe.fullText || "";
      const delta = nextDelta(emitted, full);
      if (delta) {
        emitted += delta;
        notify("chat_delta", { requestId, sessionID: String(tabId), backend, delta });
      }
      stableCount = full === lastFull ? stableCount + 1 : 0;
      lastFull = full;

      // İlk yanıt görünmeden "tamamlandı" saymayız: site henüz boş bir
      // response alanı oluşturmuş olabilir.
      const state = turnState({
        stopVisible: probe.stopVisible || !seenResponse,
        stableCount,
        startedAt,
        now: Date.now()
      });
      if (state === "done") {
        // Son yoklama render ile yarıştıysa kuyruğu boşalt.
        const finalProbe = await evalInTab(tabId, webProbe, [site]).catch(() => null);
        if (finalProbe) {
          const tail = nextDelta(emitted, finalProbe.fullText || "");
          if (tail) {
            emitted += tail;
            notify("chat_delta", { requestId, sessionID: String(tabId), backend, delta: tail });
          }
        }
        notify("chat_done", { requestId, sessionID: String(tabId), backend });
        return;
      }
      if (state === "timeout") {
        throw new Error(`${site.name} yanıt vermedi (zaman aşımı).`);
      }
    }
  } catch (error) {
    notify("chat_error", {
      requestId,
      sessionID: turn.tabId ? String(turn.tabId) : null,
      backend,
      error: String(error?.message || error)
    });
  } finally {
    const back = turn.prevActiveTabId;
    if (Number.isInteger(back) && back !== turn.tabId) {
      await chrome.tabs.update(back, { active: true }).catch(() => {});
    }
    turns.delete(requestId);
  }
}

// --- Gemini Mod 2 (ReAct) tur döngüsü ---------------------------------------

// Hedef sekmenin sayfa bağlamını okur (başlık/URL/metin). 8 sn zaman aşımı:
// bağlam okunamazsa tur yine de hedefin prompt'u ile başlar.
async function getPageContext(tabId) {
  const send = async () => chrome.tabs.sendMessage(tabId, { type: "getPageText" });
  let response;
  try {
    response = await Promise.race([
      send(),
      sleep(8000).then(() => { throw new Error("zaman aşımı"); })
    ]);
  } catch {
    // Content script enjekte edilmemiş olabilir; dene ve tekrar bak.
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
      response = await Promise.race([
        send(),
        sleep(8000).then(() => { throw new Error("zaman aşımı"); })
      ]);
    } catch { return null; }
  }
  if (!response?.result) return null;
  let page;
  try { page = JSON.parse(response.result); }
  catch { page = { text: response.result }; }
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  return {
    title: String(page.title || tab?.title || "").slice(0, 240),
    url: String(page.url || tab?.url || "").slice(0, 2048),
    text: truncate(String(page.text || ""), 2000)
  };
}

// dom_al çıktısını modele verilen kompakt listeye çevirir.
function formatElements(elements) {
  if (!Array.isArray(elements) || !elements.length) return "Sayfada etkileşimli öğe bulunamadı.";
  return elements
    .slice(0, 60)
    .map((el) => `[${el.index}] ${el.role} "${el.name || ""}" (ref: ${el.ref})`)
    .join("\n");
}

// Metni site kutusuna yazıp gönderir; yeni yanıt oluşup metin kararlı hale
// gelene kadar yoklar. İptal edilirse null döner (çağıran chat_done yayınlar).
// matcher verilirse, akış sürerken bile matcher'ı sağlayan metin görülür
// görülmez döner (Gemini parça aralarında 2 sn'den fazla duraklayabiliyor;
// "kararlı" sinyali tek başına yanıtı ortadan kesebiliyor).
async function sendAndWait(tabId, site, text, turn, matcher) {
  const before = (await evalInTab(tabId, webProbe, [site]).catch(() => null)) || { responseCount: 0 };
  let sendRes = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (turn.aborted) return null;
    sendRes = await insertAndSend(tabId, text, site);
    // Yalnız hiç yazılamadıysa tekrar dene: gönderildiği hâlde "sent:false"
    // dönen bir denemede yeniden göndermek akışı kesebilir/çift mesaj atar.
    if (sendRes?.sent) break;
    if (sendRes?.inserted) break;
    await sleep(1500);
  }
  if (!sendRes) throw new Error(`${site.name} mesaj kutusu bulunamadı.`);
  if (!sendRes.sent) throw new Error(`${site.name} mesaj gönderilemedi (gönder düğmesi/Enter çalışmadı).`);

  const startedAt = Date.now();
  let stableCount = 0;
  let lastFull = null;
  let lastKick = 0;
  for (;;) {
    if (turn.aborted) {
      await evalInTab(tabId, webClickStop, [site]).catch(() => null);
      return null;
    }
    if (Date.now() - startedAt > MAX_WAIT_MS) {
      throw new Error(`${site.name} yanıt vermedi (zaman aşımı).`);
    }
    await sleep(POLL_MS);
    let probe;
    try { probe = await evalInTab(tabId, webProbe, [site]); }
    catch { throw new Error("Web sekmesi kapandı veya erişilemiyor."); }
    if (!probe) continue;
    // Yeni yanıtın oluştuğu (sayacın arttığı), akışın bittiği (stop gizli) ve
    // metnin kararlılaştığı beklenir; aksi halde önceki adımın yanıtı okunurdu.
    const grew = probe.responseCount > before.responseCount;
    const full = probe.fullText || "";
    stableCount = full === lastFull ? stableCount + 1 : 0;
    lastFull = full;
    // Donma kurtarma: metin ilerlemiyor ama yanıt hâlâ "işleniyor" görünüyorsa
    // (busy ALANI veya görünür durdur düğmesi) sekme görünürlüğü kaybolmuş olabilir;
    // sekmeyi uyandır (akış kaldığı yerden sürer).
    if (grew && (probe.busy || probe.stopVisible) && stableCount >= 2 && Date.now() - lastKick > 2500) {
      lastKick = Date.now();
      await reactExecutors?.wake?.(tabId).catch(() => {});
    }
    // Matcher: yanıt henüz akarken bile geçerli JSON görüldüyse hemen dön.
    if (grew && full && typeof matcher === "function") {
      try { if (matcher(full)) return full; } catch { /* yoksay */ }
    }
    // Kararlılık eşiği matcher'lı yolda daha yüksek (erken kesmeyi önler).
    const need = typeof matcher === "function" ? STABLE_POLLS + 2 : STABLE_POLLS;
    // Hâlâ işleniyor görünüyorsa "kararlı" sayma: donmuş yarım metni tam sanma.
    if (grew && !probe.stopVisible && !probe.busy && stableCount >= need && full) return full;
  }
}

async function runReactTurn(msg) {
  const { requestId, backend, text } = msg;
  const site = SITES[backend];
  const convKey = msg.sessionID || msg.chatId || "new";
  const turn = { aborted: false, tabId: null, backend, targetTabId: null };
  turns.set(requestId, turn);
  try {
    if (!reactExecutors) {
      throw new Error("ReAct çalıştırıcıları hazır değil. Eklentiyi chrome://extensions'dan yeniden yükleyin.");
    }
    const tabId = await ensureTab(backend, convKey);
    turn.tabId = tabId;
    // Arka plandaki Gemini sekmesinde akış animasyonu (rAF) durur; yanıt
    // "...{"tool":" gibi YARIDA donar. Bu yüzden tur başında sohbet sekmesi
    // GERÇEKTEN öne alınır (chrome.tabs.update), tur bitince kullanıcının
    // önceki sekmesine dönülür (finally bloğu).
    // NOT: hedef sekme, öne alınmadan ÖNCE belirlenmelidir (preActive burada).
    const [preActive] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const ownTab = await chrome.tabs.get(tabId).catch(() => null);
    let prevActive = null;
    if (ownTab?.windowId !== undefined) {
      const actives = await chrome.tabs.query({ windowId: ownTab.windowId, active: true }).catch(() => []);
      prevActive = Array.isArray(actives) ? actives.find((t) => t.id !== tabId) || null : null;
    }
    // Geri yükleme hedefi: kullanıcının GERÇEK sekmesi (son odaklı pencerenin
    // aktif sekmesi). Sohbetteki sekme başka bir pencerede ise odağı kullanıcının
    // kendi penceresine döndür; yoksa aynı pencerenin önceki sekmesine dön.
    const restore = (preActive && preActive.id !== tabId) ? preActive : prevActive;
    turn.prevActiveTabId = restore?.id ?? null;
    // Gerçek etkinleştirme: sekme görünür olunca rAF/akış normale döner.
    // wake() içinde bilinçli olarak YAPILMAZ: tur ortasında kullanıcı başka
    // sekmeye geçerse odağı zorla geri çekmemek için.
    await chrome.tabs.update(tabId, { active: true }).catch(() => {});
    // Sayfaya "odaktasın/görünürsün" emüle edilir: akış arka planda da sürer.
    await reactExecutors?.wake?.(tabId).catch(() => {});
    notify("chat_session", { requestId, sessionID: String(tabId), backend });

    // Hedef sekme: tur başında kullanıcıya görünen sekme. Gemini sekmesiyse
    // (yani araçlar sohbetin kendisinde çalışacaksa) ayrı hedef yoktur.
    const active = preActive;
    const origin = new URL(site.url).origin;
    const activeUrl = String(active?.url || "");
    if (
      active && Number.isInteger(active.id) && active.id !== tabId &&
      /^https?:/i.test(activeUrl) && !activeUrl.startsWith(origin)
    ) {
      turn.targetTabId = active.id;
    }
    const targetId = turn.targetTabId || tabId;
    // MCP araçları bu sekme üzerinden erişilebilir olsun: isInGroup izni.
    reactDrivenTabs.add(tabId);
    if (Number.isInteger(targetId) && targetId !== tabId) reactDrivenTabs.add(targetId);

    const pageContext = await getPageContext(targetId);
    // NOT: Her turda sekmeyi site.url'e geri YÖNLENDİRME (eski davranış).
    // ensureTab zaten sekme başka bir origin'deyse site.url'e döndürür; aynı
    // konuşmada kalmak için aynı sekme yeniden kullanılır (PLAN.md adım 2).
    if (!(await waitForInput(tabId, site))) {
      throw new Error(`${site.name} sayfası hazır değil. Sekmede giriş yaptığınızdan emin olun.`);
    }
    await reactExecutors?.wake?.(tabId).catch(() => {});

    let stepMessage = buildReactPrompt(text, pageContext);
    let invalidCount = 0;
    // Bu turda gerçekten çalıştırılmış (başarılı/başarısız fark etmez) araç
    // adımı sayısı. Model hiçbir adım denemeden "araç yok/erişim yok" diye
    // bitti dönerse bu bir SAPTIRMA'dır (özellikle ChatGPT web'de görülüyor);
    // döngü bunu geçersiz yanıt sayıp düzeltme mesajı gönderir.
    let actionsDone = 0;
    const DERAILMENT_RE = /(ara[çc]|arac)[^\n]{0,40}(yok|bulunmuyor|mevcut de[ğg]il|eri[şs]im)|eri[şs]imim yok|araçlar[ı]? (mevcut de[ğg]il|yok)|bu (ortam|sohbet)ta.*(araç|tool)/i;
    // Adım dökümü panele ASLA yazılmaz: kullanıcı yalnızca "bitti" adımının
    // nihai cevabını görür. Hata ayıklamak için chrome.storage.local'da
    // react_debug=true yapılirse döküm yalnızca service worker konsoluna
    // (console.debug) düşer.
    const debug = await chrome.storage.local.get("react_debug").then((v) => !!v.react_debug).catch(() => false);
    const trace = (delta) => {
      if (debug) console.debug("[react]", delta);
    };
    for (let step = 1; step <= MAX_REACT_STEPS; step++) {
      if (turn.aborted) {
        notify("chat_done", { requestId, sessionID: String(tabId), backend, stopped: true });
        return;
      }
      // Her adımda sekmeyi uyandır: sekme arka planda kaldıysa akış (rAF)
      // browser tarafında durur; wake görünürsün emülasyonu + odak tetikler.
      await reactExecutors?.wake?.(tabId).catch(() => {});
      const reply = await sendAndWait(tabId, site, stepMessage, turn, parseToolCall);
      if (reply === null) {
        notify("chat_done", { requestId, sessionID: String(tabId), backend, stopped: true });
        return;
      }

      const call = parseToolCall(reply);
      if (!call) {
        invalidCount++;
        trace(`Adım ${step}: geçersiz yanıt: ${truncate(String(reply || "").replace(/\s+/g, " "), 200)}\n`);
        if (invalidCount >= 2) {
          throw new Error("Model geçerli JSON aksiyonu döndürmedi. Yeniden deneyin veya hedefi sadeleştirin.");
        }
        stepMessage = buildResultMessage(
          'HATA: Geçerli JSON aksiyonu bulunamadı. Yanıtın yalnızca tek satır JSON içermeli, örn: {"tool":"dom_al","args":{}}',
          text
        );
        continue;
      }
      invalidCount = 0;

      if (call.tool === "bitti") {
        // Nihai cevap varsa sohbete yanıt olarak yazılır; yoksa kısa özet.
        const answer = call.args && typeof call.args.cevap === "string" ? call.args.cevap.trim() : "";
        // Saptırma koruması: hiçbir adım çalıştırılmadan "araç yok/erişimim
        // yok" cevabı dönerse bunu geçerli bitti sayma; modeli JSON'a çağır.
        if (actionsDone === 0 && DERAILMENT_RE.test(answer)) {
          invalidCount++;
          if (invalidCount >= 2) {
            throw new Error("Model görevi 'araç yok/erişim yok' diyerek bitirmek istiyor. Hedefi sadeleştirin veya yeniden deneyin.");
          }
          trace(`Adım ${step}: saptırma tespit edildi (bitti+araç yok): ${truncate(answer, 200)}\n`);
          stepMessage = buildResultMessage(
            'HATA: "araç yok/erişim yok" DEME. Aksiyonlar EXTERN sistem tarafından senin döndürdüğün JSON\'a göre yürütülür. Görevin ilk adımı olarak istenen JSON aksiyonunu döndür (örn: {"tool":"dom_al","args":{}}).',
            text
          );
          continue;
        }
        notify("chat_delta", {
          requestId, sessionID: String(tabId), backend,
          delta: answer || `Görev tamamlandı (${step} adım).`
        });
        notify("chat_done", { requestId, sessionID: String(tabId), backend });
        return;
      }

      let result;
      try {
        if (call.tool === "dom_al") {
          const elements = await reactExecutors.domAl(targetId);
          result = formatElements(elements);
        } else if (call.tool === "tikla") {
          const x = Number(call.args.x);
          const y = Number(call.args.y);
          if (Number.isFinite(x) && Number.isFinite(y)) {
            // Koordinat tabanlı tık: id gerekmez (dom_al'ın bulamadığı öğeler
            // için ss+koordinat yolu — PLAN.md adım 3b).
            result = await reactExecutors.click(targetId, null, { x, y });
          } else {
            if (!call.args.id) throw new Error("tikla için args.id veya args.x/y gerekli");
            result = await reactExecutors.click(targetId, call.args.id);
          }
        } else if (call.tool === "yaz") {
          if (!call.args.id) throw new Error("yaz için args.id gerekli");
          if (!call.args.text) throw new Error("yaz için args.text gerekli");
          result = await reactExecutors.type(targetId, call.args.id, String(call.args.text));
        } else if (call.tool === "kaydir") {
          result = await reactExecutors.kaydir(targetId, call.args);
        } else if (call.tool === "tus") {
          if (!call.args.tus) throw new Error("tus için args.tus gerekli");
          result = await reactExecutors.tus(targetId, String(call.args.tus));
        } else if (call.tool === "mcp") {
          // Geniş MCP aracı kapısı (PLAN.md adım 4): dom_al/koordinat/klavye
          // yolları tıkandığında find/navigate/javascript_tool vb. yedek yol.
          const inner = String(call.args.tool || "");
          if (!inner) throw new Error("mcp için args.tool gerekli");
          result = await reactExecutors.mcp(targetId, inner, call.args.args || {});
        } else if (call.tool === "ss") {
          // Görsel SADECE sohbet sekmesine (Gemini/ChatGPT) EK olarak eklenir;
          // panele [[img:...]] olarak YAZILMAZ (kullanıcı istedi: ss panele
          // gelmesin). Eklenme başarısız olursa hata fırlatılır ki model
          // görselsiz devam etmesin, ss'i yeniden denesin.
          const dataUrl = await reactExecutors.ss(targetId);
          await reactExecutors.attachImage(tabId, dataUrl, { composer: site.input });
          result = "Ekran görüntüsü alındı ve sohbete EK olarak eklendi (sonraki mesajla gönderilir). Görseldeki hedefi CSS piksel koordinatı olarak oku ve tikla ile {\"x\":..,\"y\":..} tıkla.";
        }
      } catch (error) {
        result = `HATA: ${String(error?.message || error)}`;
      }

      // Araç adımları sohbete yazılmaz (kullanıcı yalnızca sonucu görür);
      // sonuç modele özet (1200 karakter) olarak geri beslenir.
      actionsDone++;
      trace(`Adım ${step}: ${JSON.stringify(call)} → ${truncate(result, 300)}\n`);
      stepMessage = buildResultMessage(truncate(result, 1200), text);
    }
    throw new Error(`Adım sınırı aşıldı (${MAX_REACT_STEPS} adım).`);
  } catch (error) {
    notify("chat_error", {
      requestId,
      sessionID: turn.tabId ? String(turn.tabId) : null,
      backend,
      error: String(error?.message || error)
    });
  } finally {
    // MCP sekme iziplerini temizle: tur bitince bu sekmeler yeniden normal
    // MCP grup kurallarına tabi olur.
    if (Number.isInteger(turn.tabId)) reactDrivenTabs.delete(turn.tabId);
    if (Number.isInteger(turn.targetTabId)) reactDrivenTabs.delete(turn.targetTabId);
    // Sekmeyi eski penceresine geri taşı, kullanıcının sekmesine dön.
    const back = turn.prevActiveTabId;
    if (Number.isInteger(back) && back !== turn.tabId) {
      await chrome.tabs.update(back, { active: true }).catch(() => {});
    }
    turns.delete(requestId);
  }
}

function handleCancel(msg, sendResponse) {
  const turn = turns.get(msg.requestId);
  if (!turn) { sendResponse({ ok: false, error: "Aktif tur bulunamadı." }); return; }
  turn.aborted = true;
  // Sayfa içindeki durdur düğmesine de hemen bas (tur döngüsü yakında görür).
  const site = SITES[turn.backend];
  if (site && Number.isInteger(turn.tabId)) {
    evalInTab(turn.tabId, webClickStop, [site]).catch(() => {});
  }
  sendResponse({ ok: true });
}

// panel:chat-* mesajlarını ele alır; işleyemediyse false döner (background
// native host'a geçmeye devam eder).
export function handleMessage(msg, sendResponse) {
  if (!msg || typeof msg.type !== "string" || !msg.type.startsWith("panel:chat-")) return false;
  if (!isWebBackend(msg.backend)) return false;
  if (msg.type === "panel:chat-info") {
    notify("chat_info", { ok: true, data: { models: [] }, backend: msg.backend });
    sendResponse({ ok: true });
    return true;
  }
  if (msg.type === "panel:chat-send") {
    if (!String(msg.text || "").trim()) { sendResponse({ ok: false, error: "Boş mesaj gönderilemez." }); return true; }
    sendResponse({ ok: true });
    // *-react: ReAct döngüsü (JSON aksiyonlar); diğerleri tek turlu DOM akışı.
    (REACT_BACKENDS.has(msg.backend) ? runReactTurn(msg) : runTurn(msg)).catch(() => {});
    return true;
  }
  if (msg.type === "panel:chat-model") {
    // Web modunda model seçimi yok; panel'in güncelleyebileceği bir durum yok.
    sendResponse({ ok: true });
    return true;
  }
  if (msg.type === "panel:chat-cancel") {
    handleCancel(msg, sendResponse);
    return true;
  }
  return false;
}