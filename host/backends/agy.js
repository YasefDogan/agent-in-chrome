import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { buildPageContext } from "./context.js";

const execFileAsync = promisify(execFile);
const active = new Map();

// agy's --effort is session-global, so every catalog model offers the same
// effort ladder in the panel's step drawer.
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

// `agy models` prints one TSV row per model: id<TAB>Name (progress text goes
// to stderr, so stdout is pure data).
export function parseModels(stdout) {
  return String(stdout || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.includes("\t"))
    .map((line) => {
      const tab = line.indexOf("\t");
      const id = line.slice(0, tab).trim();
      const label = line.slice(tab + 1).trim();
      return { id, label: label || id };
    })
    .filter((model) => model.id && !/\s/.test(model.id));
}

async function fetchModels() {
  const { stdout } = await execFileAsync(
    "cmd.exe",
    ["/d", "/s", "/c", "agy", "models"],
    { windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
  );
  return parseModels(stdout);
}

// -p always takes its value (= form, as agy's own error text recommends) and
// must come with --output-format so the turn streams as JSONL on stdout.
export function buildArgs(msg, text) {
  const args = ["--output-format", "stream-json", `-p=${text}`];
  if (msg.model?.id) args.push("--model", msg.model.id);
  if (msg.model?.variant) args.push("--effort", msg.model.variant);
  if (msg.sessionID) args.push("--conversation", msg.sessionID);
  return args;
}

// Pure line handler so fixture tests can drive a whole JSONL stream without
// spawning. Returns { done:true } / { error:"..." } for terminal events.
export function handleLine(line, run, notify, msg) {
  let event;
  try { event = JSON.parse(line); } catch { return; }
  if (!event || typeof event !== "object") return;

  const conversationId = event.conversation_id
    || event.init?.conversation_id
    || event.step_update?.conversation_id
    || event.result?.conversation_id;
  if (conversationId) run.sessionID = conversationId;

  if (event.event === "init") {
    notify({ type: "chat_session", requestId: msg.requestId, sessionID: run.sessionID });
  } else if (event.event === "step_update") {
    const step = event.step_update || {};
    if (step.step_type === "agent_response") {
      if (step.text_delta) {
        run.wrote = true;
        notify({ type: "chat_delta", requestId: msg.requestId, sessionID: run.sessionID, delta: step.text_delta });
      }
    } else if (step.state === "ACTIVE" && step.step_type && step.step_type !== "user_input") {
      notify({ type: "chat_tool", requestId: msg.requestId, sessionID: run.sessionID, tool: step.tool || step.name || step.step_type });
    }
  } else if (event.event === "result") {
    const result = event.result || {};
    if (result.status && result.status !== "SUCCESS") {
      return { error: String(result.error || result.message || `agy çalışması başarısız oldu (${result.status}).`) };
    }
    if (!run.wrote && result.response) {
      notify({ type: "chat_delta", requestId: msg.requestId, sessionID: run.sessionID, delta: String(result.response) });
    }
    return { done: true };
  }
}

function runTurn(msg, notify) {
  const text = `${String(msg.text || "").slice(0, 6000)}${buildPageContext(msg.page)}`;
  const child = spawn("cmd.exe", ["/d", "/s", "/c", "agy", ...buildArgs(msg, text)], {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"]
  });
  const run = { child, stopped: false, sessionID: msg.sessionID || null, wrote: false };
  active.set(msg.requestId, run);

  let buffer = "";
  let stderr = "";
  const finish = (result) => {
    if (active.get(msg.requestId) !== run) return;
    active.delete(msg.requestId);
    notify({ ...result, requestId: msg.requestId, sessionID: run.sessionID });
  };

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      const outcome = handleLine(line, run, notify, msg);
      if (outcome?.error) finish({ type: "chat_error", error: outcome.error });
      else if (outcome?.done) finish({ type: "chat_done", stopped: run.stopped });
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  child.on("error", (error) => finish({ type: "chat_error", error: error.message }));
  child.on("close", (code) => {
    if (active.get(msg.requestId) !== run) return;
    finish(code === 0
      ? { type: "chat_done", stopped: run.stopped }
      : { type: "chat_error", error: stderr.trim().split("\n").pop() || `agy çıkış kodu ${code}` });
  });
}

export default {
  id: "agy",
  label: "Antigravity",
  supportsModels: true,
  async info() {
    const models = await fetchModels();
    const first = models[0];
    return {
      models: models.map((model) => ({
        id: model.id,
        providerID: "agy",
        label: model.label,
        variants: EFFORTS,
        vision: undefined
      })),
      defaultModel: first
        ? { id: first.id, providerID: "agy", label: first.label, variants: EFFORTS }
        : null
    };
  },
  async send(msg, notify) {
    if (!msg.requestId) throw new Error("Sohbet kimliği eksik.");
    if (active.has(msg.requestId)) throw new Error("Bu istek zaten çalışıyor.");
    runTurn(msg, notify);
  },
  async cancel(msg) {
    const run = active.get(msg.requestId);
    if (!run) return;
    run.stopped = true;
    run.child.kill();
  },
  async setModel(msg) {
    const models = await fetchModels();
    const found = models.find((model) => model.id === msg.model?.id);
    if (!found) throw new Error("Seçilen agy modeli kullanılamıyor.");
    return { id: found.id, providerID: "agy", label: found.label, variants: EFFORTS, variant: msg.model?.variant };
  }
};