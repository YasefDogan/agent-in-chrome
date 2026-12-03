#!/usr/bin/env node

// MCP Server for Agent in Chrome extension.
// Started by Agent via stdio MCP transport.
//
// All of the actual runtime logic (joining the browser bridge, framing,
// request routing) lives in host/tool-runtime.js so the codemode + hybrid
// servers can reuse it without spawning a child process. This file is the
// stdio MCP front-end: it registers the five grouped tools and pipes them to the
// shared runtime.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { init, callTool, shutdown, coerceArgs } from "./tool-runtime.js";
import { TOOLS, resolveToolCall } from "./tool-definitions.js";
import { watchParent } from "./parent-watch.js";

function exitClean(code = 0) {
  try {
    shutdown();
  } catch {}
  process.exit(code);
}

process.on("SIGTERM", () => exitClean());
process.on("SIGINT", () => exitClean());
process.on("SIGHUP", () => exitClean());
process.stdin.on("end", () => exitClean());
process.stdin.resume();

// stdin EOF is the fast path, but it only arrives if nobody else holds a copy
// of the write end. Watching the parent directly is the backstop that does not
// depend on the pipe — without it these processes accumulate indefinitely.
watchParent(() => exitClean());

await init();

const server = new McpServer(
  {
    name: "agent-in-chrome",
    version: "1.0.0"
  },
  {
    instructions: `agent-in-chrome drives the operator's real browser (their logins, cookies, sessions).

## Read cheaply (context budget)
- Read with text, not pixels: one \`javascript_tool\` expression returning a small JSON string, or \`read_page\` (compact, ~200 tokens). A 1024px screenshot costs roughly 1k+ vision tokens and needs a vision-capable model, so take one only when the pixels themselves matter (layout, canvas, visual state, "what do you see").
- Return only the fields you need (\`a.href\`, \`.innerText.slice(0,120)\`), never whole \`innerHTML\`/DOM dumps, and never a second screenshot just to confirm a click — confirm with a JS read.
- One JS read can answer several questions at once (\`JSON.stringify({y:scrollY, links:[...]})\`); prefer that over several small calls.

## Act cheaply
- Only tabs in the agent's own tab group are driven. If a call answers "outside the agent's tab group", call \`browser_tabs {operation:"create"}\` (or \`{operation:"navigate", url}\` with no tabId) to get one; never send the user to extension settings.
- Use \`find\` for a target that may have moved; its \`ref\` works anywhere a coordinate does, and it saves a screenshot round trip. Narrow it with \`role\` (button, link, textbox) and \`name\` so body text cannot win the match.
- After an action that changes the page, wait for a condition, not the clock: \`wait_for\` (selector/text/url, default 5000ms) returns as soon as it holds. A fixed \`wait\` either wastes a turn or fires too early.
- To answer "did it work?", call \`is\` with the ref: it returns visible/enabled/checked/pressed in one line, cheaper than re-reading the page.
- A click on a disabled, hidden or covered element returns an Error and does nothing. That is information, not a failure: dismiss the overlay or pick another ref instead of clicking the same thing again.
- Batch a deterministic sequence into one call where the client supports it; verify the end state with a single text read.
- When the task is finished and your next message is the answer (no more tools), call \`browser_manage {operation:"turn_end"}\` first. It clears the in-page "Agent is working" indicator; otherwise it lingers until the idle timer expires.
- Prefer the compact outputs on offer; escalate to a screenshot only after a text read missed something.`
  }
);

// Coerce stringified args (tabId, coordinate, etc.) before zod validation
// runs on tool-call requests. Some MCP clients serialize numbers/arrays
// as strings; the extension expects the real types.
{
  const origSetRequestHandler = server.server.setRequestHandler.bind(
    server.server
  );
  server.server.setRequestHandler = function (schema, handler) {
    return origSetRequestHandler(schema, async (request, extra) => {
      if (request?.params?.arguments) coerceArgs(request.params.arguments);
      return handler(request, extra);
    });
  };
}

for (const t of TOOLS) {
  server.tool(
    t.name,
    t.description,
    t.paramShape,
    async (args) => {
      try {
        const request = resolveToolCall(t.name, args);
        return callTool(request.name, request.args);
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }] };
      }
    }
  );
}

const transport = new StdioServerTransport();
await server.connect(transport);
