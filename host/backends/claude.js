import { spawn } from "node:child_process";
import { buildPageContext } from "./context.js";

const active = new Map();

function claudeArgs(msg) {
  const args = ["-p", `${String(msg.text || "").slice(0, 6000)}${buildPageContext(msg.page)}`, "--output-format", "stream-json", "--verbose"];
  if (msg.sessionID) args.push("--resume", msg.sessionID);
  return args;
}

function runTurn(msg, notify) {
  const child = spawn("cmd.exe", ["/d", "/s", "/c", "claude", ...claudeArgs(msg)], {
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
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      if (event.session_id) run.sessionID = event.session_id;
      if (event.type === "system" && event.subtype === "init") {
        notify({ type: "chat_session", requestId: msg.requestId, sessionID: run.sessionID });
      } else if (event.type === "assistant") {
        for (const block of event.message?.content || []) {
          if (block.type === "text" && block.text) {
            run.wrote = true;
            notify({ type: "chat_delta", requestId: msg.requestId, sessionID: run.sessionID, delta: block.text });
          } else if (block.type === "tool_use") {
            notify({ type: "chat_tool", requestId: msg.requestId, sessionID: run.sessionID, tool: block.name });
          }
        }
      } else if (event.type === "result") {
        if (event.is_error) finish({ type: "chat_error", error: String(event.result || "Claude Code hata verdi.") });
        else {
          if (!run.wrote && event.result) {
            notify({ type: "chat_delta", requestId: msg.requestId, sessionID: run.sessionID, delta: String(event.result) });
          }
          finish({ type: "chat_done", stopped: run.stopped });
        }
      }
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  child.on("error", (error) => finish({ type: "chat_error", error: error.message }));
  child.on("close", (code) => {
    if (active.get(msg.requestId) !== run) return;
    finish(code === 0
      ? { type: "chat_done", stopped: run.stopped }
      : { type: "chat_error", error: stderr.trim().split("\n").pop() || `Claude Code çıkış kodu ${code}` });
  });
}

export default {
  id: "claude",
  label: "Claude Code",
  supportsModels: false,
  async info() {
    return { models: [], defaultModel: null };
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
  async setModel() {
    throw new Error("Claude Code model seçimini desteklemiyor.");
  }
};
