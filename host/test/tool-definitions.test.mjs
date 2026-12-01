import assert from "node:assert/strict";
import { TOOLS, resolveToolCall, toolsAsJsonSchemaList } from "../tool-definitions.js";

assert.deepEqual(
  TOOLS.map((tool) => tool.name),
  ["browser_tabs", "browser_page", "browser_interact", "auto_advance", "browser_manage"]
);
assert.equal(toolsAsJsonSchemaList().length, 5);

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

console.log("MCP tool definitions passed.");
