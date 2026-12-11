// Tema tek kaynaktan gelir: ../theme.js sayfa göstergesiyle (__agy_working_host)
// aynı paleti tanımlar; panel.css'teki :root değerleri yalnızca yedektir.
(() => {
  const T = self.AGENT_THEME;
  if (!T) return;
  const root = document.documentElement.style;
  if (T.accent) root.setProperty("--accent", T.accent);
  if (T.accentDeep) root.setProperty("--accent-hover", T.accentDeep);
})();

const STORE_KEY = "agent_chat_panel_v1";
const MAX_CHATS = 12;
const MAX_MESSAGES = 80;
const MAX_RECENT_MODELS = 5;

const $ = (id) => document.getElementById(id);
const chatLog = $("chatLog");
const engineSelect = $("engineSelect");
const historyButton = $("historyButton");
const historyPanel = $("historyPanel");
const historyBackdrop = $("historyBackdrop");
const historyList = $("historyList");
const modelButton = $("modelButton");
const modelButtonText = $("modelButtonText");
const modelDot = $("modelDot");
const modelPanel = $("modelPanel");
const modelPanelBackdrop = $("modelPanelBackdrop");
const modelList = $("modelList");
const effortStep = $("effortStep");
const effortList = $("effortList");
const modelPanelTitle = $("modelPanelTitle");
const modelStepBack = $("modelStepBack");
const promptInput = $("prompt");
const sendButton = $("sendButton");
const stopButton = $("stopButton");
const sendStatus = $("sendStatus");
const connectionStatus = $("connectionStatus");
const emptyState = $("emptyState");

let state = { chats: [], activeId: null };
let models = [];
let activeTurn = null;
let drawerStep = "model";
let modelDirty = false;

// Her backend'in panelde görünen adı ve model düğmesindeki nokta rengi.
const BACKEND_LABELS = { opencode: "OpenCode", claude: "Claude Code", codex: "Codex", agy: "Antigravity", "gemini-web": "Gemini (web)", "gemini-react": "Gemini Mod 2", "chatgpt-web": "ChatGPT (web)", "chatgpt-react": "ChatGPT Mod 2" };
const BACKEND_COLORS = { opencode: "#6c63ff", claude: "#d97757", codex: "#10a37f", agy: "#4285f4", "gemini-web": "#4285f4", "gemini-react": "#6ea8fe", "chatgpt-web": "#10a37f", "chatgpt-react": "#45c4a0" };
// Deneysel web modu: model listesi yok, mesajlar Gemini/ChatGPT sekmesinden
// DOM otomasyonuyla akıtılır (background.js webchat.js).
const WEB_BACKENDS = new Set(["gemini-web", "gemini-react", "chatgpt-web", "chatgpt-react"]);
const isWebBackend = (id) => WEB_BACKENDS.has(id);

function backendLabel(id) {
  return BACKEND_LABELS[id] || id;
}

function shortModelLabel(model) {
  return model ? String(model.label || model.id).split(" (")[0] : "";
}

function modelLine(chat) {
  const backendId = chat?.backend || "opencode";
  const backend = backendLabel(backendId);
  // Web modunda model/efor yok: yalnızca backend adı görünür.
  if (isWebBackend(backendId)) return backend;
  if (!chat?.model) return `${backend} · model seçilmedi`;
  const parts = [backend, shortModelLabel(chat.model)];
  if (chat.variant) parts.push(chat.variant);
  return parts.join(" · ");
}

function makeId() {
  return crypto.randomUUID();
}

function activeChat() {
  return state.chats.find((chat) => chat.id === state.activeId) || null;
}

function save() {
  // Geçmişe yalnızca mesajı atılmış sohbetler kaydedilir; henüz boş olan
  // "Yeni sohbet" taslağı (yazı yazılmış ama gönderilmemiş) geçmişte görünmez.
  const sent = state.chats.filter((chat) => (chat.messages || []).length > 0);
  const draft = state.chats.find((chat) => (chat.messages || []).length === 0 && chat.id === state.activeId);
  state.chats = draft ? [...sent.slice(-MAX_CHATS), draft] : sent.slice(-MAX_CHATS);
  for (const chat of state.chats) chat.messages = chat.messages.slice(-MAX_MESSAGES);
  return chrome.storage.local.set({ [STORE_KEY]: state });
}

