import type { Game } from "./game";

type KeyboardLock = { lock(codes: string[]): Promise<void>; unlock(): void };

let reloading = false;
export function reloadPage() {
  reloading = true;
  location.reload();
}

export function setupPageExit(
  game: Pick<Game, "active"> & { settings: Pick<Game["settings"], "bindings"> },
) {
  window.addEventListener("beforeunload", (event) => {
    if (game.active && !reloading) event.preventDefault();
  });
  const { keyboard } = navigator as Navigator & { keyboard?: KeyboardLock };
  // browsers only hand over ctrl+w through keyboard lock in fullscreen, and macs close tabs with cmd
  if (!keyboard || navigator.platform.startsWith("Mac")) return;
  const sync = () => {
    if (document.fullscreenElement && document.pointerLockElement)
      void keyboard.lock(Object.values(game.settings.bindings)).catch(() => {});
    else keyboard.unlock();
  };
  document.addEventListener("fullscreenchange", sync);
  document.addEventListener("pointerlockchange", sync);
}
