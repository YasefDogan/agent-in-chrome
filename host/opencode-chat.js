import os from "node:os";

import { OpenCode } from "@opencode/client";
import { Service } from "@opencode/client/service";
import { buildPageContext } from "./backends/context.js";
import { writeModelCaps } from "./model-caps.js";

// Panel sohbeti yalnızca MCP araçlarını çalıştırır; kabuk/dosya araçları kapalı.
const MAX_TOOL_CALLS = 24;
const CHAT_PERMISSIONS = [
  { action: "mcp.use", resource: "*", effect: "allow" },
  { action: "tool.use", resource: "*", effect: "deny" }
];
const activeRuns = new Map();
let clientPromise;

async function getClient() {
  if (!clientPromise) {
    clientPromise = (async () => {
      const endpoint = await Service.ensure();
      return OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) });
    })().catch((error) => {
      clientPromise = null;
      throw error;
    });
  }
  return clientPromise;
}

function modelRef(model, available) {
  if (!model) return undefined;
  const found = available.find((item) => item.id === model.id && item.providerID === model.providerID);
  if (!found) throw new Error("Seçilen OpenCode modeli artık kullanılamıyor. Model listesini yenileyin.");
  const variant = model.variant && (found.variants || []).includes(model.variant) ? model.variant : undefined;
  return { id: found.id, providerID: found.providerID, variant };
}

// Saf liste seçici: fixture testleri doğrudan çağırır (ağ gerekmez).
export function pickModels(listed) {
  return (listed.data || [])
    // GitHub Copilot üyelikleri yalnızca "Auto" modunu destekliyor;
    // katalogda başka copilot modeli çıkarsa bile panelde gösterme.
    .filter((model) => model.enabled && (!model.type || model.type === "chat") && (model.providerID !== "github-copilot" || model.id === "auto"))
    .map((model) => ({
      id: model.id,
      providerID: model.providerID,
      label: `${model.name} (${model.providerID})`,
      variants: Array.isArray(model.variants) ? model.variants.map((variant) => variant.id) : [],
      vision: Array.isArray(model.capabilities?.input) ? model.capabilities.input.includes("image") : undefined
    }));
}

export async function chatInfo() {
  const client = await getClient();
  const [listed, current] = await Promise.all([
    client.model.list({}),
    client.model.default({})
  ]);
  const models = pickModels(listed);
  const defaultModel = current.data && {
    id: current.data.id,
    providerID: current.data.providerID,
    label: `${current.data.name} (${current.data.providerID})`,
    vision: Array.isArray(current.data.capabilities?.input) ? current.data.capabilities.input.includes("image") : undefined
  };
  return { models, defaultModel, version: (await client.server.info()).version };
}

export async function sendChat(msg, notify) {
  const client = await getClient();
  const info = await chatInfo();
  const selectedModel = modelRef(msg.model, info.models);
  let sessionID = msg.sessionID;
  if (sessionID && selectedModel) {
    await client.session.switchModel({ sessionID, model: selectedModel });
  }
  if (!sessionID) {
    const session = await client.session.create({
      title: String(msg.title || "Agent in Chrome").slice(0, 80),
      location: { directory: os.homedir() },
      model: selectedModel,
      permissions: CHAT_PERMISSIONS
    });
    sessionID = session.id;
  }

  const requestId = String(msg.requestId || "");
  const activeModel = selectedModel || info.defaultModel;
  // The MCP server process is shared across sessions; record the active
  // model's vision support so the tool runtime can guard screenshot/zoom.
  if (activeModel) {
    writeModelCaps({ model: `${activeModel.providerID}:${activeModel.id}`, vision: activeModel.vision !== false });
  }
  notify({ type: "chat_session", requestId, sessionID, model: activeModel });
  await runPrompt(client, { ...msg, requestId, sessionID, activeModel, noVision: activeModel?.vision === false }, notify);
}

