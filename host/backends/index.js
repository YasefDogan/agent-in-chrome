const loaders = {
  opencode: () => import("./opencode.js"),
  claude: () => import("./claude.js"),
  agy: () => import("./agy.js"),
  codex: () => import("./codex.js")
};

const cache = new Map();

export function listBackends() {
  return Object.keys(loaders);
}

export async function getBackend(id) {
  const key = loaders[id] ? id : "opencode";
  if (!cache.has(key)) cache.set(key, loaders[key]().then((module) => module.default));
  return cache.get(key);
}
