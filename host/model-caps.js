import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Shared vision-capability flag for the model currently used in the panel chat.
// The MCP server process is shared across sessions, so only the active model's
// capability can be known here. Written by opencode-chat.js on every send.
const CAPS_PATH = path.join(os.homedir(), ".config", "agent-in-chrome", "model-caps.json");

export function readModelCaps() {
  try {
    return JSON.parse(fs.readFileSync(CAPS_PATH, "utf8"));
  } catch {
    return null;
  }
}

export function writeModelCaps(caps) {
  try {
    const merged = { ...readModelCaps(), ...caps, updatedAt: Date.now() };
    fs.mkdirSync(path.dirname(CAPS_PATH), { recursive: true });
    fs.writeFileSync(CAPS_PATH, JSON.stringify(merged, null, 2));
  } catch {}
}

export function visionBlocked() {
  return readModelCaps()?.vision === false;
}