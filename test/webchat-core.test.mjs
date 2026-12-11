// Fixture tests for the experimental web-chat core helpers (pure logic, no chrome).
import {
  WEB_BACKENDS, SITES, isWebBackend, nextDelta, turnState,
  STABLE_POLLS, MAX_WAIT_MS
} from "../extension/webchat-core.js";

let fail = 0; const ok = (c, m) => { console.log((c ? "  PASS " : "  FAIL ") + m); if (!c) fail++; };

// --- nextDelta: prefix-preserving tail -------------------------------------
ok(nextDelta("Hello", "Hello world") === " world", "growing text yields the new tail");
ok(nextDelta("Hello", "Hello") === "", "identical text yields nothing");
ok(nextDelta("Hello world", "Hello") === "", "shorter text yields nothing");
ok(nextDelta("Hello", "Goodbye world") === "", "non-prefix (site re-render) yields nothing");
ok(nextDelta("", "First") === "First", "empty emitted yields full text");
ok(nextDelta("x", null) === "" && nextDelta("x", 42) === "", "non-string full text yields nothing");

// --- turnState ---------------------------------------------------------------
const base = { stopVisible: false, stableCount: STABLE_POLLS, startedAt: 1000, now: 5000 };
ok(turnState(base) === "done", "stable text without stop button completes the turn");
ok(turnState({ ...base, stopVisible: true }) === null, "visible stop button keeps the turn running");
ok(turnState({ ...base, stableCount: STABLE_POLLS - 1 }) === null, "unstable text keeps the turn running");
ok(turnState({ stopVisible: false, stableCount: STABLE_POLLS, startedAt: 0, now: MAX_WAIT_MS + 1 }) === "timeout", "hard timeout fires");
ok(turnState({ stopVisible: false, stableCount: 0, startedAt: 0, now: 1 }) === null, "early poll is not done");

// --- SITES structure ---------------------------------------------------------
for (const backend of ["gemini-web", "chatgpt-web", "gemini-react", "chatgpt-react"]) {
  const site = SITES[backend];
  ok(!!site, `${backend} has a site config`);
  ok(typeof site?.url === "string" && site.url.startsWith("https://"), `${backend} url is https`);
  for (const key of ["input", "sendButton", "response", "stopButton"]) {
    ok(Array.isArray(site?.[key]) && site[key].length > 0, `${backend}.${key} is a non-empty selector list`);
  }
}
ok(SITES["gemini-web"].url === "https://gemini.google.com/app", "gemini url is the app page");
ok(SITES["chatgpt-web"].url === "https://chatgpt.com/", "chatgpt url is the chat page");

// --- 2026 arayüz regresyonları (chatgpt.com 2026-12 seçicileri) --------------
{
  const gpt = SITES["chatgpt-react"];
  ok(gpt.input[0] === 'div.ProseMirror[contenteditable="true"]',
    "2026: ProseMirror composer birincil seçici");
  ok(gpt.input.includes('div#prompt-textarea[contenteditable="true"]')
    && gpt.input.includes('form [contenteditable="true"]'),
    "2026: eski prompt-textarea ve genel form yedekleri korunuyor");
  ok(gpt.response[0] === '[data-chatgpt-assistant-response]',
    "2026: data-chatgpt-assistant-response yanıt bloğu birincil");
  ok(gpt.response.includes('div[data-message-author-role="assistant"]'),
    "2026: eski data-message-author-role yedeği korunuyor");
  ok(gpt.sendButton.some((s) => s.includes('data-testid="send-button"')),
    "2026: eski send-button testid'i yedek olarak duruyor");
  ok(gpt.sendButton.some((s) => s.includes('aria-label')),
    "2026: gönder düğmesinde aria-label yedeği var (testid'ler kalktı)");
  ok(gpt.stopButton.some((s) => s.includes('aria-label')),
    "2026: durdur düğmesinde aria-label yedeği var");
}
{
  const gem = SITES["gemini-react"];
  ok(gem.input.some((s) => s.includes('rich-textarea .ql-editor')),
    "Gemini: rich-textarea ql-editor seçicisi duruyor");
  ok(gem.response[0] === ".response-content",
    "Gemini: .response-content birincil yanıt seçici");
  ok(gem.stopButton.some((s) => s.includes('aria-label')),
    "Gemini: durdur aria-label yedekleri var (TR/EN)");
}

// --- isWebBackend -------------------------------------------------------------
ok(isWebBackend("gemini-web") && isWebBackend("chatgpt-web") && isWebBackend("gemini-react") && isWebBackend("chatgpt-react"), "web backends recognized");
ok(!isWebBackend("opencode") && !isWebBackend("claude") && !isWebBackend("codex") && !isWebBackend("agy"), "native backends are not web backends");
ok(!isWebBackend(undefined) && !isWebBackend(null), "missing backend is not a web backend");
ok(WEB_BACKENDS.size === 4, "exactly four web backends");
ok(SITES["gemini-react"].url === SITES["gemini-web"].url, "gemini-react shares the gemini site");
ok(SITES["chatgpt-react"].url === SITES["chatgpt-web"].url, "chatgpt-react shares the chatgpt site");

process.exit(fail ? 1 : 0);