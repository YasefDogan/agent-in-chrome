import { extractFunction } from "./_extract.mjs";

let failures = 0;
const check = (condition, message) => {
  console.log((condition ? "  PASS " : "  FAIL ") + message);
  if (!condition) failures++;
};

const screenshotScaleByTab = new Map([[7, { x: 2, y: 1.5 }]]);
const route = new Function(
  "screenshotScaleByTab",
  `${extractFunction("routeGroupedTool")}; return routeGroupedTool;`
)(screenshotScaleByTab);

console.log("== Grouped MCP tool routing ==");
const compact = route("page", { action: "read", tabId: 7 });
check(compact.tool === "read_page" && compact.args.mode === "compact", "page reads default to compact mode");
const full = route("page", { action: "read", mode: "full", args: { tabId: 7, depth: 4 } });
check(full.tool === "read_page" && full.args.mode === "full" && full.args.depth === 4, "full tree remains available as a fallback");
const indexed = route("browser", { action: "click", tabId: 7, ref: "2" });
check(indexed.tool === "computer" && indexed.args.action === "left_click" && indexed.args.ref === "2", "indexed refs route through the existing click handler");
const visual = route("browser", { action: "click_xy", tabId: 7, x: 12, y: 20 });
check(visual.args.coordinate?.[0] === 24 && visual.args.coordinate?.[1] === 30, "visual image coordinates scale back to CSS coordinates");
const som = route("browser", { action: "screenshot", tabId: 7, som: true });
check(som.args.action === "screenshot" && som.args.som === true, "screenshot SoM option is forwarded");
const tabs = route("tabs", { action: "create" });
check(tabs.tool === "tabs_create_mcp", "tab management remains grouped");

if (failures) process.exitCode = 1;
