import { assetUrl } from "./asset-url";
import { wearCondition } from "./cosmetic-wear";
import finishStyles from "./data/paint-finish-styles.json";
import type { Game } from "./game";
import { inspectSceneChoice, inspectSceneOptions, setInspectScene } from "./inspect-scenery";

/** An IconButton from popup_inspect_action-bar.xml; its label doubles as the tooltip. */
/** GET stays put and says that it worked; `restore` brings its usual label back. */
export function markAdded(button: HTMLButtonElement, restore: () => void) {
  button.dataset.added = "";
  button.textContent = "ADDED";
  setTimeout(() => {
    if (button.dataset.added !== undefined) restore();
  }, 1200);
}
export function resetGet(button: HTMLButtonElement, have = false) {
  delete button.dataset.added;
  button.disabled = have;
  button.textContent = have ? "IN INVENTORY" : "GET";
}
export const inspectButton = (id: string, icon: string, label: string, attributes = "") =>
  `<button id="${id}" class="inspect-icon" type="button" aria-label="${label}" data-tip="${label}" ${attributes}><i style="--icon:url('${assetUrl(icon)}')"></i></button>`;

export const itemInfoMarkup = (button: string, certificate: string) =>
  `<div class="inspect-info"><button id="${button}" class="inspect-icon" type="button" aria-label="Item information" aria-describedby="${certificate}" aria-expanded="false"><i style="--icon:url('${assetUrl("/ui/inspect/info.svg")}')"></i></button><div id="${certificate}" class="inspect-certificate" role="tooltip" hidden></div></div>`;

export const sceneryMarkup = (id: string) =>
  `<div class="inspect-scenery">${inspectButton(id, "/ui/inspect/picture.svg", "Change the scenery for inspecting items", 'aria-haspopup="menu" aria-expanded="false"')}<div class="item-menu inspect-scenery-menu" role="menu" aria-label="Inspect scenery" hidden></div></div>`;

export const equipMarkup = `<button type="button" role="menuitem" data-equip-team="both">Replace on Both Teams</button><button type="button" role="menuitem" data-equip-team="ct">Replace on <b>CT</b></button><button type="button" role="menuitem" data-equip-team="t">Replace on <b>T</b></button>`;

/** Opens a menu at the pointer, or under its anchor, inside a possibly scaled page. */
export function placeMenu(
  menu: HTMLElement,
  page: HTMLElement,
  anchor: HTMLElement,
  pointer?: { clientX: number; clientY: number },
) {
  menu.hidden = false;
  const bounds = page.getBoundingClientRect();
  const card = anchor.getBoundingClientRect();
  const scaleX = bounds.width / page.clientWidth;
  const scaleY = bounds.height / page.clientHeight;
  const place = (point: number, size: number, limit: number) =>
    `${Math.max(0, Math.min(point, limit - size))}px`;
  menu.style.left = place(
    ((pointer?.clientX ?? card.left) - bounds.left) / scaleX,
    menu.offsetWidth,
    page.clientWidth,
  );
  menu.style.top = place(
    ((pointer?.clientY ?? card.bottom) - bounds.top) / scaleY,
    menu.offsetHeight,
    page.clientHeight,
  );
}

/** Panorama's text-overflow: shrink. */
export function shrinkText(label: HTMLElement) {
  label.style.fontSize = "";
  if (!label.clientWidth || label.scrollWidth <= label.clientWidth) return;
  const size = Number.parseFloat(getComputedStyle(label).fontSize);
  label.style.fontSize = `${Math.max(size * 0.4, (size * label.clientWidth) / label.scrollWidth)}px`;
}

/** The certificate opens on hover or focus, and a click keeps it open. */
export function setupItemInfo(button: HTMLButtonElement, certificate: HTMLElement) {
  const host = button.parentElement!;
  let pinned = false;
  const show = () => {
    if (button.hidden) return;
    certificate.hidden = false;
    button.setAttribute("aria-expanded", "true");
  };
  const close = () => {
    pinned = false;
    certificate.hidden = true;
    button.setAttribute("aria-expanded", "false");
  };
  const leave = () => {
    if (!pinned) close();
  };
  host.onpointerenter = button.onfocus = show;
  host.onpointerleave = button.onblur = leave;
  button.onclick = () => {
    pinned = !pinned;
    if (pinned) show();
    else close();
  };
  document.addEventListener("pointerdown", (event) => {
    if (!host.contains(event.target as Node)) close();
  });
  return {
    close,
    /** Closes a certificate held open by a click, and reports whether it did. */
    dismiss: () => pinned && (close(), true),
    set(paint: number | undefined, wear: number, seed: number) {
      button.hidden = !paint;
      certificate.replaceChildren();
      if (!paint) return close();
      const styles: Record<string, number> = finishStyles.styles;
      const labels: Record<string, string> = finishStyles.labels;
      for (const [label, value] of [
        ["Finish Style", labels[styles[paint]] ?? labels.Unknown],
        ["Finish Catalog", String(paint)],
        ["Pattern Template", String(seed)],
        ["Wear Rating", Math.fround(wear).toFixed(9)],
        ["Exterior", wearCondition(wear)],
      ]) {
        const row = document.createElement("p");
        const heading = document.createElement("b");
        heading.textContent = label;
        row.append(heading, `: ${value}`);
        certificate.append(row);
      }
    },
  };
}

/** The picture button and its list of scenes. `change` loads the new scene into the open preview. */
export function setupScenery(
  button: HTMLButtonElement,
  game: () => Game,
  change: () => Promise<void>,
) {
  const menu = button.nextElementSibling as HTMLElement;
  let version = 0;
  const close = () => {
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
  };
  const fade = (canvas: HTMLElement, from: number, to: number) =>
    canvas
      .animate([{ opacity: from }, { opacity: to }], {
        duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 180,
        fill: "forwards",
      })
      .finished.catch(() => undefined);
  async function choose(id: ReturnType<typeof inspectSceneChoice>) {
    close();
    button.focus();
    if (id === inspectSceneChoice()) return;
    const token = ++version;
    const canvas = game().renderer.domElement;
    const out = await fade(canvas, Number(getComputedStyle(canvas).opacity), 0);
    if (token !== version) return;
    setInspectScene(id);
    await change().catch(() => {});
    if (token !== version) return;
    const back = await fade(canvas, 0, 1);
    out?.cancel();
    back?.cancel();
  }
  button.onclick = () => {
    if (!menu.hidden) return close();
    menu.replaceChildren(
      ...inspectSceneOptions().map(({ id, name }) => {
        const entry = document.createElement("button");
        entry.type = "button";
        entry.setAttribute("role", "menuitemradio");
        entry.setAttribute("aria-checked", String(id === inspectSceneChoice()));
        entry.dataset.scenery = id;
        entry.textContent = name;
        entry.onclick = () => void choose(id);
        return entry;
      }),
    );
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
    menu.querySelector<HTMLButtonElement>("[aria-checked=true]")?.focus();
  };
  menu.addEventListener("keydown", (event) => stepMenu(menu, event));
  document.addEventListener("pointerdown", (event) => {
    if (!button.parentElement!.contains(event.target as Node)) close();
  });
  return {
    close,
    dismiss: () => !menu.hidden && (close(), button.focus(), true),
  };
}

export function stepMenu(menu: HTMLElement, event: KeyboardEvent) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const entries = [...menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")].filter(
    (entry) => entry.checkVisibility(),
  );
  const index = entries.indexOf(document.activeElement as HTMLButtonElement);
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? entries.length - 1
        : (index + (event.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length;
  entries[next]?.focus();
  event.preventDefault();
  event.stopPropagation();
}
