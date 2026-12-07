// Deneysel web sohbet modu: Gemini/ChatGPT sayfalarını DOM otomasyonu ile sürer.
// background.js, web backend'li panel:chat-* mesajlarını native host'a geçirmeden
// önce buraya yönlendirir. Sayfa turu boyunca panel'e chat_session/delta/done
// olayları aynı kanaldan (chrome.runtime.sendMessage) yayınlanır.

import {
  SITES, isWebBackend, nextDelta, turnState, sleep,
  POLL_MS, READY_TIMEOUT_MS
} from "./webchat-core.js";

const STORE_KEY = "webchat_tabs";
// Süren turlar: requestId -> { tabId, backend, aborted }
const turns = new Map();

function notify(type, data) {
  chrome.runtime.sendMessage({ type: `panel:${type}`, ...data }).catch(() => {});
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
    stopVisible: !!(stop && stop.offsetParent !== null)
  };
}

function webInsertAndSend(text, sels) {
  const pick = (list) => {
    for (const sel of list || []) {
      try { const el = document.querySelector(sel); if (el) return el; } catch { /* geçersiz */ }
    }
    return null;
  };
  const input = pick(sels.input);
  if (!input) return { inserted: false, sent: false };
  input.focus();
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(input);
  range.collapse(false); // imleç sona
  selection.removeAllRanges();
  selection.addRange(range);
  let inserted = false;
  try { inserted = document.execCommand("insertText", false, text); } catch { /* yoksay */ }
  if (!inserted && input.isContentEditable) {
    // Yedek: doğrudan iç metin + input olayı (bazı siteler execCommand'u reddeder).
    input.innerText = `${input.innerText || ""}${text}`;
    input.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
    inserted = true;
  }
  const send = pick(sels.sendButton);
  if (send && !send.disabled) { send.click(); return { inserted, sent: true }; }
  // Gönder düğmesi yoksa Enter olayı.
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
  input.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", bubbles: true }));
  return { inserted, sent: true };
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
      sendRes = await evalInTab(tabId, webInsertAndSend, [text, site]).catch(() => null);
      if (sendRes?.sent) break;
      await sleep(1500);
    }
    if (!sendRes?.sent) throw new Error(`${site.name} mesaj kutusu bulunamadı.`);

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
    runTurn(msg).catch(() => {});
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