function status(text, isError = false) {
  connectionStatus.textContent = text;
  connectionStatus.dataset.error = isError ? "true" : "false";
}

function renderHistory() {
  historyList.replaceChildren();
  const chats = [...state.chats].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  for (const chat of chats) {
    const item = document.createElement("div");
    item.className = `history-item${chat.id === state.activeId ? " active" : ""}`;
    const open = document.createElement("button");
    open.type = "button";
    open.className = "history-open";
    open.textContent = chat.title || "Yeni sohbet";
    open.title = chat.title || "Yeni sohbet";
    open.addEventListener("click", () => {
      state.activeId = chat.id;
      closeHistory();
      render();
      save();
    });
    const del = document.createElement("button");
    del.type = "button";
    del.className = "history-delete";
    del.title = "Sohbeti sil";
    del.setAttribute("aria-label", "Sohbeti sil");
    del.textContent = "×";
    del.addEventListener("click", () => deleteChat(chat.id));
    item.append(open, del);
    historyList.append(item);
  }
}

async function deleteChat(id) {
  const index = state.chats.findIndex((chat) => chat.id === id);
  if (index === -1) return;
  state.chats.splice(index, 1);
  if (state.activeId === id) {
    if (!state.chats.length) { addChat(); return; }
    state.activeId = state.chats.at(-1).id;
  }
  await save();
  render();
}

// Sohbette gösterilen ekran görüntüleri (bellek içi; storage'a yazılmaz).
const chatImages = new Map();
let chatImageSeq = 0;

function renderMessages() {
  chatLog.querySelectorAll(".message").forEach((node) => node.remove());
  const chat = activeChat();
  const messages = chat?.messages || [];
  emptyState.hidden = messages.length > 0;
  for (const message of messages) {
    const article = document.createElement("article");
    article.className = `message ${message.role}${message.error ? " error" : ""}${message.pending ? " pending" : ""}`;
    const role = document.createElement("p");
    role.className = "message-role";
    role.textContent = message.role === "user" ? "Sen" : "Agent";
    const body = document.createElement("div");
    body.className = "message-body";
    // [[img:data:image/...]] işareti satır içi ekran görüntüsü olarak çizilir;
    // kalan metin düz yazı olarak kalır. İşaret yoksa eski davranış aynıdır.
    const IMG = /\[\[img:([^)\s]+)\]\]/g;
    const raw = message.text || "";
    if (raw.includes("[[img:")) {
      let last = 0;
      let match;
      while ((match = IMG.exec(raw))) {
        if (match.index > last) {
          body.append(document.createTextNode(raw.slice(last, match.index)));
        }
        const img = document.createElement("img");
        img.className = "message-image";
        img.alt = "Ekran görüntüsü";
        img.src = chatImages.get(match[1]) || match[1];
        body.append(img);
        last = IMG.lastIndex;
      }
      if (last < raw.length) body.append(document.createTextNode(raw.slice(last)));
    } else {
      body.textContent = raw;
    }
    article.append(role, body);
    if (Array.isArray(message.tools) && message.tools.length) {
      const tools = document.createElement("ul");
      tools.className = "message-tools";
      for (const tool of message.tools) {
        const item = document.createElement("li");
        item.className = `tool ${tool.state === "hata" ? "error" : tool.state === "tamam" ? "done" : "running"}`;
        const name = document.createElement("span");
        name.className = "tool-name";
        name.textContent = `MCP · ${tool.name || "tool"}`;
        const state = document.createElement("span");
        state.className = "tool-state";
        state.textContent = tool.state || "";
        item.append(name, state);
        if (tool.input) {
          const input = document.createElement("code");
          input.className = "tool-input";
          input.textContent = tool.input;
          item.append(input);
        }
        tools.append(item);
      }
      article.append(tools);
    }
    if (message.contextLabel) {
      const context = document.createElement("div");
      context.className = "message-context";
      context.textContent = `Sayfa bağlamı: ${message.contextLabel}`;
      article.append(context);
    }
    chatLog.append(article);
  }
  chatLog.scrollTop = chatLog.scrollHeight;
}