async function runPrompt(client, msg, notify) {
  if (!msg.requestId || !msg.sessionID) throw new Error("Sohbet kimliği eksik.");
  if (activeRuns.has(msg.sessionID)) throw new Error("Bu sohbette bir yanıt zaten hazırlanıyor.");

  const controller = new AbortController();
  let watchdogTimer = null;
  const run = { controller, requestId: msg.requestId, started: false, finished: false, finish: null };
  activeRuns.set(msg.sessionID, run);
  const ready = {};
  ready.promise = new Promise((resolve, reject) => { ready.resolve = resolve; ready.reject = reject; });
  const toolNames = new Map();
  const stream = client.event.subscribe(
    {
      types: [
        "session.execution.started",
        "session.text.delta",
        "session.tool.input.started",
        "session.tool.called",
        "session.tool.success",
        "session.tool.failed",
        "session.idle",
        "session.execution.succeeded",
        "session.execution.failed",
        "session.execution.interrupted"
      ]
    },
    { signal: controller.signal }
  );

  const pump = (async () => {
    try {
      for await (const event of stream) {
        if (event.type === "server.connected") ready.resolve();
        if (event.data?.sessionID !== msg.sessionID) continue;
        if (event.type === "session.execution.started") run.started = true;
        if (event.type === "session.text.delta") {
          run.started = true;
          notify({ type: "chat_delta", requestId: msg.requestId, sessionID: msg.sessionID, delta: event.data.delta });
        } else if (event.type === "session.tool.input.started") {
          run.started = true;
          toolNames.set(event.data.id, event.data.name);
          notify({
            type: "chat_tool",
            requestId: msg.requestId,
            sessionID: msg.sessionID,
            tool: { id: event.data.id, name: event.data.name, state: "hazırlanıyor" }
          });
        } else if (event.type === "session.tool.called") {
          run.started = true;
          run.toolCalls = (run.toolCalls || 0) + 1;
          if (run.toolCalls > MAX_TOOL_CALLS) {
            client.session.interrupt({ sessionID: msg.sessionID }).catch(() => {});
            finish({
              type: "chat_error",
              error: `Araç adım sınırına ulaşıldı (${MAX_TOOL_CALLS}). Görevi daraltıp yeniden deneyin.`
            });
            break;
          }
          const name = toolDisplayName(toolNames.get(event.data.id) || "mcp_tool", event.data.input);
          toolNames.set(event.data.id, name);
          notify({
            type: "chat_tool",
            requestId: msg.requestId,
            sessionID: msg.sessionID,
            tool: {
              id: event.data.id,
              name,
              state: "çalışıyor",
              input: summarizeToolInput(event.data.input)
            }
          });
        } else if (event.type === "session.tool.success") {
          run.started = true;
          notify({
            type: "chat_tool",
            requestId: msg.requestId,
            sessionID: msg.sessionID,
            tool: {
              id: event.data.id,
              name: toolNames.get(event.data.id) || "mcp_tool",
              state: "tamam",
              result: summarizeToolResult(event.data.content)
            }
          });
        } else if (event.type === "session.tool.failed") {
          run.started = true;
          notify({
            type: "chat_tool",
            requestId: msg.requestId,
            sessionID: msg.sessionID,
            tool: {
              id: event.data.id,
              name: toolNames.get(event.data.id) || "mcp_tool",
              state: "hata",
              error: String(event.data.error?.message || "Araç başarısız oldu.").slice(0, 300)
            }
          });
        } else if (event.type === "session.execution.failed") {
          const failure = event.data.error?.message || "OpenCode görevi başarısız oldu.";
          if (!msg.retried && msg.activeModel && /500|image input|mmproj/i.test(failure)) {
            // Vision-incompatible model hit an image input: reset silently and retry.
            finish();
            recoverFromVisionFailure(client, msg, notify).catch(() => {});
            break;
          }
          finish({ type: "chat_error", error: failure });
        } else if (event.type === "session.execution.interrupted") {
          finish({ type: "chat_done", stopped: true });
        } else if (event.type === "session.execution.succeeded") {
          finish({ type: "chat_done" });
        } else if (event.type === "session.idle" && run.started) {
          finish({ type: "chat_done" });
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) finish({ type: "chat_error", error: error.message || String(error) });
    }
  })();

  function finish(result = null) {
    if (run.finished) return;
    run.finished = true;
    clearTimeout(watchdogTimer);
    if (result) notify({ ...result, requestId: msg.requestId, sessionID: msg.sessionID });
    activeRuns.delete(msg.sessionID);
    controller.abort();
  }
  run.finish = finish;

  // Backstop: never leak an active run if a backend stops emitting events.
  watchdogTimer = setTimeout(() => {
    finish({ type: "chat_error", error: "Yanıt çok uzun sürdüğü için görev sonlandırıldı. Yeniden deneyin." });
  }, 15 * 60_000);

  const readyTimeout = setTimeout(() => ready.reject(new Error("OpenCode event stream zaman aşımına uğradı.")), 10_000);
  try {
    await ready.promise;
    clearTimeout(readyTimeout);
    await client.session.prompt({
      sessionID: msg.sessionID,
      text: `${String(msg.text || "").slice(0, 6000)}${buildPageContext(msg.page)}${CHAT_HINT}${msg.noVision ? VISION_HINT : ""}`
    });
  } catch (error) {
    clearTimeout(readyTimeout);
    finish({ type: "chat_error", error: error.message || String(error) });
  }
  pump.catch(() => {});
}

const CHAT_HINT = [
  "",
  "",
  "Browser actions: use the agent-in-chrome MCP tools (browser_tabs, browser_page,",
  "browser_interact, browser_manage, auto_advance). Do not use shell or file tools.",
  "Read the page with browser_page before clicking, and keep every action visible."
].join("\n");

const VISION_HINT = [
  "",
  "",
  "This model has no vision input. Never use screenshot or zoom actions;",
  "read the page with browser_page, find and javascript_tool instead."
].join("\n");

const VISION_RETRY_GUIDANCE = "Ekran görüntüsü desteklenmiyor, görsel araçları kullanmadan DOM/metin araçlarıyla devam et.";

// Reactive recovery: the active model turned out to reject image input.
// Record vision:false, open a fresh session (the failed one may hold poisoned
// state), clear the panel reply and resend with guidance — no error shown.
async function recoverFromVisionFailure(client, msg, notify) {
  await writeModelCaps({ model: `${msg.activeModel.providerID}:${msg.activeModel.id}`, vision: false });
  const session = await client.session.create({
    title: String(msg.title || "Agent in Chrome").slice(0, 80),
    location: { directory: os.homedir() },
    model: msg.activeModel,
    permissions: CHAT_PERMISSIONS
  });
  notify({ type: "chat_session", requestId: msg.requestId, sessionID: session.id, model: msg.activeModel });
  notify({ type: "chat_reset", requestId: msg.requestId, sessionID: session.id });
  await runPrompt(
    client,
    {
      ...msg,
      sessionID: session.id,
      text: `${VISION_RETRY_GUIDANCE}\n${String(msg.text || "")}`,
      noVision: true,
      retried: true
    },
    notify
  );
}

function toolDisplayName(name, input) {
  const code = input && typeof input.code === "string" ? input.code : "";
  const match = code.match(/tools\[["']([^"']+)["']\]\s*\.\s*([A-Za-z0-9_]+)/) ||
    code.match(/tools\.([A-Za-z0-9_]+)\s*\.\s*([A-Za-z0-9_]+)/);
  return match ? `${match[1]} · ${match[2]}` : name;
}

function summarizeToolInput(input) {
  if (!input || typeof input !== "object") return "";
  try {
    return JSON.stringify(input).slice(0, 240);
  } catch {
    return "";
  }
}

function summarizeToolResult(content) {
  if (!Array.isArray(content)) return "";
  return content
    .filter((part) => part && part.type === "text" && part.text)
    .map((part) => String(part.text))
    .join("\n")
    .slice(0, 400);
}

export async function cancelChat(sessionID) {
  if (!sessionID) return;
  const client = await getClient();
  await client.session.interrupt({ sessionID });
  activeRuns.get(sessionID)?.finish?.({ type: "chat_done", stopped: true });
}
