import { OpenCode } from "@opencode/client";
import { Service } from "@opencode/client/service";

const endpoint = await Service.ensure();
const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) });
const sessions = await client.session.list({});
const list = sessions.data || sessions;
const target = list.find((s) => s.title === "chat smoke test");
console.log("TARGET", target?.id, target?.time);
const ctx = await client.session.context({ sessionID: target.id });
for (const m of ctx) {
  if (m.type === "user") console.log("USER", String(m.text).slice(0, 120));
  else if (m.type === "assistant") {
    for (const part of m.content || []) {
      if (part.type === "text") console.log("TEXT", String(part.text).slice(0, 300));
      else if (part.type === "tool") console.log("TOOL", part.name, part.executed, JSON.stringify(part.state).slice(0, 400));
      else if (part.type === "reasoning") console.log("REASON", String(part.text).slice(0, 120));
      else console.log("PART", part.type);
    }
    console.log("META", JSON.stringify({ model: m.model, outcome: m.outcome, time: m.time }).slice(0, 300));
  }
}
process.exit(0);