function render() {
  renderHistory();
  renderMessages();
  const chat = activeChat();
  engineSelect.value = chat?.backend || "opencode";
  renderModelButton();
  renderModelPanel();
  sendButton.hidden = !!activeTurn;
  stopButton.hidden = !activeTurn;
  $("newChat").disabled = !!activeTurn;
}

function modelKey(model) {
  return `${model.providerID}:${model.id}`;
}

function renderModelButton() {
  const chat = activeChat();
  const backend = chat?.backend || "opencode";
  let text = backendLabel(backend);
  let dot = BACKEND_COLORS[backend] || null;
  // Web modunda model seçimi yok; düğme backend adını gösterir.
  if (chat?.model && !isWebBackend(backend)) {
    text = shortModelLabel(chat.model) + (chat.variant ? ` · ${chat.variant}` : "");
    dot = providerColor(chat.model.providerID || "");
  }
  modelButtonText.textContent = text;
  modelDot.hidden = !dot;
  if (dot) modelDot.style.background = dot;
  // Dört backend'in de model listesi var; düğme yalnızca yanıt sürerken kapalı.
  modelButton.disabled = !!activeTurn;
}

const PROVIDER_COLORS = {
  anthropic: "#d97757", openai: "#10a37f", google: "#4285f4", gemini: "#4285f4",
  opencode: "#6c63ff", xai: "#3a3a3a", groq: "#f55036", deepseek: "#4d6bfe",
  mistral: "#fa5a09", cerebras: "#0ea5e9", github: "#24292f", zai: "#e11d48",
  minimax: "#1e6fff", alibaba: "#ff6a00", cohere: "#5e63f6", perplexity: "#20808d",
};
const FALLBACK_COLORS = ["#2563eb", "#4d6bfe", "#0e8a6d", "#1d4ed8", "#7c5cbf", "#1f7a8c"];

function providerLabel(providerID) {
  const known = {
    anthropic: "Anthropic", openai: "OpenAI", google: "Google", gemini: "Google",
    opencode: "OpenCode", xai: "xAI", groq: "Groq", deepseek: "DeepSeek",
    mistral: "Mistral", cerebras: "Cerebras", github: "GitHub", zai: "Z.AI",
    minimax: "MiniMax", alibaba: "Alibaba", cohere: "Cohere", perplexity: "Perplexity",
  };
  if (known[providerID]) return known[providerID];
  return providerID.charAt(0).toUpperCase() + providerID.slice(1);
}

function providerColor(providerID) {
  if (PROVIDER_COLORS[providerID]) return PROVIDER_COLORS[providerID];
  let hash = 0;
  for (const char of providerID) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return FALLBACK_COLORS[hash % FALLBACK_COLORS.length];
}

function modelOption(item, chat) {
  const option = document.createElement("button");
  option.type = "button";
  option.className = `model-option${chat?.model && modelKey(chat.model) === item.key ? " selected" : ""}`;
  option.title = item.label;
  const provider = item.value.providerID || "";
  const avatar = document.createElement("span");
  avatar.className = "model-avatar";
  avatar.style.background = providerColor(provider);
  avatar.textContent = providerLabel(provider).charAt(0);
  const text = document.createElement("span");
  text.className = "model-text";
  const name = document.createElement("span");
  name.className = "model-name";
  name.textContent = item.label.split(" (")[0];
  const sub = document.createElement("span");
  sub.className = "model-sub";
  sub.textContent = providerLabel(provider);
  text.append(name, sub);
  const star = document.createElement("span");
  star.className = `model-star${(state.favoriteModels || []).includes(item.key) ? " starred" : ""}`;
  star.title = "Favorilere ekle / çıkar";
  star.setAttribute("role", "button");
  star.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M8 1.9l1.85 3.75 4.15.6-3 2.93.7 4.13L8 11.36l-3.7 1.95.7-4.13-3-2.93 4.15-.6z"/></svg>';
  star.addEventListener("click", (event) => { event.stopPropagation(); toggleFavorite(item); });
  const check = document.createElement("span");
  check.className = "model-check";
  check.textContent = "✓";
  option.append(avatar, text, star, check);
  option.addEventListener("click", () => selectModel(item));
  return option;
}

