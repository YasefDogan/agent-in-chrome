// Fixture tests for the codex backend adapter: JSONL stream parsing, argv
// building and auth-error detection, driven without spawning.
import backend, { handleLine, buildArgs, authHint, EFFORTS, MODELS } from "../host/backends/codex.js";
let fail=0; const ok=(c,m)=>{console.log((c?"  PASS ":"  FAIL ")+m); if(!c)fail++;};

const MSG = { requestId: "r1", sessionID: null };
function mkRun(sessionID = null) { return { sessionID, wrote: false, stopped: false }; }
function collector() { const events = []; return { events, notify: (e) => events.push(e) }; }

// thread.started -> session id captured, chat_session notified
{
  const run = mkRun(); const c = collector();
  handleLine(JSON.stringify({ type: "thread.started", thread_id: "th-42" }), run, c.notify, MSG);
  ok(run.sessionID === "th-42", "thread.started sets sessionID");
  ok(c.events[0]?.type === "chat_session" && c.events[0].sessionID === "th-42", "thread.started notifies chat_session");
}

// item.completed agent_message -> streamed delta
{
  const run = mkRun("th-42"); const c = collector();
  handleLine(JSON.stringify({ type: "item.completed", item: { id: "i1", type: "agent_message", text: "pong" } }), run, c.notify, MSG);
  ok(c.events[0]?.type === "chat_delta" && c.events[0].delta === "pong", "agent_message emits chat_delta");
  ok(run.wrote === true, "delta marks run.wrote");
}

// item.completed tool-ish types -> chat_tool; reasoning/error items are silent
{
  const run = mkRun("th-42"); const c = collector();
  handleLine(JSON.stringify({ type: "item.completed", item: { id: "i2", type: "command_execution", command: "ls", exit_code: 0 } }), run, c.notify, MSG);
  ok(c.events[0]?.type === "chat_tool", "command_execution emits chat_tool");
  const c2 = collector();
  handleLine(JSON.stringify({ type: "item.completed", item: { id: "i3", type: "reasoning", text: "..." } }), mkRun("th"), c2.notify, MSG);
  handleLine(JSON.stringify({ type: "item.completed", item: { id: "i4", type: "error", message: "warn" } }), mkRun("th"), c2.notify, MSG);
  ok(c2.events.length === 0, "reasoning and error items emit nothing");
}

// transient "Reconnecting..." error lines are ignored
{
  const run = mkRun("th"); const c = collector();
  const out = handleLine(JSON.stringify({ type: "error", message: "Reconnecting... 1/5" }), run, c.notify, MSG);
  ok(out === undefined, "reconnect error returns nothing");
  ok(c.events.length === 0, "reconnect error notifies nothing");
}

// fatal error event -> error result, with auth hint when it is auth-related
{
  const c = collector();
  const out = handleLine(JSON.stringify({ type: "error", message: "stream closed" }), mkRun("th"), c.notify, MSG);
  ok(out?.error === "stream closed", "fatal error surfaces message");
  const out2 = handleLine(JSON.stringify({ type: "error", message: "401 Unauthorized" }), mkRun("th"), collector().notify, MSG);
  ok(out2?.error === "Codex oturumu süresi doldu, tekrar giriş yapın.", "401 error maps to auth hint");
}

// turn.failed -> error result
{
  const c = collector();
  const out = handleLine(JSON.stringify({ type: "turn.failed", error: { message: "quota exceeded" } }), mkRun("th"), c.notify, MSG);
  ok(out?.error === "quota exceeded", "turn.failed surfaces error message");
  const out2 = handleLine(JSON.stringify({ type: "turn.failed" }), mkRun("th"), collector().notify, MSG);
  ok(typeof out2?.error === "string" && out2.error.length > 0, "turn.failed without detail still errors");
}

// turn.completed -> done
{
  const run = mkRun("th"); const c = collector();
  const out = handleLine(JSON.stringify({ type: "turn.completed", usage: {} }), run, c.notify, MSG);
  ok(out?.done === true, "turn.completed returns done");
}

// malformed / unrelated lines are ignored safely
{
  const run = mkRun("th"); const c = collector();
  ok(handleLine("not json", run, c.notify, MSG) === undefined, "malformed JSON ignored");
  ok(handleLine(JSON.stringify({ type: "token_count" }), run, c.notify, MSG) === undefined, "unknown event ignored");
  ok(c.events.length === 0, "ignored lines notify nothing");
}

// argv building: fresh turn, resume, model, effort
{
  const fresh = buildArgs({});
  ok(fresh.includes("exec") && fresh.includes("--json"), "fresh turn uses exec --json");
  ok(fresh.includes("-s") && fresh.includes("read-only") && fresh.includes("--skip-git-repo-check"), "read-only + no-git flags passed");
  ok(!fresh.includes("resume"), "fresh turn does not resume");
  const resumed = buildArgs({ sessionID: "th-9" });
  ok(resumed.includes("resume") && resumed[resumed.indexOf("resume") + 1] === "th-9", "resume passes thread id");
  const withModel = buildArgs({ model: { id: "gpt-5.3-codex", variant: "high" } });
  ok(withModel.includes("-m") && withModel[withModel.indexOf("-m") + 1] === "gpt-5.3-codex", "model flag passed");
  ok(withModel.some((a) => a.startsWith("model_reasoning_effort=high")), "effort passed via -c");
}

// auth hint covers the CLI's own wording
{
  ok(authHint("error: 401 Unauthorized") !== null, "authHint matches 401");
  ok(authHint("Failed to refresh token, log out and sign in again") !== null, "authHint matches refresh failure");
  ok(authHint("network error") === null, "authHint ignores unrelated errors");
}

// static catalog sanity + adapter surface
{
  ok(MODELS.length > 0 && MODELS.every((m) => m.id && m.label), "static model catalog is non-empty and shaped");
  ok(EFFORTS.length > 0 && EFFORTS.every((e) => typeof e === "string"), "effort ladder is non-empty");
  ok(backend.id === "codex" && backend.label === "Codex" && backend.supportsModels === true, "adapter exports id/label/supportsModels");
  backend.info().then((info) => {
    ok(info.models.length === MODELS.length && info.defaultModel?.id === MODELS[0].id, "info() mirrors static catalog");
    console.log(fail ? `\n${fail} FAIL` : "\nAll codex backend tests passed.");
    process.exit(fail ? 1 : 0);
  });
}