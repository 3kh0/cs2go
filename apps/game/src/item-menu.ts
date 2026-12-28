import { placeMenu } from "./inspect-bar";

export type ItemAction = [label: string, run: () => void];

let menu: HTMLElement | undefined;
let opener: HTMLElement | undefined;
export function closeItemMenu() {
  if (menu) menu.hidden = true;
}
function create() {
  const element = document.createElement("div");
  element.id = "item-context";
  element.className = "item-menu";
  element.setAttribute("role", "menu");
  element.hidden = true;
  document.addEventListener("pointerdown", (event) => {
    if (!element.contains(event.target as Node)) closeItemMenu();
  });
  // the window comes before the keyboard handling of the page under the menu
  window.addEventListener(
    "keydown",
    (event) => {
      if (element.hidden || !element.checkVisibility()) return;
      if (event.key === "Escape") {
        closeItemMenu();
        opener?.focus();
      } else if (["Tab", "ArrowDown", "ArrowUp"].includes(event.key)) {
        const buttons = [...element.querySelectorAll("button")];
        const by = event.key === "ArrowUp" || event.shiftKey ? -1 : 1;
        const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[(at + by + buttons.length) % buttons.length].focus();
      } else return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
  return element;
}
function open(page: HTMLElement, card: HTMLElement, actions: ItemAction[], pointer?: MouseEvent) {
  menu ??= create();
  page.append(menu);
  opener = card;
  menu.replaceChildren(
    ...actions.map(([label, run]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "menuitem");
      button.textContent = label;
      button.onclick = () => {
        closeItemMenu();
        run();
      };
      return button;
    }),
  );
  const name = card.getAttribute("aria-label") ?? card.textContent;
  menu.setAttribute("aria-label", `${name} actions`);
  placeMenu(menu, page, card, pointer);
  menu.querySelector("button")!.focus();
}
/** Pressing or right-clicking a tile opens its menu. */
export function setItemMenu(page: HTMLElement, card: HTMLElement, actions: ItemAction[]) {
  card.setAttribute("aria-haspopup", "menu");
  card.onclick = (event) => open(page, card, actions, event.detail ? event : undefined);
  card.oncontextmenu = (event) => {
    event.preventDefault();
    open(page, card, actions, event);
  };
}
