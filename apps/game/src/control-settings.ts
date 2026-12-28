import type { Game } from "./game";
import { bindingActions, defaultBindings, keyLabel, validBinding } from "./key-bindings";

const groups: [string, string[]][] = [
  [
    "Movement Keys",
    ["KeyW", "KeyS", "KeyA", "KeyD", "ShiftLeft", "ControlLeft", "KeyC", "Space", "KeyE"],
  ],
  [
    "Weapon Keys",
    ["KeyR", "KeyF", "Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "KeyG", "KeyX", "F3"],
  ],
  ["UI Keys", ["KeyB", "Tab", "KeyM", "KeyH"]],
  ["Communication Options", ["KeyT", "KeyY"]],
];

export function setupControlSettings(panel: HTMLElement, game: Game) {
  const names = new Map<string, string>(bindingActions);
  const section = document.createElement("div");
  section.className = "key-bindings";
  section.innerHTML = groups
    .map(
      ([title, codes]) =>
        `<h3 class="settings-section-title">${title}</h3>${codes.map((code) => `<div class="settings-row"><span>${names.get(code)}</span><button type="button" data-binding="${code}" aria-label="Rebind ${names.get(code)}"></button></div>`).join("")}`,
    )
    .join("");
  const status = document.createElement("p");
  status.id = "control-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  panel.append(section, status);
  const buttons = section.querySelectorAll<HTMLButtonElement>("[data-binding]");
  let pending: HTMLButtonElement | undefined;
  const sync = () => {
    for (const button of buttons) {
      button.textContent = keyLabel(game.settings.bindings[button.dataset.binding!]);
      button.classList.toggle("listening", button === pending);
    }
    if (pending) pending.textContent = "Press a key...";
  };
  for (const button of buttons)
    button.onclick = () => {
      pending = button;
      status.textContent = "Press a new key, or Escape to cancel.";
      sync();
    };
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!pending || pending.contains(event.target as Node)) return;
      pending = undefined;
      status.textContent = "Binding unchanged.";
      sync();
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (!pending) return;
      if (
        document.getElementById("settings")!.classList.contains("hidden") ||
        section.closest("[hidden]")
      ) {
        pending = undefined;
        sync();
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.code === "Escape") {
        pending = undefined;
        status.textContent = "Binding unchanged.";
        sync();
        return;
      }
      if (!validBinding(event.code) || event.metaKey) {
        status.textContent = "That key is reserved by the browser. Choose another key.";
        return;
      }
      const action = pending.dataset.binding!;
      const conflict = bindingActions.find(
        ([id]) => id !== action && game.settings.bindings[id] === event.code,
      );
      if (conflict) {
        status.textContent = `${keyLabel(event.code)} is already bound to ${conflict[1]}. Choose another key.`;
        return;
      }
      game.settings.bindings[action] = event.code;
      game.keys.clear();
      game.jumpQueued = false;
      game.saveSettings();
      pending = undefined;
      status.textContent = "Binding saved.";
      sync();
    },
    true,
  );
  sync();
  return {
    sync,
    keys: [],
    reset() {
      pending = undefined;
      game.settings.bindings = defaultBindings();
      game.keys.clear();
      status.textContent = "Default bindings restored.";
    },
  };
}
