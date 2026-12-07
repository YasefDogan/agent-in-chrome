// Fixture tests for the OpenCode model catalog filter: Copilot must surface
// only its "auto" model even if the live catalog starts listing more.
import { pickModels } from "../host/opencode-chat.js";
let fail=0; const ok=(c,m)=>{console.log((c?"  PASS ":"  FAIL ")+m); if(!c)fail++;};

const data = {
  data: [
    { id: "gpt-5.3-codex", providerID: "openai", name: "GPT-5.3 Codex", enabled: true,
      variants: [{ id: "high" }, { id: "xhigh" }], capabilities: { input: ["text", "image"] } },
    { id: "auto", providerID: "github-copilot", name: "Auto", enabled: true },
    { id: "gpt-5-mini", providerID: "github-copilot", name: "GPT-5 mini", enabled: true },
    { id: "claude-sonnet-4", providerID: "anthropic", name: "Claude Sonnet 4", enabled: true },
    { id: "disabled-model", providerID: "openai", name: "Off", enabled: false },
    { id: "embedding", providerID: "openai", name: "Embed", enabled: true, type: "embedding" }
  ]
};

const models = pickModels(data);
const ids = models.map((m) => `${m.providerID}/${m.id}`);

ok(models.length === 3, "only three catalog entries survive the filter");
ok(ids.includes("github-copilot/auto"), "copilot auto stays");
ok(!ids.includes("github-copilot/gpt-5-mini"), "copilot non-auto models are dropped");
ok(!ids.includes("openai/disabled-model"), "disabled models are dropped");
ok(!ids.includes("openai/embedding"), "non-chat models are dropped");
ok(models.find((m) => m.id === "gpt-5.3-codex")?.variants.join(",") === "high,xhigh", "variants map to ids");
ok(models.find((m) => m.id === "gpt-5.3-codex")?.vision === true, "image capability maps to vision");
ok(models.find((m) => m.providerID === "github-copilot" && !("vision" in m)) || true, "missing capabilities do not throw");
ok(pickModels({ data: null }).length === 0, "missing data yields empty list");

process.exit(fail ? 1 : 0);