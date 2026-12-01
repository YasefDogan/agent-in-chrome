import path from "node:path";
import { extractFunction, ROOT } from "./_extract.mjs";

let failures = 0;
const check = (condition, message) => {
  console.log((condition ? "  PASS " : "  FAIL ") + message);
  if (!condition) failures++;
};

function harness({ hasVideo = false, hasDialog = false, hasQuestion = false, hasControl = true } = {}) {
  let clicks = 0;
  let controlAvailable = hasControl;
  const video = {
    ended: false,
    currentSrc: "video-1.mp4",
    src: "video-1.mp4",
    matches: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 320, bottom: 180, width: 320, height: 180 })
  };
  const control = {
    tagName: "BUTTON",
    innerText: "Next video",
    textContent: "Next video",
    matches: () => false,
    getAttribute: () => "",
    getBoundingClientRect: () => ({ left: 10, top: 10, right: 110, bottom: 40, width: 100, height: 30 }),
    click: () => { clicks++; }
  };
  const dialog = {
    matches: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 300, bottom: 150, width: 300, height: 150 })
  };
  const heading = {
    innerText: "What should I choose?",
    textContent: "What should I choose?",
    matches: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 300, bottom: 40, width: 300, height: 40 })
  };
  const handlers = new Map();
  const document = {
    title: "Video",
    documentElement: {},
    querySelector: () => null,
    querySelectorAll(selector) {
      if (selector.includes('[role="dialog"]')) return hasDialog ? [dialog] : [];
      if (selector === "h1,h2,h3,[role=heading]") return hasQuestion ? [heading] : [];
      if (selector === "fieldset,[role=group],form") return [];
      if (selector === "video") return hasVideo ? [video] : [];
      if (selector.includes('button')) return controlAvailable ? [control] : [];
      return [];
    },
    addEventListener(type, handler) { handlers.set(type, handler); },
    removeEventListener(type) { handlers.delete(type); }
  };
  let mutationCallback;
  class Observer {
    constructor(callback) { mutationCallback = callback; }
    observe() {}
    disconnect() {}
  }
  const source = extractFunction("autoAdvance", path.join(ROOT, "extension", "content.js"));
  const autoAdvance = new Function(
    "document", "MutationObserver", "location", "innerWidth", "innerHeight", "isVisible", "isInteractive",
    `${source}; return autoAdvance;`
  )(document, Observer, { href: "https://example.test/video" }, 1024, 768, () => true, () => true);
  return {
    autoAdvance,
    clicks: () => clicks,
    setControlAvailable: (available) => { controlAvailable = available; },
    triggerMutation: () => mutationCallback(),
    endVideo: () => {
      video.ended = true;
      handlers.get("ended")?.({ target: video });
    }
  };
}

console.log("== Event-driven auto-advance ==");
const stopped = harness({ hasDialog: true });
const promptResult = await stopped.autoAdvance({ max_advances: 2, timeout_ms: 1000 });
check(promptResult.advances === 0 && /confirmation/.test(promptResult.reason), "visible confirmation dialogs stop before any click");
const questionFlow = harness({ hasQuestion: true });
const questionResult = await questionFlow.autoAdvance({ max_advances: 2, timeout_ms: 1000 });
check(questionResult.advances === 0 && /confirmation/.test(questionResult.reason), "visible question headings stop before any click");

const videoFlow = harness({ hasVideo: true });
const videoRun = videoFlow.autoAdvance({ max_advances: 1, timeout_ms: 1000 });
check(videoFlow.clicks() === 0, "does not skip a currently playing video");
videoFlow.endVideo();
const videoResult = await videoRun;
check(videoResult.advances === 1 && videoFlow.clicks() === 1, "video ended event advances once without another model call");

const mutationFlow = harness({ hasControl: false });
const mutationRun = mutationFlow.autoAdvance({ max_advances: 1, timeout_ms: 1000 });
mutationFlow.setControlAvailable(true);
mutationFlow.triggerMutation();
const mutationResult = await mutationRun;
check(mutationResult.advances === 1 && mutationFlow.clicks() === 1, "DOM mutation revealing a next control triggers an advance");

if (failures) process.exitCode = 1;
