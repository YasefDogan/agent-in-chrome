import { spawn } from "node:child_process";
import { buildPageContext } from "./context.js";

const active = new Map();

// codex has no `models` subcommand, so the panel gets this static fallback
// catalog. Reasoning-effort values accepted by -c model_reasoning_effort.
export const EFFORTS = ["low", "medium", "high", "xhigh"];
export const MODELS = [
  { id: "gpt-5.3-codex", label: "GPT-5.3 Codex" },
  { id: "gpt-5.2-codex", label: "GPT-5.2 Codex" },
  { id: "gpt-5.1-codex", label: "GPT-5.1 Codex" },
  { id: "gpt-5.1-codex-mini", label: "GPT-5.1 Codex Mini" },
  { id: "gpt-5.1", label: "GPT-5.1" }
];

// Any auth-ish failure must reach the panel with one clear, actionable line.
export function authHint(text) {
  if (/401|unauthorized|invalid[_ ]?token|token.*expired|expired.*token|log ?out and sign in/i.test(String(text || ""))) {
    return "Codex oturumu süresi doldu, tekrar giriş yapın.";
  }
  return null;
}

export function buildArgs(msg) {
  const args = [];
  if (msg.sessionID) {
    args.push("exec", "resume", String(msg.sessionID));
  } else {
    args.push("exec");
  }
  args.push("--json", "-s", "read-only", "--skip-git-repo-check");
  if (msg.model?.variant) args.push("-c", `model_reasoning_effort=${msg.model.variant}`);
  if (msg.model?.id) args.push("-m", msg.model.id);
  return args;
}

// Pure line handler for fixture tests. Returns { done:true } / { error } for
// terminal events; transient "Reconnecting..." errors are ignored.
export function handleLine(line, run, notify, msg) {
  let event;
  try { event = JSON.parse(line); } catch { return; }
  if (!event || typeof event !== "object") return;

  if (event.type === "thread.started" && event.thread_id) {
    run.sessionID = String(event.thread_id);
    notify({ type: "chat_session", requestId: msg.requestId, sessionID: run.sessionID });
  } else if (event.type === "item.completed" && event.item) {
    const item = event.item;
    if (item.type === "agent_message" && item.text) {
      run.wrote = true;
      notify({ type: "chat_delta", requestId: msg.requestId, sessionID: run.sessionID, delta: String(item.text) });
    } else if (item.type === "command_execution" || item.type === "web_search" || item.type === "mcp_tool_call") {
      notify({ type: "chat_tool", requestId: msg.requestId, sessionID: run.sessionID, tool: item.type });
    }
  } else if (event.type === "turn.failed") {
    const message = event.error?.message || event.error?.error || "Codex turu başarısız oldu.";
    return { error: authHint(message) || String(message) };
  } else if (event.type === "error") {
    const message = String(event.message || "");
    // "Reconnecting... X/Y" lines are self-healing noise, not failures.
    if (/reconnect/i.test(message)) return;
    return { error: authHint(message) || message };
  } else if (event.type === "turn.completed") {
    return { done: true };
  }
}

function runTurn(msg, notify) {
  const text = `${String(msg.text || "").slice(0, 6000)}${buildPageContext(msg.page)}`;
  const child = spawn("cmd.exe", ["/d", "/s", "/c", "codex", ...buildArgs(msg)], {
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"]
  });
  const run = { child, stopped: false, sessionID: msg.sessionID || null, wrote: false };
  active.set(msg.requestId, run);

  child.stdin.on("error", () => {}); // CLI may exit before stdin is flushed
  child.stdin.end(text);

  let buffer = "";
  let stderr = "";
  let outcome = null;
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
      const result = handleLine(line, run, notify, msg);
      if (result) outcome = result;
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  child.on("error", (error) => finish({ type: "chat_error", error: error.message }));
  child.on("close", (code) => {
    if (active.get(msg.requestId) !== run) return;
    const auth = authHint(stderr);
    if (auth) return finish({ type: "chat_error", error: auth });
    if (outcome?.error) return finish({ type: "chat_error", error: outcome.error });
    if (code === 0) return finish({ type: "chat_done", stopped: run.stopped });
    finish({ type: "chat_error", error: stderr.trim().split("\n").pop() || `codex çıkış kodu ${code}` });
  });
}

export default {
  id: "codex",
  label: "Codex",
  supportsModels: true,
  async info() {
    const models = MODELS.map((model) => ({
      id: model.id,
      providerID: "codex",
      label: model.label,
      variants: EFFORTS,
      vision: undefined
    }));
    const first = models[0];
    return { models, defaultModel: first };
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
    const found = MODELS.find((model) => model.id === msg.model?.id);
    if (!found) throw new Error("Seçilen codex modeli kullanılamıyor.");
    return { id: found.id, providerID: "codex", label: found.label, variants: EFFORTS, variant: msg.model?.variant };
  }
};