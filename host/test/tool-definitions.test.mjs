import assert from "node:assert/strict";
import { TOOLS, resolveToolCall, toolsAsJsonSchemaList } from "../tool-definitions.js";
import { toolErrorResult } from "../tool-runtime.js";

assert.deepEqual(
  TOOLS.map((tool) => tool.name),
  ["browser_tabs", "browser_page", "browser_interact", "auto_advance", "browser_manage"]
);
assert.equal(toolsAsJsonSchemaList().length, 5);
assert.deepEqual(toolErrorResult(new Error("invalid operation")), {
  content: [{ type: "text", text: "Error: invalid operation" }],
  isError: true
});
assert.equal(toolErrorResult("offline").isError, true);

assert.deepEqual(
  resolveToolCall("browser_tabs", { operation: "navigate", tabId: 7, url: "https://example.com" }),
  { name: "navigate", args: { tabId: 7, url: "https://example.com" } }
);
assert.deepEqual(
  resolveToolCall("browser_page", { operation: "read", tabId: 7 }),
  { name: "read_page", args: { tabId: 7 } }
);
assert.deepEqual(
  resolveToolCall("browser_interact", { operation: "computer", action: "left_click", index: 2, tabId: 7 }),
  { name: "computer", args: { action: "left_click", ref: "2", tabId: 7 } }
);
assert.deepEqual(
  resolveToolCall("browser_manage", { operation: "javascript", text: "document.title", tabId: 7 }),
  { name: "javascript_tool", args: { action: "javascript_exec", text: "document.title", tabId: 7 } }
);
assert.deepEqual(
  resolveToolCall("auto_advance", { action: "start", tabId: 7, maxDurationSeconds: 30 }),
  { name: "auto_advance", args: { action: "start", tabId: 7, maxDurationSeconds: 30 } }
);
assert.deepEqual(
  resolveToolCall("computer", { action: "screenshot", tabId: 7 }),
  { name: "computer", args: { action: "screenshot", tabId: 7 } }
);

// wait_for / is stay inside the five-tool surface, and an index is a ref there too.
assert.deepEqual(
  resolveToolCall("browser_page", { operation: "wait_for", tabId: 7, query: "#done", timeout: 3000 }),
  { name: "wait_for", args: { tabId: 7, query: "#done", timeout: 3000 } }
);
assert.deepEqual(
  resolveToolCall("browser_page", { operation: "is", tabId: 7, index: 12 }),
  { name: "is_state", args: { tabId: 7, ref: "12" } }
);

const browserPage = toolsAsJsonSchemaList().find((tool) => tool.name === "browser_page");
assert.deepEqual(
  browserPage.inputSchema.properties.operation.enum,
  ["read", "find", "text", "wait_for", "is"]
);

console.log("MCP tool definitions passed.");
