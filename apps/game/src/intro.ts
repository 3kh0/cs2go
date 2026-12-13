import { applyDisplayViewport, savedDisplayAspect } from "./display-settings";
import { watchAssetLoads, watchLoadingWork } from "./loading";
import { DefaultLoadingManager } from "three";
// frame, text, left %, top %, size in vw, drift in vw, streaked
const INTRO_CUTS: [number, string, number, number, number, number, boolean][] = [
  [0, "GO", 22, -22, 40, -6, false],
  [0, "GO", -12, 50, 40, -6, false],
  [1, "C", 28, -48, 120, -10, false],
  [2, "CS2", -4, -2, 30, -5, false],
  [2, "CS2", 10, 44, 30, -5, false],
  [3, "rows", -20, -6, 13, -14, true],
  [4, "rows", -32, -2, 13, -14, true],
  [5, "S", 18, -34, 110, -8, false],
  [6, "GO2", 36, 0, 26, -6, false],
  [6, "CS2GO", 28, 62, 28, -6, true],
];

export type LoadProgress = (completed: number, total: number, error?: boolean) => void;

export function startIntro(): LoadProgress {
  const aspect = savedDisplayAspect();
  const resize = () => applyDisplayViewport(aspect, innerWidth, innerHeight);
  resize();
  window.addEventListener("resize", resize);
  const root = document.createElement("section");
  root.id = "startup";
  root.setAttribute("aria-label", "CS2GO loading");
  root.setAttribute("role", "status");
  root.innerHTML = `<div class="startup-stamp">3kh0.net</div><div class="startup-loading"><span class="startup-label">Preparing assets</span><span class="startup-separator" aria-hidden="true"> - </span><span class="startup-percent" role="progressbar" aria-label="Loading progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">0%</span></div>`;
  const loading = root.querySelector<HTMLElement>(".startup-loading")!;
  const label = root.querySelector<HTMLElement>(".startup-label")!;
  const percent = root.querySelector<HTMLElement>(".startup-percent")!;
  document.body.append(root);
  const app = document.querySelector<HTMLElement>("#app")!;
  app.inert = true;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let closed = false;
  const showFile = (path: string) => {
    if (closed || playing || /^(?:blob|data):/.test(path)) return;
    const filename = path.split(/[?#]/)[0].split("/").at(-1);
    if (filename) label.textContent = filename;
  };
  const stopWatching = watchAssetLoads(showFile);
  let displayed = 0;
  function showPercent(value: number) {
    if (value <= displayed) return;
    displayed = value;
    percent.textContent = `${displayed}%`;
    percent.setAttribute("aria-valuenow", String(displayed));
  }
  const stopWork = watchLoadingWork((completed, total) => {
    if (!closed && !playing) showPercent(Math.min(99, Math.floor((completed / total) * 100)));
  });
  const previousProgress = DefaultLoadingManager.onProgress;
  const onProgress: typeof previousProgress = (url, completed, total) => {
    showFile(url);
    previousProgress?.(url, completed, total);
  };
  DefaultLoadingManager.onProgress = onProgress;
  let playing = false;
  let sequenceTimer: ReturnType<typeof setTimeout> | undefined;

  function onKey(event: KeyboardEvent) {
    if (!playing || !["Escape", "Space", "Enter"].includes(event.code)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    close();
  }
  document.addEventListener("keydown", onKey, true);

  function close(immediate = false) {
    if (closed) return;
    closed = true;
    window.removeEventListener("resize", resize);
    stopWatching();
    stopWork();
    if (DefaultLoadingManager.onProgress === onProgress)
      DefaultLoadingManager.onProgress = previousProgress;
    clearTimeout(sequenceTimer);
    document.removeEventListener("keydown", onKey, true);
    root.classList.add("startup-walk-in");
    const fade = () => {
      root.classList.add("startup-exit");
      setTimeout(
        () => {
          root.remove();
          app.inert = false;
          document.querySelector<HTMLButtonElement>("#play:not(:disabled)")?.focus();
        },
        immediate || reducedMotion ? 0 : 240,
      );
    };
    if (immediate || reducedMotion) fade();
    else sequenceTimer = setTimeout(fade, 80);
  }

  // Failures reveal the menu's error message; audio and pointer lock still require Play.
  return (completed, total, error = false) => {
    if (closed) return;
    if (error) {
      close(true);
      return;
    }
    if (playing) return;
    if (completed !== total) return;
    showPercent(100);
    loading.hidden = true;
    if (reducedMotion) {
      close(true);
      return;
    }
    playing = true;
    // laptop.remove();
    root.setAttribute("aria-label", "CS2GO intro");
    const wordmark = (extra = "") =>
      `<div class="startup-wordmark${extra}"><span>CS</span><b>2</b><span>GO</span></div>`;
    const streakRows = Array(6).fill("CS2GO CS2GO CS2GO").join("<br>");
    const cuts = INTRO_CUTS.map(
      ([frame, text, x, y, size, drift, streak]) =>
        `<div class="startup-cut${streak ? " startup-streak" : ""}" style="--frame:${frame};--x:${x}%;--y:${y}%;--size:${size};--drift:${drift}">${text === "rows" ? streakRows : text}</div>`,
    ).join("");
    const dashes = '<i class="startup-dash"></i>'.repeat(5);
    root.insertAdjacentHTML(
      "beforeend",
      `
      <div class="startup-title" aria-hidden="true">
        ${cuts}
        <div class="startup-logo">
          ${wordmark()}${wordmark(" startup-ghost ghost-slice")}${wordmark(" startup-ghost ghost-erase")}
        </div>
        ${dashes}
      </div>`,
    );
    sequenceTimer = setTimeout(() => close(), 3400);
  };
}