async function toggleFavorite(item) {
  const list = state.favoriteModels || [];
  state.favoriteModels = list.includes(item.key)
    ? list.filter((key) => key !== item.key)
    : [item.key, ...list];
  await save();
  render();
}

function modelGroupTitle(text) {
  const title = document.createElement("p");
  title.className = "model-group-title";
  title.textContent = text;
  return title;
}

function renderModelPanel() {
  const chat = activeChat();
  const onEffort = drawerStep === "effort";
  modelStepBack.hidden = !onEffort;
  modelList.hidden = onEffort;
  effortStep.hidden = !onEffort;
  modelPanelTitle.textContent = onEffort
    ? `Efor · ${shortModelLabel(chat?.model)}`
    : "Model";
  if (onEffort) renderEffortList();
  else renderModelList();
}

function renderModelList() {
  const chat = activeChat();
  modelList.replaceChildren();
  if (isWebBackend(chat?.backend)) {
    // Web modu: site kendi varsayılan modeliyle yanıtlar; seçilecek model yok.
    const note = modelGroupTitle("Web modunda model seçimi yok — site varsayılanını kullanır.");
    modelList.append(note);
    return;
  }
  const favKeys = new Set(state.favoriteModels || []);
  const favorites = [...favKeys].map((key) => models.find((item) => item.key === key)).filter(Boolean);
  if (favorites.length) {
    modelList.append(modelGroupTitle("Favoriler"));
    for (const item of favorites) modelList.append(modelOption(item, chat));
  }
  const recent = (state.recentModels || []).map((key) => models.find((item) => item.key === key)).filter(Boolean);
  const usedKeys = new Set([...favKeys, ...recent.map((item) => item.key)]);
  const visibleRecent = recent.filter((item) => !favKeys.has(item.key));
  if (visibleRecent.length) {
    modelList.append(modelGroupTitle("Son kullanılanlar"));
    for (const item of visibleRecent) modelList.append(modelOption(item, chat));
  }
  const groups = new Map();
  for (const item of models) {
    if (usedKeys.has(item.key)) continue;
    const provider = item.value.providerID || "other";
    if (!groups.has(provider)) groups.set(provider, []);
    groups.get(provider).push(item);
  }
  for (const [provider, items] of groups) {
    modelList.append(modelGroupTitle(providerLabel(provider)));
    for (const item of items) modelList.append(modelOption(item, chat));
  }
}

function renderEffortList() {
  const chat = activeChat();
  const variants = Array.isArray(chat?.model?.variants) ? chat.model.variants : [];
  effortList.replaceChildren();
  const options = [{ value: "", label: "Otomatik" }, ...variants.map((variant) => ({ value: variant, label: variant }))];
  for (const option of options) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `effort-option${(chat?.variant || "") === option.value ? " selected" : ""}`;
    button.textContent = option.label;
    button.addEventListener("click", () => selectVariant(option.value));
    effortList.append(button);
  }
}

function openModelPanel() {
  drawerStep = "model";
  renderModelPanel();
  modelPanel.hidden = false;
  modelPanelBackdrop.hidden = false;
  requestAnimationFrame(() => modelPanel.classList.add("open"));
}

function closeModelPanel() {
  modelPanel.classList.remove("open");
  modelPanelBackdrop.hidden = true;
  setTimeout(() => { if (!modelPanel.classList.contains("open")) modelPanel.hidden = true; }, 200);
  // Model listesinde seçim yapılmış ama çekmecede kapatıldıysa backend'i
  // güncel model/eforla haber ver (efor adımında kapatma da buradan geçer).
  if (modelDirty) {
    modelDirty = false;
    void pushModelToBackend();
  }
}

