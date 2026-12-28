import "./new-item-popup.css";
import { loadAgentCatalog } from "./agent-roster";
import { assetUrl } from "./asset-url";
import { loadAudioFile } from "./audio-bank";
import type { CasePreview } from "./case-preview";
import { weaponCases } from "./cases";
import { CosmeticPreview } from "./cosmetic-preview";
import type { Game } from "./game";
import collectionIcons from "./data/collection-icons.json";
import { withExposure } from "./inspection-lighting";
import { drawInset, type Inset } from "./inspect-scenery";
import type { MusicKitPreview } from "./music-kit-preview";
import type { NewItemBackdrop } from "./new-item-backdrop";
import { clearNewItems, newItems, showNewItemCount, type NewItem } from "./new-items";
import { loadCosmeticInfo } from "./owned-cosmetics";
import type { SkinMenu } from "./skin-menu";
import type { WeaponInspectPreview } from "./weapon-inspect-preview";

type Kind = "weapon" | "cosmetic" | "music" | "case";
type Shown = { name: string; color: string; collection?: string; icon?: string };
const stageOf = (item: NewItem): Kind =>
  item.kind === "agents" || item.kind === "gloves" ? "cosmetic" : item.kind;
// matched by eye to a recording: ui/acknowledge_item lights its item harder than the inspect maps
const ITEM_EXPOSURE = 2;
// how long CS2 takes to bring a popup in and out
const FADE = 450;
// the volumes of UIPanorama.inventory_new_item, _scroll and _accept
const sounds = { open: 0.3, scroll: 0.4, accept: 0.5 };

