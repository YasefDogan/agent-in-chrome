// Fixture tests for Gemini Mod 2 (ReAct) pure helpers (no chrome).
import {
  MAX_REACT_STEPS, REACT_TOOLS, buildReactPrompt, buildResultMessage,
  parseToolCall, truncate
} from "../extension/webchat-core.js";

let fail = 0; const ok = (c, m) => { console.log((c ? "  PASS " : "  FAIL ") + m); if (!c) fail++; };

// --- parseToolCall: valid -----------------------------------------------------
{
  const call = parseToolCall('{"tool":"tikla","args":{"id":"ref_3"}}');
  ok(call && call.tool === "tikla" && call.args.id === "ref_3", "plain single-line JSON parses");
}
{
  const call = parseToolCall('Sure, here it is:\n{"tool":"dom_al","args":{}}\nDone.');
  ok(call && call.tool === "dom_al" && typeof call.args === "object", "JSON found inside surrounding text");
}
{
  const call = parseToolCall('{"tool":"yaz","args":{"id":"7","text":"a{b}c"}}');
  ok(call && call.tool === "yaz" && call.args.id === "7" && call.args.text === "a{b}c", "braces inside string values survive");
}
{
  const call = parseToolCall('{"tool":"yaz","args":{"id":"ref_5","text":"he said \\"hi\\" {x}"}}');
  ok(call && call.tool === "yaz" && call.args.text === 'he said "hi" {x}', "escaped quotes inside string survive");
}
{
  const call = parseToolCall('{"tool":"bitti","args":{}}');
  ok(call && call.tool === "bitti", "bitti parses");
}
{
  const call = parseToolCall('{"tool":"tikla","args":{"id":3}}');
  ok(call && call.args.id === "3", "numeric id is coerced to string");
}
{
  const call = parseToolCall('{"tool":"tikla"}');
  ok(call && call.tool === "tikla" && call.args && typeof call.args === "object", "missing args becomes {}");
}
{
  const call = parseToolCall('{"tool":"tikla","args":null}');
  ok(call && call.args && typeof call.args === "object", "null args becomes {}");
}

{
  const call = parseToolCall('Sure:\n{ "tool" : "tikla" , "args" : { "id" : "ref_3" } }');
  ok(call && call.tool === "tikla" && call.args.id === "ref_3", "spaced JSON ({ \"tool\" : ... }) parses");
}
{
  const call = parseToolCall('```json\n{"tool":"dom_al","args":{}}\n```');
  ok(call && call.tool === "dom_al", "JSON inside a code fence parses");
}

// --- parseToolCall: invalid ---------------------------------------------------
ok(parseToolCall("no json here") === null, "text without {\"tool\" is null");
ok(parseToolCall('{"tool":"sil","args":{}}') === null, "unknown tool is null");
ok(parseToolCall('{"tool":123,"args":{}}') === null, "non-string tool is null");
ok(parseToolCall('{"tool":"tikla","args":') === null, "truncated JSON is null");
ok(parseToolCall('{"tool":"tikla","args":{"id":}}') === null, "malformed JSON is null");
ok(parseToolCall(null) === null && parseToolCall(undefined) === null, "non-string input is null");
ok(parseToolCall('{"tool":"tikla","args":{"id":"a\\"b"}}') && true, "valid escape inside string is not broken by null");

// --- buildReactPrompt -----------------------------------------------------------
{
  const p = buildReactPrompt("Tıkla butona", { title: "Test", url: "https://x.dev" });
  ok(p.includes("HEDEF: Tıkla butona"), "prompt contains the goal");
  ok(p.includes('{"tool":"dom_al"') && p.includes('{"tool":"bitti"'), "prompt lists the tools");
  ok(p.includes("Sayfa: Test") && p.includes("https://x.dev"), "page context included when present");
}
{
  const p = buildReactPrompt("Sadece hedef", null);
  ok(!p.includes("Sayfa:") && p.includes("HEDEF: Sadece hedef"), "no page context renders without it");
}

// --- buildResultMessage ----------------------------------------------------------
ok(buildResultMessage("Tıklandı: ref_3") === "SONUÇ: Tıklandı: ref_3", "result message is SONUÇ-prefixed");

// --- truncate ----------------------------------------------------------------------
ok(truncate("kisa", 10) === "kisa", "short text is untouched");
ok(truncate("", 10) === "", "empty text is untouched");
{
  const out = truncate(" ".repeat(50), 10);
  ok(typeof out === "string" && out.length <= 11 && out.endsWith("…"), "degenerate input still truncates safely");
}
{
  const long = "kelime ".repeat(200);
  const out = truncate(long, 100);
  ok(out.length <= 101 && out.endsWith("…"), "long text is truncated with ellipsis");
}

// --- constants ---------------------------------------------------------------------
ok(MAX_REACT_STEPS > 0 && Number.isInteger(MAX_REACT_STEPS), "MAX_REACT_STEPS is a positive integer");
ok(MAX_REACT_STEPS >= 15, "MAX_REACT_STEPS allows long tasks (>=15)");
ok(REACT_TOOLS.includes("dom_al") && REACT_TOOLS.includes("tikla") && REACT_TOOLS.includes("yaz") && REACT_TOOLS.includes("bitti"), "core ReAct tools defined");
ok(REACT_TOOLS.includes("ss"), "screenshot tool defined");
ok(REACT_TOOLS.includes("kaydir") && REACT_TOOLS.includes("tus"), "scroll and key tools defined");
ok(REACT_TOOLS.includes("mcp"), "mcp gateway tool defined");
{
  const prompt = buildReactPrompt("test görev");
  ok(prompt.includes("kaydir") && prompt.includes('"tus"'), "prompt mentions kaydir and tus");
  ok(/koordinat|ss ile koordinat/.test(prompt), "prompt explains ss→coordinate click fallback");
  ok(/sohbete EK OLARAK eklenir|görseli sen de görürsün/.test(prompt), "prompt tells the model it can SEE the ss image attached to the conversation");
  ok(/BULAMIYORSA|takılma|Takılma/i.test(prompt), "prompt has the unstick rule");
  ok(prompt.includes("MCP kataloğu") && prompt.includes("navigate") && prompt.includes("javascript_tool"), "prompt has the MCP catalog");
}

process.exit(fail ? 1 : 0);