async function selectModel(item) {
  const chat = activeChat();
  if (!chat || activeTurn) return;
  chat.model = item.value;
  const variants = Array.isArray(item.value.variants) ? item.value.variants : [];
  if (chat.variant && !variants.includes(chat.variant)) chat.variant = null;
  chat.updatedAt = Date.now();
  modelDirty = true;
  await save();
  render();
  if (variants.length) {
    // Model → efor adımı: çekmece model listesinden efor listesine geçer.
    drawerStep = "effort";
    renderModelPanel();
  } else {
    closeModelPanel();
  }
}

async function selectVariant(value) {
  const chat = activeChat();
  if (!chat || activeTurn) return;
  chat.variant = value || null;
  chat.updatedAt = Date.now();
  await save();
  render();
  closeModelPanel();
}

async function pushModelToBackend() {
  const chat = activeChat();
  if (!chat?.sessionID || !chat.model || activeTurn) return;
  const response = await chrome.runtime.sendMessage({
    type: "panel:chat-model",
    sessionID: chat.sessionID,
    model: { ...chat.model, variant: chat.variant || undefined },
    backend: chat.backend
  });
  if (!response?.ok) status(response?.error || "Model değiştirilemedi", true);
}

function addChat() {
  const model = models[0]?.value || null;
  const chat = { id: makeId(), sessionID: null, backend: engineSelect.value || "opencode", title: "Yeni sohbet", model, messages: [], updatedAt: Date.now() };
  state.chats.push(chat);
  state.activeId = chat.id;
  save();
  render();
  promptInput.focus();
}

function renderModels(data, backend = "opencode") {
  // chatInfo() returns { models, defaultModel, version }; the panel used to
  // read `.current`, which never exists, so the default selection was lost.
  models = Array.isArray(data?.models) ? data.models.map((model) => ({
    key: modelKey(model), value: model, label: model.label
  })) : [];
  const chat = activeChat();
  const selected = data?.defaultModel && models.find((item) => item.key === modelKey(data.defaultModel));
  if (chat && !chat.model && selected) chat.model = selected.value;
  const shown = (chat?.model && models.find((item) => item.key === modelKey(chat.model))) || selected;
  $("modelLabel").textContent = isWebBackend(backend)
    ? backendLabel(backend)
    : shown
      ? modelLine({ ...chat, backend, model: shown.value, variant: chat?.variant || shown.value.variant || null })
      : models.length ? modelLine(chat || { backend }) : `${backendLabel(backend)} modeli bulunamadı`;
  render();
}

function chatForRequest(requestId) {
  const id = activeTurn?.requestId === requestId ? activeTurn.chatId : null;
  return state.chats.find((chat) => chat.id === id) || null;
}