/** CS2's popup_acknowledge_item: what came in since the inventory was last opened, one at a time. */
export function setupNewItemPopup(game: Game, skins: SkinMenu) {
  const popup = document.createElement("section");
  popup.id = "new-item";
  popup.className = "popup-overlay hidden";
  popup.inert = true;
  popup.setAttribute("role", "dialog");
  popup.setAttribute("aria-modal", "true");
  popup.setAttribute("aria-labelledby", "new-item-title");
  const arrow = `<i style="--icon:url('${assetUrl("/ui/inspect/expand.svg")}')"></i>`;
  popup.innerHTML = `<div class="new-item-panel"><canvas></canvas>
    ${(["weapon", "cosmetic", "music", "case"] as Kind[]).map((kind) => `<div class="new-item-stage" data-kind="${kind}" tabindex="0" role="img" hidden></div>`).join("")}
    <i class="new-item-rarity"></i>
    <h2 id="new-item-title">NEW ITEM</h2>
    <div class="new-item-info" role="status"><h3 id="new-item-name"></h3><p id="new-item-collection"><img alt="" hidden><span></span></p></div>
    <span id="new-item-count"></span>
    <button type="button" class="new-item-step" data-step="-1" aria-label="Previous item">${arrow}</button>
    <button type="button" class="new-item-step" data-step="1" aria-label="Next item">${arrow}</button>
    <div class="new-item-actions"><button type="button" id="new-item-loadout">VIEW IN LOADOUT</button><button type="button" id="new-item-continue">CONTINUE</button></div></div>`;
  document.getElementById("app")!.append(popup);
  const get = <E extends HTMLElement>(selector: string) => popup.querySelector<E>(selector)!;
  const panel = get(".new-item-panel");
  const canvas = get<HTMLCanvasElement>("canvas");
  const context = canvas.getContext("2d", { alpha: false })!;
  const stage = (kind: Kind) => get(`[data-kind="${kind}"]`);
  const steps = [...popup.querySelectorAll<HTMLButtonElement>(".new-item-step")];
  const loadout = get<HTMLButtonElement>("#new-item-loadout");

  let items: readonly NewItem[] = [];
  let at = 0;
  let generation = 0;
  let ready = false;
  let closing: ReturnType<typeof setTimeout> | undefined;
  let backdrop: NewItemBackdrop | undefined;
  const previews: {
    weapon?: WeaponInspectPreview;
    cosmetic?: CosmeticPreview;
    music?: MusicKitPreview;
    case?: CasePreview;
  } = {};
  const isOpen = () => !popup.classList.contains("hidden");

  let soundLoad: Promise<unknown> | undefined;
  async function play(name: keyof typeof sounds) {
    soundLoad ??= Promise.all(
      (Object.keys(sounds) as (keyof typeof sounds)[]).map(async (sound) =>
        game.soundscape.buffers.set(
          `new-item-${sound}`,
          await loadAudioFile(`/ui/new-item/${sound}.ogg`),
        ),
      ),
    );
    try {
      await soundLoad;
    } catch {
      soundLoad = undefined;
      return;
    }
    game.ensureAudio();
    game.soundscape.play(`new-item-${name}`, false, "sand", undefined, {
      gain: sounds[name],
      pitch: 1,
    });
  }

  async function describe(item: NewItem): Promise<Shown> {
    if (item.kind === "weapon") return skins.describe(item.weapon, item.id);
    if (item.kind === "case")
      return { name: weaponCases.find(({ id }) => id === item.id)?.name ?? "", color: "#b0c3d9" };
    const info = (await loadCosmeticInfo()).get(`${item.kind}:${item.id}`);
    const icon = collectionIcons[info?.collection as keyof typeof collectionIcons];
    return {
      name: info ? [info.name, info.detail].filter(Boolean).join(" | ") : "",
      color: info?.color ?? "#b0c3d9",
      collection: info?.collection,
      icon: icon && assetUrl(`/ui/collections/${icon}`),
    };
  }
  /** Loads the 3D item; each kind keeps its own preview, made when it is first needed. */
  async function load(item: NewItem) {
    const { renderer } = game;
    if (item.kind === "weapon") {
      const { WeaponInspectPreview } = await import("./weapon-inspect-preview");
      previews.weapon ??= new WeaponInspectPreview(stage("weapon"), game.settings);
      const { id, wear, seed } = item;
      await previews.weapon.prepare(renderer, item.weapon, { id, wear, seed });
      return () => previews.weapon!.show(renderer, item.weapon, { id, wear, seed });
    }
    if (item.kind === "case") {
      const { CasePreview } = await import("./case-preview");
      previews.case ??= new CasePreview(stage("case"));
      const entry = weaponCases.find(({ id }) => id === item.id)!;
      return () => previews.case!.show(renderer, entry, () => false);
    }
    if (item.kind === "music") {
      const { MusicKitPreview } = await import("./music-kit-preview");
      previews.music ??= new MusicKitPreview(stage("music"));
      return () => previews.music!.show(renderer, item.id);
    }
    previews.cosmetic ??= new CosmeticPreview(stage("cosmetic"));
    const agents = await loadAgentCatalog();
    const agent =
      item.kind === "agents"
        ? agents.find(({ id }) => id === item.id)!
        : agents.find(({ team }) => team === game.team)!;
    const { id, wear, seed } = item;
    return () =>
      previews.cosmetic!.show(
        renderer,
        agent.team,
        agent,
        item.kind === "gloves" ? { id, wear, seed } : undefined,
      );
  }
  function hidePreviews() {
    ready = false;
    for (const preview of Object.values(previews)) preview.hide();
  }
  async function show(index: number) {
    const token = ++generation;
    const item = items[index];
    at = index;
    hidePreviews();
    for (const button of steps) button.disabled = !items[at + Number(button.dataset.step)];
    get("#new-item-count").textContent = items.length > 1 ? `${at + 1} / ${items.length}` : "";
    // a match has no loadout page, and the loadout lists only weapons by themselves
    loadout.hidden = item.kind !== "weapon" || game.active;
    panel.dataset.item = item.kind;
    delete panel.dataset.ready;
    for (const kind of ["weapon", "cosmetic", "music", "case"] as const)
      stage(kind).hidden = kind !== stageOf(item);
    try {
      const [shown, { NewItemBackdrop }] = await Promise.all([
        describe(item),
        import("./new-item-backdrop"),
      ]);
      if (token !== generation) return;
      const scene = (backdrop ??= new NewItemBackdrop());
      popup.style.setProperty("--item-rarity", shown.color);
      get("#new-item-name").textContent = shown.name;
      get("#new-item-collection span").textContent = shown.collection ?? "";
      const icon = get<HTMLImageElement>("#new-item-collection img");
      icon.hidden = !shown.icon;
      if (shown.icon) icon.src = shown.icon;
      stage(stageOf(item)).setAttribute("aria-label", `${shown.name} in 3D. Drag to rotate.`);
      const [start] = await Promise.all([load(item), scene.load()]);
      if (token !== generation) return;
      await start();
      if (token !== generation) return;
      scene.start(shown.color);
      ready = true;
    } catch {
      // the name and color still say what it is
    }
    if (token !== generation) return;
    panel.dataset.ready = "true";
    if (popup.dataset.phase !== "loading") return;
    popup.dataset.phase = "open";
    void play("open");
  }
  let quickOpen = false;
  function open(drop?: NewItem) {
    if (isOpen() && popup.dataset.phase !== "closing") return;
    items = drop ? [drop] : [...newItems()];
    if (!items.length) return;
    quickOpen = !!drop;
    clearTimeout(closing);
    popup.dataset.phase = "loading";
    popup.classList.remove("hidden");
    popup.inert = false;
    document.getElementById("skin-menu")!.inert = true;
    void show(0);
    stage(stageOf(items[0])).focus();
  }
  function close() {
    if (!isOpen() || popup.dataset.phase === "closing") return;
    generation++;
    if (!quickOpen) clearNewItems(items);
    popup.dataset.phase = "closing";
    popup.inert = true;
    closing = setTimeout(() => {
      popup.classList.add("hidden");
      hidePreviews();
    }, FADE);
    document.getElementById("skin-menu")!.inert = false;
    void play("accept");
    document.querySelector<HTMLElement>("#skin-grid button")?.focus();
  }
  function step(by: number) {
    if (!items[at + by]) return;
    void play("scroll");
    void show(at + by);
    // a disabled button drops the focus
    if (document.activeElement?.matches(":disabled"))
      (steps.find((button) => !button.disabled) ?? get("#new-item-continue")).focus();
  }
  for (const button of steps) button.onclick = () => step(Number(button.dataset.step));
  get("#new-item-continue").onclick = close;
  loadout.onclick = () => {
    close();
    document.getElementById("inventory-button")!.click();
  };
  popup.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      if (!event.repeat) close();
    } else if (event.key === "Tab") {
      event.preventDefault();
      const controls = [...popup.querySelectorAll<HTMLElement>("button:not(:disabled, [hidden])")];
      const by = event.shiftKey ? -1 : 1;
      const now = controls.indexOf(document.activeElement as HTMLElement);
      const start = now < 0 && event.shiftKey ? 0 : now;
      controls[(start + by + controls.length) % controls.length].focus();
    } else return;
    event.stopPropagation();
  });

  // agents have no dragging of their own
  let dragged: number | undefined;
  const cosmetic = stage("cosmetic");
  cosmetic.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    cosmetic.setPointerCapture(event.pointerId);
    dragged = event.clientX;
  });
  cosmetic.addEventListener("pointermove", (event) => {
    if (dragged === undefined) return;
    previews.cosmetic?.turn(((event.clientX - dragged) * Math.PI * 2) / cosmetic.clientWidth);
    dragged = event.clientX;
  });
  cosmetic.addEventListener("lostpointercapture", () => (dragged = undefined));

  /** The page covers the game's canvas, so the item is drawn there first and copied from it. */
  game.newItemPopup = {
    render(renderer, seconds) {
      if (!backdrop || !isOpen()) return;
      const source = renderer.domElement;
      const { clientWidth: width, clientHeight: height } = canvas;
      const scale = source.width / Math.max(1, source.clientWidth);
      const inset: Inset = {
        width: Math.min(source.width, Math.round(width * scale)),
        height: Math.min(source.height, Math.round(height * scale)),
        backdrop: (aspect) => backdrop!.render(renderer, aspect),
      };
      if (!inset.width || !inset.height) return;
      backdrop.advance(seconds);
      drawInset(renderer, inset, () => {
        const item = items[at];
        if (ready)
          withExposure(ITEM_EXPOSURE, () => previews[stageOf(item)]!.render(renderer, seconds));
        else inset.backdrop(inset.width / inset.height);
      });
      if (canvas.width !== inset.width || canvas.height !== inset.height)
        Object.assign(canvas, { width: inset.width, height: inset.height });
      context.drawImage(
        source,
        0,
        source.height - inset.height,
        inset.width,
        inset.height,
        0,
        0,
        inset.width,
        inset.height,
      );
    },
  };
  showNewItemCount();
  window.addEventListener("storage", showNewItemCount);
  document.addEventListener("cs2go-inventory-open", () => open());
  return (drop: NewItem) => open(drop);
}
