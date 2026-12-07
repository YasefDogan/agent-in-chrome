// Deneysel web sohbet modunun saf yardımcıları (Gemini/ChatGPT DOM otomasyonu).
// chrome API kullanmaz; fixture testleri bu fonksiyonları doğrudan çağırır.

export const WEB_BACKENDS = new Set(["gemini-web", "chatgpt-web"]);

// Site başına merkezî seçici yapılandırması. Çoklu selector denenir (site
// arayüzleri değişebildiği için yedeklilik); yeni bir site eklemek için buraya
// girdi eklemek yeterli.
export const SITES = {
  "gemini-web": {
    name: "Gemini",
    url: "https://gemini.google.com/app",
    input: [
      'rich-textarea .ql-editor[contenteditable="true"]',
      'div[contenteditable="true"][role="textbox"]'
    ],
    sendButton: [
      'button.send-button',
      'button[aria-label="Send message"]',
      'button[aria-label*="Send"]'
    ],
    response: [
      "model-response-text",
      ".response-content"
    ],
    stopButton: [
      'button[aria-label*="Stop"]',
      'mat-icon[data-mat-icon-name="stop"]'
    ]
  },
  "chatgpt-web": {
    name: "ChatGPT",
    url: "https://chatgpt.com/",
    input: [
      'div#prompt-textarea[contenteditable="true"]',
      'form [contenteditable="true"]'
    ],
    sendButton: [
      'button[data-testid="send-button"]'
    ],
    response: [
      'div[data-message-author-role="assistant"]'
    ],
    stopButton: [
      'button[data-testid="stop-button"]'
    ]
  }
};

export function isWebBackend(backend) {
  return WEB_BACKENDS.has(backend);
}

export const POLL_MS = 700;        // yoklama aralığı
export const STABLE_POLLS = 3;     // ~2.1 sn değişmezse yanıt tamam sayılır
export const MAX_WAIT_MS = 180_000; // tur başına sert zaman aşımı
export const READY_TIMEOUT_MS = 45_000; // sayfa seçici hazır olma süresi

// Önek korumalı fark: yalnızca yeni eklenen kuyruk döner. Site yeniden
// render edip metni farklı başlatırsa "" döner (panelde metin çiftleşmesin).
export function nextDelta(emitted, full) {
  if (typeof full !== "string" || full.length <= emitted.length) return "";
  return full.startsWith(emitted) ? full.slice(emitted.length) : "";
}

// Tur durumu: "done" | "timeout" | null.
export function turnState({ stopVisible, stableCount, startedAt, now }) {
  if (now - startedAt > MAX_WAIT_MS) return "timeout";
  if (!stopVisible && stableCount >= STABLE_POLLS) return "done";
  return null;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}