function applyChatEvent(message) {
  if (message.type === "panel:chat_info") {
    if (message.ok === false) status(message.error || "Motor bağlanamadı", true);
    else {
      renderModels(message.data, message.backend || "opencode");
      status(`${backendLabel(message.backend || "opencode")} hazır`);
    }
    return;
  }
  if (message.type === "panel:chat_session") {
    const chat = chatForRequest(message.requestId);
    if (chat) {
      chat.sessionID = message.sessionID;
      // The host may send a bare { id, providerID, variant } ref without
      // label/variants; merge it into the catalogued model so the button
      // never renders `undefined`.
      if (message.model) {
        const found = models.find((item) => item.key === modelKey(message.model));
        const variant = message.model.variant ?? null;
        chat.model = found
          ? { ...found.value, variant }
          : { ...chat.model, ...message.model, variant, label: message.model.label || chat.model?.label || modelKey(message.model) };
      }
      save();
    }
    return;
  }
  if (message.type === "panel:chat_model") {
    if (message.error) status(message.error, true);
    else status("Model değiştirildi");
    return;
  }
  if (message.type === "panel:chat_reset") {
    const chat = chatForRequest(message.requestId);
    const reply = chat?.messages.find((item) => item.id === activeTurn?.replyId);
    if (reply) {
      reply.text = "";
      reply.tools = [];
      reply.pending = true;
      renderMessages();
      save();
    }
    return;
  }
  if (message.type === "panel:chat_delta") {
    const chat = chatForRequest(message.requestId);
    const reply = chat?.messages.find((item) => item.id === activeTurn?.replyId);
    if (reply) {
      reply.pending = false;
      // Data URL'ler storage'ı şişirmesin: bellek içi anahtarla değiştirilir.
      let delta = String(message.delta || "");
      delta = delta.replace(/\[\[img:(data:[^)\s]+)\]\]/g, (match, url) => {
        const key = `img${++chatImageSeq}`;
        chatImages.set(key, url);
        return `[[img:${key}]]`;
      });
      reply.text += delta;
      renderMessages();
      save();
    }
    return;
  }
  if (message.type === "panel:chat_tool") {
    const chat = chatForRequest(message.requestId);
    const reply = chat?.messages.find((item) => item.id === activeTurn?.replyId);
    const tool = message.tool;
    if (reply && tool) {
      reply.tools = reply.tools || [];
      const key = tool.id || tool.name;
      const existing = reply.tools.find((item) => (item.id || item.name) === key);
      if (existing) Object.assign(existing, tool);
      else reply.tools.push({ ...tool });
      if (tool.name) sendStatus.textContent = `${tool.name} · ${tool.state || "çalışıyor"}`;
      renderMessages();
      save();
    }
    return;
  }
  if (message.type === "panel:chat_done" || message.type === "panel:chat_error") {
    const chat = chatForRequest(message.requestId);
    const reply = chat?.messages.find((item) => item.id === activeTurn?.replyId);
    if (reply) {
      reply.pending = false;
      if (message.type === "panel:chat_error") {
        reply.error = true;
        reply.text = message.error || "Sohbet motoru yanıt veremedi.";
      }
      if (message.type === "panel:chat_done" && !reply.text) {
        reply.text = message.stopped
          ? "Yanıt durduruldu."
          : reply.tools?.length ? "Araç çağrıları tamamlandı." : "";
      }
    }
    activeTurn = null;
    sendStatus.textContent = "";
    const doneChat = chatForRequest(message.requestId);
    if (doneChat) doneChat.updatedAt = Date.now();
    render();
    save();
  }
}

async function load() {
  const stored = await chrome.storage.local.get(STORE_KEY);
  if (stored[STORE_KEY]?.chats) state = stored[STORE_KEY];
  if (!Array.isArray(state.recentModels)) state.recentModels = [];
  if (!Array.isArray(state.favoriteModels)) state.favoriteModels = [];
  // activeTurn lives only in memory; after a reload stale pending replies can never resolve.
  for (const chat of state.chats) {
    for (const message of chat.messages) {
      if (message.pending) {
        message.pending = false;
        if (!message.text) message.text = "Yanıt önceki oturumda kaldığı için tamamlanamadı.";
      }
    }
  }
  if (!state.chats.length) addChat();
  else if (!activeChat()) state.activeId = state.chats.at(-1).id;
  render();
  const backend = activeChat()?.backend || "opencode";
  status(`${backendLabel(backend)} bağlantısı kontrol ediliyor`);
  const requestId = makeId();
  const response = await chrome.runtime.sendMessage({ type: "panel:chat-info", requestId, backend });
  if (!response?.ok) status(response?.error || "Sohbet motoru bağlanamadı", true);
}

