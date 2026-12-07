import { chatInfo, sendChat } from "./opencode-chat.js";

const requestId = crypto.randomUUID();
const seen = [];
let sessionID = null;
const notify = (message) => {
  seen.push(message);
  if (message.type === "chat_session") sessionID = message.sessionID;
  if (message.type === "chat_tool") {
    console.log(message.tool.state.padEnd(12), message.tool.name, (message.tool.input || message.tool.result || message.tool.error || "").slice(0, 100).replace(/\n/g, " "));
  } else if (message.type === "chat_delta") {
    console.log("DELTA", JSON.stringify(message.delta).slice(0, 160));
  } else if (message.type === "chat_done" || message.type === "chat_error") {
    console.log("FINISH", message.type, message.error || "");
  }
};

const info = await chatInfo();
console.log("MODEL", info.defaultModel?.label);
await sendChat({
  text: "browser_tabs aracını context modunda çalıştır. Sonucu en fazla tek cümleyle yaz. Başka araç çağırma.",
  requestId,
  title: "panel dogrulama"
}, notify);

setTimeout(() => {
  const done = seen.find((m) => m.type === "chat_done" || m.type === "chat_error");
  console.log("SUMMARY", toolsCount(), done ? done.type : "timeout", sessionID);
  process.exit(0);
}, 150000);

function toolsCount() {
  const calls = new Set(seen.filter((m) => m.type === "chat_tool").map((m) => m.tool.id));
  return calls.size + " tool";
}
