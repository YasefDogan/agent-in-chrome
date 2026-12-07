// Fixture tests for the agy (Antigravity CLI) backend adapter: JSONL stream
// parsing, model catalog parsing and argv building, driven without spawning.
import { handleLine, parseModels, buildArgs, EFFORTS } from "../host/backends/agy.js";
let fail=0; const ok=(c,m)=>{console.log((c?"  PASS ":"  FAIL ")+m); if(!c)fail++;};

const MSG = { requestId: "r1", sessionID: null };
function mkRun(sessionID = null) { return { sessionID, wrote: false, stopped: false }; }
function collector() { const events = []; return { events, notify: (e) => events.push(e) }; }

// init event -> session id captured, chat_session notified
{
  const run = mkRun(); const c = collector();
  handleLine(JSON.stringify({ event: "init", conversation_id: "abc-123", init: { cwd: "x" } }), run, c.notify, MSG);
  ok(run.sessionID === "abc-123", "init sets sessionID from conversation_id");
  ok(c.events[0]?.type === "chat_session" && c.events[0].sessionID === "abc-123", "init notifies chat_session");
}

// agent_response ACTIVE step -> delta streamed
{
  const run = mkRun("abc"); const c = collector();
  handleLine(JSON.stringify({ event: "step_update", step_update: { conversation_id: "abc", step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: "pong" } }), run, c.notify, MSG);
  ok(c.events[0]?.type === "chat_delta" && c.events[0].delta === "pong", "agent_response ACTIVE emits chat_delta");
  ok(run.wrote === true, "delta marks run.wrote");
}

// non-agent ACTIVE step -> tool notification; user_input stays silent
{
  const run = mkRun("abc"); const c = collector();
  handleLine(JSON.stringify({ event: "step_update", step_update: { step_type: "command_execution", state: "ACTIVE" } }), run, c.notify, MSG);
  ok(c.events[0]?.type === "chat_tool", "non-agent ACTIVE step emits chat_tool");
  const c2 = collector();
  handleLine(JSON.stringify({ event: "step_update", step_update: { step_type: "user_input", state: "ACTIVE" } }), mkRun("abc"), c2.notify, MSG);
  ok(c2.events.length === 0, "user_input step emits nothing");
}

// result SUCCESS -> done, with fallback delta when nothing was streamed
{
  const run = mkRun("abc"); const c = collector();
  const outcome = handleLine(JSON.stringify({ event: "result", result: { conversation_id: "abc", status: "SUCCESS", response: "pong\n" } }), run, c.notify, MSG);
  ok(outcome?.done === true, "result SUCCESS returns done");
  ok(c.events.some((e) => e.type === "chat_delta" && e.delta === "pong\n"), "fallback delta when nothing written");
}

// result SUCCESS after streamed text -> no duplicate fallback delta
{
  const run = mkRun("abc"); run.wrote = true; const c = collector();
  const outcome = handleLine(JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "pong\n" } }), run, c.notify, MSG);
  ok(outcome?.done === true && !c.events.some((e) => e.type === "chat_delta"), "no fallback delta after streamed text");
}

// result with failure status -> error surfaced
{
  const run = mkRun("abc"); const c = collector();
  const outcome = handleLine(JSON.stringify({ event: "result", result: { status: "ERROR", error: "boom" } }), run, c.notify, MSG);
  ok(outcome?.error === "boom", "result ERROR surfaces error message");
  const outcome2 = handleLine(JSON.stringify({ event: "result", result: { status: "FAILED" } }), mkRun("abc"), collector().notify, MSG);
  ok(typeof outcome2?.error === "string" && outcome2.error.length > 0, "failure status without detail still errors");
}

// malformed / unrelated lines are ignored safely
{
  const run = mkRun("abc"); const c = collector();
  ok(handleLine("not json", run, c.notify, MSG) === undefined, "malformed JSON ignored");
  ok(handleLine(JSON.stringify({ event: "heartbeat" }), run, c.notify, MSG) === undefined, "unknown event ignored");
  ok(c.events.length === 0, "ignored lines notify nothing");
}

// model catalog TSV parsing
{
  const models = parseModels("gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)\ngemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)\n\nFetching available models...\n");
  ok(models.length === 2, "parseModels keeps only TSV rows");
  ok(models[0].id === "gemini-4-hydrogen-high" && models[0].label === "Gemini 4 Hydrogen (High)", "parseModels splits id/label");
  ok(parseModels("").length === 0, "empty catalog parses to empty list");
}

// argv building: model, effort, resume, print mode
{
  const args = buildArgs({ model: { id: "m1", variant: "high" }, sessionID: "s1" }, "hello");
  ok(args.includes("--output-format") && args.includes("stream-json"), "stream-json output requested");
  ok(args.includes("-p=hello"), "prompt attached via -p=");
  ok(args.includes("--model") && args[args.indexOf("--model") + 1] === "m1", "model flag passed");
  ok(args.includes("--effort") && args[args.indexOf("--effort") + 1] === "high", "effort flag passed");
  ok(args.includes("--conversation") && args[args.indexOf("--conversation") + 1] === "s1", "conversation resume passed");
  const plain = buildArgs({}, "hi");
  ok(!plain.includes("--model") && !plain.includes("--effort") && !plain.includes("--conversation"), "no optional flags when unset");
  ok(EFFORTS.join(",") === "low,medium,high,xhigh,max", "effort ladder matches agy --effort values");
}

console.log(fail ? `\n${fail} FAIL` : "\nAll agy backend tests passed.");
process.exit(fail ? 1 : 0);