async function sendMessage(event) {
  event.preventDefault();
  const text = promptInput.value.trim();
  const chat = activeChat();
  if (!text || !chat || activeTurn) return;

  let page = null;
  if ($("includePage").checked) {
    sendStatus.textContent = "Sayfa okunuyor";
    const context = await chrome.runtime.sendMessage({ type: "panel:page-context" });
    if (!context?.ok) {
      sendStatus.textContent = context?.error || "Sayfa okunamadı";
      return;
    }
    page = context.page;
  }

  const userMessage = { id: makeId(), role: "user", text, contextLabel: page?.url ? new URL(page.url).host : null };
  const reply = { id: makeId(), role: "assistant", text: "", tools: [], pending: true };
  chat.messages.push(userMessage, reply);
  if (chat.title === "Yeni sohbet") chat.title = text.slice(0, 44) || "Yeni sohbet";
  const requestId = makeId();
  activeTurn = { requestId, chatId: chat.id, replyId: reply.id, sessionID: chat.sessionID };
  chat.updatedAt = Date.now();
  // Only models actually used in a sent message count as "recently used".
  if (chat.model) {
    const key = modelKey(chat.model);
    state.recentModels = [key, ...(state.recentModels || []).filter((item) => item !== key)].slice(0, MAX_RECENT_MODELS);
  }
  promptInput.value = "";
  sendStatus.textContent = `${backendLabel(chat.backend)} yanıtlıyor`;
  render();
  await save();

  const response = await chrome.runtime.sendMessage({
    type: "panel:chat-send",
    requestId,
    backend: chat.backend || "opencode",
    sessionID: chat.sessionID,
    chatId: chat.id, // web modu: sohbet başına kalıcı sekme anahtarı
    title: chat.title,
    model: chat.model ? { ...chat.model, variant: chat.variant || undefined } : null,
    text,
    page
  });
  if (!response?.ok) applyChatEvent({ type: "panel:chat_error", requestId, error: response?.error });
}

chrome.runtime.onMessage.addListener((message) => applyChatEvent(message));
$("composer").addEventListener("submit", sendMessage);
promptInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $("composer").requestSubmit();
  }
});
$("newChat").addEventListener("click", addChat);
historyButton.addEventListener("click", () => {
  renderHistory();
  historyPanel.hidden = false;
  historyBackdrop.hidden = false;
  requestAnimationFrame(() => historyPanel.classList.add("open"));
});
$("historyPanelClose").addEventListener("click", closeHistory);
historyBackdrop.addEventListener("click", closeHistory);
function closeHistory() {
  historyPanel.classList.remove("open");
  historyBackdrop.hidden = true;
  setTimeout(() => { if (!historyPanel.classList.contains("open")) historyPanel.hidden = true; }, 200);
}
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (!modelPanel.hidden) closeModelPanel();
  if (!historyPanel.hidden) closeHistory();
});
modelButton.addEventListener("click", () => (modelPanel.hidden ? openModelPanel() : closeModelPanel()));
$("modelPanelClose").addEventListener("click", closeModelPanel);
modelPanelBackdrop.addEventListener("click", closeModelPanel);
modelStepBack.addEventListener("click", () => {
  drawerStep = "model";
  renderModelPanel();
});
engineSelect.addEventListener("change", async () => {
  const chat = activeChat();
  if (!chat) return;
  chat.backend = engineSelect.value;
  chat.sessionID = null;
  // The new backend has its own default model; drop the old backend's pick so
  // chat_info's defaultModel applies cleanly.
  chat.model = null;
  chat.variant = null;
  modelDirty = false;
  await save();
  // Update the footer immediately; the refreshed list only arrives with the
  // chat_info reply, and the old backend's models must not linger until then.
  models = [];
  render();
  $("modelLabel").textContent = `${backendLabel(chat.backend)} bağlanıyor`;
  status(`${backendLabel(chat.backend)} bağlantısı kontrol ediliyor`);
  const response = await chrome.runtime.sendMessage({ type: "panel:chat-info", requestId: makeId(), backend: chat.backend });
  if (!response?.ok) {
    models = [];
    render();
    status(response?.error || "Sohbet motoru bağlanamadı", true);
  }
});
stopButton.addEventListener("click", async () => {
  if (!activeTurn) return;
  sendStatus.textContent = "Durduruluyor";
  const response = await chrome.runtime.sendMessage({
    type: "panel:chat-cancel",
    requestId: activeTurn.requestId,
    backend: activeChat()?.backend || "opencode",
    sessionID: activeTurn.sessionID
  });
  if (!response?.ok) status(response?.error || "Durdurulamadı", true);
});
load().catch((error) => status(error.message || "Panel başlatılamadı", true));
