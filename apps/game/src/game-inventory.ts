import { equippedKnives, equipKnifeWhen } from "./equipped-knives";
import * as T from "three";
import {
  advanceDroppedWeapon,
  canPickupDroppedWeapon,
  deathScatter,
  dropToss,
} from "@cs2go/simulation/dropped-weapon";
import type { Game } from "./game";
import { weapons, isKnife, weaponSlot, ZEUS } from "./physics";
import {
  canCarryGrenade,
  carriedGrenades,
  emptyGrenades,
  type GrenadeInventory,
  type GrenadeKind,
} from "./utility";
import { createDroppedGrenade, disposeGrenadeModel } from "./grenade-models";
import { createWeaponInstance, type WeaponInstance } from "./weapon-instance";
import { disposeWorldGun, createWorldGun } from "./weapons";
import { setSoldierWeapon } from "./soldier";
import { addMoney, weaponPrice, weaponAvailable } from "./economy";
import {
  defaultLoadouts,
  inLoadouts,
  loadoutCategory,
  readLoadouts,
  loadoutChoices,
} from "./loadouts";
import { BuyPreview } from "./buy-preview";
import { assetUrl } from "./asset-url";
import { setBuyProperty } from "./buy-menu";
import {
  setSkin,
  skinChoice,
  skinCatalog,
  skinRarityColor,
  type Skin,
  type SkinChoice,
} from "./skins";
import "./loadout-menu.css";
import { MenuBackdrop } from "./menu-backdrop";
import { selectedAgent, selectedAgentId, defaultAgent, selectAgentWhenReady } from "./agent-roster";
import { defaultGloveChoice, gloveChoices, setGloves } from "./gloves";
import type { Cosmetic, CosmeticInfo } from "./owned-cosmetics";

type Drop = {
  id: number;
  instance: WeaponInstance;
  ammo: number;
  reserve: number;
  suppressed: boolean;
  mesh: T.Group;
  velocity: T.Vector3;
  tossed: boolean;
  age: number;
  sleeping: boolean;
  owner: number | "player";
  buyDrop?: boolean;
  /** Charge time a Zeus had left when it was dropped. */
  recharge?: number;
};
type GrenadeDrop = Pick<Drop, "mesh" | "velocity" | "tossed" | "age" | "sleeping" | "owner"> & {
  kind: GrenadeKind;
};
function savedLoadouts() {
  try {
    return readLoadouts(JSON.parse(localStorage.getItem("cs2go-loadouts") || "null"));
  } catch {
    return defaultLoadouts();
  }
}
type OwnedWeapon = SkinChoice & { weapon: number };
/** What the inventory holds, oldest weapon first and newest cosmetic first. */
type OwnedItems = {
  weapons: () => readonly OwnedWeapon[];
  wornWeapon: (weapon: number, team: "ct" | "t") => OwnedWeapon | undefined;
  cosmetics: () => Cosmetic[];
  cosmeticInfo: () => Promise<Map<string, CosmeticInfo>>;
};
type Candidate = {
  category: string;
  id: string;
  name: string;
  detail?: string;
  image: string;
  color?: string;
  equipped: boolean;
  weapon?: number;
  wear: () => Promise<void>;
};
const defaultGloves = {
  ct: "/skins/gloves/thumbs/5029_0.webp",
  t: "/skins/gloves/thumbs/5028_0.webp",
};
const defaultFinish = (): SkinChoice => ({ id: "", wear: 0.01, seed: 1 });
type EquipmentKind = "kevlar" | "helmet" | "kit";
type EquipmentState = { armor: number; helmet: boolean; kit: boolean };
type EquipmentReceipt = {
  kind: EquipmentKind;
  price: number;
  before: EquipmentState;
  after: EquipmentState;
};
type Receipt = { price: number; ammo: number; reserve: number };
/** Dropped weapons retain their identity and release any owned painted models. */
export class GameInventory {
  drops: Drop[] = [];
  grenadeDrops: GrenadeDrop[] = [];
  instances = new Map<number, WeaponInstance>();
  playerWeapon(id: number) {
    let instance = this.instances.get(id);
    if (!instance) {
      instance = createWeaponInstance(id, "player", this.game.team);
      this.instances.set(id, instance);
    }
    return instance;
  }
  newPlayerWeapon(id: number) {
    const instance = createWeaponInstance(id, "player", this.game.team);
    this.instances.set(id, instance);
    return instance;
  }

  receipts = new Map<number, Receipt>();
  sidearmDropped = false;
  equipmentReceipts: EquipmentReceipt[] = [];
  loadouts = savedLoadouts();
  roundLoadout: number[] | null = null;
  private editorTeam: "t" | "ct" = "ct";
  private editorCategory = "Pistols";
  private editorSlot = 0;
  private editorFilter = "All Items";
  private previews: BuyPreview[] = [];
  private backdrop?: MenuBackdrop;
  private panelRect?: DOMRect;
  owned?: OwnedItems;
  private cosmeticInfo?: Map<string, CosmeticInfo>;
  private dragged?: Candidate;
  private skinCatalog: Skin[] = [];
  private catalogLoading = false;
  private playerAlive = true;
  private alive = new WeakMap<object, boolean>();
  private clock = 0;
  private dropEye = new T.Vector3();
  private botEye = new T.Vector3();
  private game: Game;
  constructor(game: Game) {
    this.game = game;
    window.addEventListener("resize", () => {
      this.panelRect = document
        .querySelector<HTMLElement>("#loadout-editor .loadout-team")
        ?.getBoundingClientRect();
    });
    document.addEventListener("click", (event) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>(
        "[data-refund], #inventory-button, [data-inventory-team], .loadout-opponent, [data-inventory-slot], [data-grenade]",
      );
      if (!target) return;
      if (target.dataset.grenade)
        game.utility.buy(target.dataset.grenade as import("./utility").GrenadeKind);
      else if (target.id === "inventory-button") {
        this.editorTeam = game.team;
        this.editorFilter = "All Items";
        this.showLoadout();
      } else if (target.dataset.inventoryTeam || target.classList.contains("loadout-opponent")) {
        const team = (target.dataset.inventoryTeam ?? target.dataset.team) as "t" | "ct";
        if (team === this.editorTeam) return;
        this.editorTeam = team;
        this.showLoadout();
      } else if (target.dataset.inventorySlot !== undefined) {
        this.editorTeam = target.dataset.previewTeam as "t" | "ct";
        this.editorCategory = target.dataset.category!;
        this.editorSlot = Number(target.dataset.inventorySlot);
        this.editorFilter = this.editorCategory;
        this.showLoadout();
      } else if (target.dataset.refund !== undefined) this.refund(Number(target.dataset.refund));
      game.updateBuyMenu();
    });
  }
  /** Puts a weapon in the selected slot, trading places if it is already in another. */
  private placeWeapon(id: number) {
    const saved = savedLoadouts();
    for (const loadouts of [this.loadouts, saved]) {
      const list = loadouts[this.editorTeam];
      const previous = list.filter((other) => loadoutCategory(other) === this.editorCategory)[
        this.editorSlot
      ];
      const existing = list.indexOf(id);
      const position = list.indexOf(previous);
      if (position >= 0) {
        if (existing >= 0) list[existing] = previous;
        list[position] = id;
      } else if (existing < 0) list.push(id);
    }
    try {
      localStorage.setItem("cs2go-loadouts", JSON.stringify(saved));
      window.dispatchEvent(new Event("cs2go-loadouts-change"));
    } catch {
      /* Session selection remains usable. */
    }
  }
  private async equipCandidate(item: Candidate, dropped = false) {
    const id = item.weapon;
    if (id !== undefined) {
      const fits = () =>
        loadoutChoices(this.editorTeam, this.editorCategory, this.editorSlot).includes(id);
      const all = this.editorFilter === "All Items" && !dropped;
      if (all && !fits()) {
        this.editorCategory = loadoutCategory(id);
        this.editorSlot =
          [0, 1].find((slot) =>
            loadoutChoices(this.editorTeam, this.editorCategory, slot).includes(id),
          ) ?? 0;
      }
      if (!fits()) return;
      // without a chosen slot, one that already holds the weapon only changes its finish
      if (!all || !this.loadouts[this.editorTeam].includes(id)) this.placeWeapon(id);
      this.showLoadout();
      this.game.updateBuyMenu();
    }
    try {
      await item.wear();
      if (document.getElementById("loadout-editor")) this.showLoadout();
    } catch (error) {
      const status = document.querySelector<HTMLElement>("#loadout-editor .loadout-filter span");
      if (status)
        status.textContent = error instanceof Error ? error.message : "Could not equip item.";
    }
  }
  /** What the inventory has for this team and category, newest first, then the defaults. */
  private candidates(): Candidate[] {
    const team = this.editorTeam;
    const filter = this.editorFilter;
    const all = filter === "All Items";
    const weaponIds = all
      ? weapons.flatMap((_, id) => (inLoadouts(id) && weaponAvailable(id, team) ? [id] : []))
      : ["Agents", "Gloves", "Knives"].includes(filter)
        ? []
        : loadoutChoices(team, this.editorCategory, this.editorSlot);
    const weaponItem = (id: number, copy?: OwnedWeapon): Candidate[] => {
      const skin = this.skinCatalog.find((skin) => skin.weapon === id && skin.id === copy?.id);
      if (copy?.id && !skin) return [];
      const knife = isKnife(id);
      const worn = copy ? copy === this.owned?.wornWeapon(id, team) : !skinChoice(id, team).id;
      const { wear, seed } = copy ?? defaultFinish();
      return [
        {
          category: knife ? "Knives" : loadoutCategory(id),
          id: String(id),
          weapon: knife ? undefined : id,
          name: weapons[id].name,
          // CS2 never names the phase
          detail: skin?.name.replace(/^((?:Gamma )?Doppler) \| .+$/, "$1"),
          image: skin?.image ?? `/skins/defaults/${id}.webp`,
          color: skinRarityColor(copy?.id ?? ""),
          equipped:
            worn && (knife ? equippedKnives[team] === id : this.loadouts[team].includes(id)),
          wear: async () => {
            const ready = setSkin(id, { id: copy?.id ?? "", wear, seed }, true, [team]);
            if (!knife) return ready;
            if (await equipKnifeWhen(team, id, ready)) this.game.updateUI();
          },
        },
      ];
    };
    const agent = (
      id: string,
      name: string,
      image: string,
      detail?: string,
      color?: string,
    ): Candidate => ({
      category: "Agents",
      id,
      name,
      detail,
      image,
      color,
      equipped: selectedAgentId(team) === id,
      wear: async () => {
        await selectAgentWhenReady(team, id);
      },
    });
    const cosmetics = (this.owned?.cosmetics() ?? []).flatMap((item): Candidate[] => {
      const { kind, id, wear, seed } = item;
      const info = this.cosmeticInfo?.get(`${kind}:${id}`);
      if (!info || kind === "music" || !info.teams.includes(team)) return [];
      if (kind === "agents") return [agent(id, info.name, info.image, info.detail, info.color)];
      const now = gloveChoices[team];
      return [
        {
          category: "Gloves",
          id,
          name: info.name,
          detail: info.detail,
          image: info.image,
          color: info.color,
          equipped: now.id === id && now.wear === wear && now.seed === seed,
          wear: () => setGloves(team, { id, wear, seed }),
        },
      ];
    });
    const guns = (this.owned?.weapons() ?? []).toReversed().flatMap((item) => {
      const allowed = isKnife(item.weapon)
        ? weaponAvailable(item.weapon, team)
        : weaponIds.includes(item.weapon);
      return allowed ? weaponItem(item.weapon, item) : [];
    });
    const [original, worn] = [defaultAgent(team), selectedAgent(team)];
    const has = (category: string, id: string) =>
      cosmetics.some((item) => item.category === category && item.id === id);
    const knife = equippedKnives[team];
    const ownKnife = team === "ct" ? 37 : 38;
    return [
      ...cosmetics,
      ...guns,
      ...weaponIds.flatMap((id) => weaponItem(id)),
      agent(original.id, original.name, original.image ?? ""),
      ...(worn.id !== original.id && !has("Agents", worn.id)
        ? [agent(worn.id, worn.name, worn.image ?? "")]
        : []),
      {
        category: "Gloves",
        id: "",
        name: `Default ${team.toUpperCase()} Gloves`,
        image: defaultGloves[team],
        equipped: !gloveChoices[team].id,
        wear: () => setGloves(team, defaultGloveChoice()),
      },
      ...weaponItem(ownKnife),
      ...(knife !== ownKnife && !this.owned?.wornWeapon(knife, team) ? weaponItem(knife) : []),
    ].filter((item) => all || item.weapon !== undefined || item.category === filter);
  }
  allowed(id: number) {
    return (
      !this.game.teamMode ||
      isKnife(id) ||
      id === ZEUS ||
      (this.roundLoadout ?? this.loadouts[this.game.team]).includes(id)
    );
  }
  closeLoadout() {
    const restoreFocus = document
      .getElementById("loadout-editor")
      ?.contains(document.activeElement);
    for (const preview of this.previews) preview.suspend();
    this.backdrop?.invalidate();
    this.panelRect = undefined;
    document.getElementById("loadout-editor")?.remove();
    if (restoreFocus) document.getElementById("inventory-button")?.focus({ preventScroll: true });
  }
  refreshPreviewLayout() {
    this.panelRect = document
      .querySelector<HTMLElement>("#loadout-editor .loadout-team")
      ?.getBoundingClientRect();
    for (const preview of this.previews) preview.invalidateLayout();
  }
  renderPreviews(renderer: T.WebGLRenderer) {
    if (!document.getElementById("loadout-editor")) {
      if (this.previews.length) this.closeLoadout();
      return;
    }
    if (!this.game.assetsReady) return;
    const clear = renderer.getClearColor(new T.Color()),
      alpha = renderer.getClearAlpha();
    (this.backdrop ??= new MenuBackdrop()).render(
      renderer,
      () => {
        if (this.game.active) renderer.render(this.game.scene, this.game.camera);
        else this.game.homeScene.render(renderer, this.editorTeam, 0, false);
      },
      this.editorTeam,
      this.panelRect,
    );
    for (const [i, team] of (["ct", "t"] as const).entries())
      this.previews[i]?.render(
        renderer,
        team,
        team === "ct" ? 9 : 0,
        this.editorTeam === team ? 1 : 0.55,
      );
    renderer.setClearColor(clear, alpha);
  }
  async preparePreviews(renderer: T.WebGLRenderer) {
    this.previews = [
      new BuyPreview("loadout-agent-ct", "loadout-editor", "ct"),
      new BuyPreview("loadout-agent-t", "loadout-editor", "t"),
    ];
    const toneMapping = renderer.toneMapping;
    let programs: Promise<unknown>[];
    try {
      renderer.toneMapping = T.ACESFilmicToneMapping;
      programs = [
        this.previews[0].prepare(renderer, "ct", 9),
        this.previews[1].prepare(renderer, "t", 0),
        (this.backdrop ??= new MenuBackdrop()).prepare(
          renderer,
          this.game.homeScene.graphicsRoot,
          this.game.homeScene.backgroundCamera,
        ),
      ];
    } finally {
      renderer.toneMapping = toneMapping;
    }
    await Promise.all(programs);
  }
  showAgentLoadout(team: "ct" | "t") {
    this.editorTeam = team;
    this.editorCategory = this.editorFilter = "Agents";
    this.showLoadout();
  }
  showLoadout() {
    const previous = document.getElementById("loadout-editor");
    const focused = document.activeElement;
    const focusSelector =
      focused instanceof HTMLElement && previous?.contains(focused)
        ? focused.id
          ? `#${CSS.escape(focused.id)}`
          : [...focused.attributes]
              .filter(({ name }) => name.startsWith("data-") && name !== "data-equipped")
              .map((attribute) => `[${attribute.name}="${CSS.escape(attribute.value)}"]`)
              .join("")
        : "";
    const scrollTop = previous?.querySelector(".loadout-candidates")?.scrollTop ?? 0;
    if (!this.game.assetsReady) {
      document.getElementById("loadout-editor")?.remove();
      const waiting = document.createElement("section");
      waiting.id = "loadout-editor";
      waiting.className = "overlay loadout-page";
      waiting.setAttribute("aria-label", "Loadout");
      waiting.innerHTML =
        '<div class="dialog"><h2>LOADOUT</h2><p role="status">Preparing your loadout...</p></div>';
      document.getElementById("app")!.append(waiting);
      void this.game
        .waitForAssets()
        .then(() => {
          if (waiting.isConnected) this.showLoadout();
        })
        .catch(() => {
          if (waiting.isConnected)
            waiting.querySelector('[role="status"]')!.textContent =
              "The loadout could not load. Refresh the page to retry.";
        });
      return;
    }
    document.getElementById("loadout-editor")?.remove();
    document.getElementById("home-scenery")!.hidden = true;
    const overlay = document.createElement("section");
    overlay.id = "loadout-editor";
    overlay.className = "overlay loadout-page";
    overlay.tabIndex = -1;
    overlay.setAttribute("aria-label", "Loadout");
    for (const [property, name] of [
      ["--loadout-filter-icon", "filter_line"],
      ["--loadout-filter-active-icon", "filter"],
    ])
      overlay.style.setProperty(property, `url("${assetUrl(`/icons/menu/${name}.svg`)}")`);
    overlay.dataset.activeTeam = this.editorTeam;
    const otherTeam = this.editorTeam === "ct" ? "t" : "ct";
    const rarity = (color?: string) => (color ? `style="--item-rarity:${color}"` : "");
    const cosmetics = (team: "ct" | "t") => {
      const agent = selectedAgent(team);
      const glove = this.cosmeticInfo?.get(`gloves:${gloveChoices[team].id}`);
      const gloveName = glove
        ? `${glove.name} | ${glove.detail}`
        : `Default ${team.toUpperCase()} Gloves`;
      const knife = equippedKnives[team];
      const finish = this.skinCatalog.find(
        (item) => item.weapon === knife && item.id === skinChoice(knife, team).id,
      );
      return `<aside class="loadout-cosmetics" aria-label="${team.toUpperCase()} cosmetics">
        <button data-loadout-cosmetic="agents" data-cosmetic-team="${team}" title="Agent" aria-label="Choose ${team.toUpperCase()} agent" ${rarity(this.cosmeticInfo?.get(`agents:${agent.id}`)?.color)}><img src="${assetUrl(agent.image ?? `/models/agents/inspects/thumbs/${team === "ct" ? 5600 : 5105}.webp`)}" alt="${agent.name}"></button>
        <button data-loadout-cosmetic="gloves" data-cosmetic-team="${team}" title="Gloves" aria-label="Choose ${team.toUpperCase()} gloves" ${rarity(glove?.color)}><img src="${assetUrl(glove?.image ?? defaultGloves[team])}" alt="${gloveName}"></button>
        <button data-loadout-cosmetic="knives" data-cosmetic-team="${team}" title="Knife" aria-label="Choose ${team.toUpperCase()} knife" ${rarity(skinRarityColor(skinChoice(knife, team).id))}><img src="${assetUrl(finish?.image ?? `/skins/defaults/${knife}.webp`)}" alt="${weapons[knife].name}"></button>
      </aside>`;
    };
    const candidates = this.candidates();
    const slotWeapon = this.loadouts[this.editorTeam].filter(
      (other) => loadoutCategory(other) === this.editorCategory,
    )[this.editorSlot];
    const cards = candidates.map((item, index) => {
      const { weapon, category, id, image, color, equipped } = item;
      const attributes =
        weapon === undefined
          ? `data-cosmetic-choice="${id}" data-choice-category="${category}"`
          : `data-loadout-weapon="${weapon}"`;
      const pressed = equipped && (weapon === undefined || weapon === slotWeapon);
      return `<button draggable="true" data-candidate="${index}" ${attributes} data-equipped="${equipped}" aria-pressed="${pressed}" ${rarity(color)}><div class="inventory-item-art"><img loading="lazy" src="${assetUrl(image)}" alt=""></div><b></b><span></span></button>`;
    });
    overlay.innerHTML = `<header class="loadout-page-heading"><span>LOADOUT</span><nav aria-label="Loadout team">${(["ct", "t"] as const).map((team) => `<button data-inventory-team="${team}" aria-pressed="${this.editorTeam === team}">${team === "ct" ? "COUNTER-TERRORISTS" : "TERRORISTS"}</button>`).join("")}</nav><small>Changes apply next round</small></header><div class="loadout-teams">${[
      this.editorTeam,
    ]
      .map(
        (team) =>
          `<section class="loadout-team" data-team="${team}" data-selected="${this.editorTeam === team}"><div class="loadout-team-title">EQUIP ${team.toUpperCase()}</div>${cosmetics(team)}<div class="loadout-agent" id="loadout-agent-${team}"></div><div class="loadout-slot-columns">${[
            "Pistols",
            "Mid-Tier",
            "Rifles",
          ]
            .map((category) => {
              const choices = this.loadouts[team].filter((id) => loadoutCategory(id) === category);
              return `<section><h3><button data-filter-category="${category}" data-filter-slot="0" aria-pressed="${this.editorFilter === category && (category !== "Pistols" || this.editorSlot === 0)}">${category === "Pistols" ? "STARTING PISTOL" : category.toUpperCase()}</button></h3>${Array.from(
                { length: 5 },
                (_, slot) => {
                  const id = choices[slot];
                  const skin =
                    id === undefined
                      ? undefined
                      : this.skinCatalog.find(
                          (s) => s.weapon === id && s.id === skinChoice(id, team).id,
                        );
                  return `${category === "Pistols" && slot === 1 ? `<h3 class="loadout-other-pistols"><button data-filter-category="Pistols" data-filter-slot="1" aria-pressed="${this.editorFilter === "Pistols" && this.editorSlot > 0}">OTHER PISTOLS</button></h3>` : ""}<button class="loadout-slot" data-loadout-slot data-inventory-slot="${slot}" data-preview-team="${team}" data-category="${category}" ${id === undefined ? "" : `data-weapon="${id}" ${rarity(skinRarityColor(skinChoice(id, team).id))}`} aria-pressed="${this.editorFilter !== "All Items" && this.editorTeam === team && this.editorCategory === category && this.editorSlot === slot}">${id === undefined ? "<span>Empty slot</span>" : `<img src="${assetUrl(skin?.image ?? `/skins/defaults/${id}.webp`)}" alt=""><small>$${weaponPrice(id).toLocaleString()}</small><b>${weapons[id].name}</b>`}</button>`;
                },
              ).join("")}</section>`;
            })
            .join("")}</div></section>`,
      )
      .join(
        "",
      )}<section class="loadout-opponent" data-team="${otherTeam}"><button class="loadout-team-title" data-inventory-team="${otherTeam}">EQUIP ${otherTeam.toUpperCase()}</button><div class="loadout-agent" id="loadout-agent-${otherTeam}"></div>${cosmetics(otherTeam)}</section></div><footer class="loadout-candidates"><div class="loadout-filter"><label><img class="menu-control-icon" src="${assetUrl("/icons/menu/filter.svg")}" alt="Category"> <select id="loadout-category" aria-label="Category">${["All Items", "Pistols", "Mid-Tier", "Rifles", "Agents", "Gloves", "Knives"].map((c) => `<option ${c === this.editorFilter ? "selected" : ""}>${c}</option>`).join("")}</select></label><span>${this.editorFilter === "All Items" ? "All equipment" : this.editorTeam.toUpperCase()} - ${this.editorFilter === "All Items" ? "Choose an item" : this.editorCategory === "Pistols" && this.editorSlot === 0 ? "Starting pistol" : `Slot ${this.editorSlot + 1}`} - Click or drag an item to equip</span></div><div class="inventory-choices">${cards.join("")}</div></footer>`;
    document.getElementById("app")!.append(overlay);
    overlay.querySelector(".loadout-candidates")!.scrollTop = scrollTop;
    // Rebuilding a team/filter must not lose keyboard control or jump the collection.
    const focusTarget = focusSelector
      ? overlay.querySelector<HTMLElement>(focusSelector)
      : undefined;
    (focusTarget ?? overlay).focus({ preventScroll: true });
    this.panelRect = overlay.querySelector<HTMLElement>(".loadout-team")!.getBoundingClientRect();
    if (!this.previews.length)
      this.previews = [
        new BuyPreview("loadout-agent-ct", "loadout-editor", "ct"),
        new BuyPreview("loadout-agent-t", "loadout-editor", "t"),
      ];
    else for (const preview of this.previews) preview.refreshLayout();
    overlay.querySelectorAll<HTMLButtonElement>("[data-candidate]").forEach((button, index) => {
      const item = candidates[index];
      button.querySelector("b")!.textContent = item.name;
      button.querySelector("span")!.textContent = item.detail ?? "";
      button.onclick = () => void this.equipCandidate(item);
      button.ondragstart = (event) => {
        this.dragged = item;
        event.dataTransfer?.setData("text/plain", item.name);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = "copy";
      };
      button.ondragend = () => (this.dragged = undefined);
    });
    overlay.querySelectorAll<HTMLButtonElement>("[data-loadout-cosmetic]").forEach((button) => {
      button.onclick = () => {
        this.editorTeam = button.dataset.cosmeticTeam as "ct" | "t";
        this.editorCategory = { agents: "Agents", gloves: "Gloves", knives: "Knives" }[
          button.dataset.loadoutCosmetic!
        ]!;
        this.editorFilter =
          this.editorFilter === this.editorCategory ? "All Items" : this.editorCategory;
        this.showLoadout();
      };
      const accepts = () =>
        button.dataset.cosmeticTeam === this.editorTeam &&
        this.dragged?.category.toLowerCase() === button.dataset.loadoutCosmetic;
      button.ondragover = (event) => {
        if (accepts()) event.preventDefault();
      };
      button.ondrop = (event) => {
        event.preventDefault();
        if (accepts()) void this.equipCandidate(this.dragged!);
      };
    });
    overlay.querySelector<HTMLSelectElement>("#loadout-category")!.onchange = (event) => {
      this.editorFilter = (event.target as HTMLSelectElement).value;
      this.editorCategory = this.editorFilter;
      this.editorSlot = this.editorCategory === "Pistols" ? 1 : 0;
      this.showLoadout();
    };
    overlay.querySelectorAll<HTMLButtonElement>("[data-filter-category]").forEach((button) => {
      button.onclick = () => {
        const category = button.dataset.filterCategory!;
        const slot = Number(button.dataset.filterSlot ?? 0);
        this.editorFilter =
          this.editorFilter === category && (category !== "Pistols" || this.editorSlot === slot)
            ? "All Items"
            : category;
        this.editorCategory = category;
        this.editorSlot = slot;
        this.showLoadout();
      };
    });
    overlay.querySelectorAll<HTMLElement>("[data-loadout-slot]").forEach((slot) => {
      slot.ondragover = (event) => {
        event.preventDefault();
        slot.classList.add("drag-target");
      };
      slot.ondragleave = () => slot.classList.remove("drag-target");
      slot.ondrop = (event) => {
        event.preventDefault();
        slot.classList.remove("drag-target");
        const item = this.dragged;
        const category = slot.dataset.category!;
        const index = Number(slot.dataset.inventorySlot);
        if (
          item?.weapon === undefined ||
          !loadoutChoices(this.editorTeam, category, index).includes(item.weapon)
        )
          return;
        this.editorCategory = category;
        this.editorSlot = index;
        void this.equipCandidate(item, true);
      };
    });
    overlay.onkeydown = (event) => {
      if (event.code === "Escape") {
        event.stopPropagation();
        this.closeLoadout();
      }
    };
    // Default loadouts need no cosmetic catalogs. Resolve owned and equipped metadata
    // together, then refresh once instead of rebuilding for every catalog response.
    const { owned } = this;
    const needsCosmetics =
      !!owned &&
      !this.cosmeticInfo &&
      (owned.cosmetics().some(({ kind }) => kind !== "music") ||
        Object.values(gloveChoices).some((choice) => choice.id));
    const needsSkins =
      !this.skinCatalog.length &&
      (weapons.some((_, id) => skinChoice(id, "ct").id || skinChoice(id, "t").id) ||
        !!owned?.weapons().some(({ id }) => id));
    if (!this.catalogLoading && (needsCosmetics || needsSkins)) {
      this.catalogLoading = true;
      void Promise.allSettled([
        needsCosmetics
          ? owned.cosmeticInfo().then((info) => {
              this.cosmeticInfo = info;
            })
          : Promise.resolve(),
        needsSkins
          ? skinCatalog().then((catalog) => {
              this.skinCatalog = catalog;
            })
          : Promise.resolve(),
      ]).then(() => {
        // Do not immediately retry a failed request in a render loop.
        if (document.getElementById("loadout-editor")) this.showLoadout();
        this.catalogLoading = false;
      });
    }
  }
  reset(preserve = false) {
    this.receipts.clear();
    if (!preserve) this.instances.clear();
    this.equipmentReceipts = [];
    if (!preserve) this.sidearmDropped = false;
    this.playerAlive = true;
    for (const bot of this.game.bots) this.alive.set(bot, bot.health > 0);
  }
  equipmentState(): EquipmentState {
    return { armor: this.game.armor, helmet: this.game.helmet, kit: this.game.defuseKit };
  }
  equipmentPurchased(kind: EquipmentKind, price: number, before: EquipmentState) {
    this.equipmentReceipts.push({ kind, price, before, after: this.equipmentState() });
  }
  invalidateEquipment(kitOnly = false) {
    if (!this.equipmentReceipts.some((receipt) => (receipt.kind === "kit") === kitOnly)) return;
    this.equipmentReceipts = this.equipmentReceipts.filter((receipt) =>
      kitOnly ? receipt.kind !== "kit" : receipt.kind === "kit",
    );
  }
  canRefundEquipment(kind: EquipmentKind) {
    if (this.game.network)
      return (
        this.game.canBuy() &&
        !!this.game.network.connection.local?.refundableEquipment.includes(kind)
      );
    const receipt = this.equipmentReceipts.findLast((r) => r.kind === kind);
    if (!receipt || !this.game.canBuy()) return false;
    if (kind === "kit") return this.game.defuseKit && this.game.bomb?.defuser !== "player";
    const latestArmor = this.equipmentReceipts.findLast((r) => r.kind !== "kit");
    return (
      latestArmor === receipt &&
      this.game.armor === receipt.after.armor &&
      this.game.helmet === receipt.after.helmet
    );
  }
  refundEquipment(kind: EquipmentKind) {
    if (this.game.network) {
      this.game.network.request.refundEquipment = kind;
      return true;
    }
    if (!this.canRefundEquipment(kind)) return false;
    const receipt = this.equipmentReceipts.findLast((r) => r.kind === kind)!;
    this.equipmentReceipts.splice(this.equipmentReceipts.indexOf(receipt), 1);
    if (kind === "kit") this.game.defuseKit = receipt.before.kit;
    else {
      this.game.armor = receipt.before.armor;
      this.game.helmet = receipt.before.helmet;
    }
    this.game.money = addMoney(
      this.game.money,
      receipt.price,
      this.game.competitive ? "competitive" : "casual",
    );
    this.game.updateUI();
    this.game.updateBuyMenu();
    return true;
  }
  updateEquipmentRefunds() {
    for (const button of document.querySelectorAll<HTMLButtonElement>("[data-equipment]")) {
      const kind = button.dataset.equipment as EquipmentKind;
      let refund = button.parentElement?.querySelector<HTMLButtonElement>(
        `[data-equipment-refund="${kind}"]`,
      );
      if (!refund) {
        refund = document.createElement("button");
        refund.className = "buy-refund";
        refund.dataset.equipmentRefund = kind;
        refund.textContent = "↶";
        refund.title = `Refund ${kind === "kit" ? "Defuse Kit" : kind === "helmet" ? "Armor + Helmet" : "Kevlar"}`;
        refund.setAttribute("aria-label", refund.title);
        refund.onclick = () => this.refundEquipment(kind);
        button.after(refund);
      }
      setBuyProperty(refund, "hidden", !this.canRefundEquipment(kind));
    }
  }
  clearDrops() {
    for (const drop of this.drops) disposeWorldGun(drop.mesh);
    this.drops.length = 0;
    for (const drop of this.grenadeDrops) disposeGrenadeModel(drop.mesh);
    this.grenadeDrops.length = 0;
  }
  purchased(id: number, price: number) {
    if (weaponSlot(id) === 2) this.sidearmDropped = false;
    this.receipts.set(id, { price, ...this.game.magazines[id] });
  }
  used(id: number) {
    this.receipts.delete(id);
  }
  canRefund(id: number) {
    if (this.game.network)
      return (
        this.game.canBuy() && !!this.game.network.connection.local?.refundableWeapons.includes(id)
      );
    const g = this.game,
      receipt = this.receipts.get(id);
    const state = g.selected === id ? g : g.magazines[id];
    return (
      !!receipt &&
      g.canBuy() &&
      g.inventory().includes(id) &&
      state.ammo === receipt.ammo &&
      state.reserve === receipt.reserve
    );
  }
  refund(id: number) {
    if (this.game.network) {
      this.game.network.request.refund = id;
      return true;
    }
    if (!this.canRefund(id)) return false;
    const g = this.game,
      receipt = this.receipts.get(id)!;
    this.receipts.delete(id);
    if (id === ZEUS) g.zeusesBought--;
    g.money = addMoney(g.money, receipt.price, g.competitive ? "competitive" : "casual");
    this.release(id);
    g.updateUI();
    g.updateBuyMenu();
    return true;
  }
  spawn(
    id: number,
    ammo: number,
    reserve: number,
    position: T.Vector3,
    yaw: number,
    owner: Drop["owner"],
    suppressed = true,
    instance = owner === "player"
      ? this.playerWeapon(id)
      : this.game.bots[owner]?.rig.weaponIndex === id
        ? this.game.bots[owner].rig.weaponInstance
        : createWeaponInstance(id, `bot:${owner}`),
  ) {
    if (this.game.mode === "deathmatch" || isKnife(id)) return;
    if (this.drops.length >= 64) disposeWorldGun(this.drops.shift()!.mesh);
    const mesh = new T.Group();
    const gun = createWorldGun(id, suppressed, instance);
    mesh.userData.ownedWorldGun = gun.userData.ownedWorldGun;
    gun.rotation.z = Math.PI / 2;
    mesh.add(gun);
    mesh.position.copy(position).add(new T.Vector3(0, 0.7, 0));
    mesh.rotation.y = yaw;
    this.game.scene.add(mesh);
    const drop: Drop = {
      id,
      instance,
      ammo,
      reserve,
      mesh,
      velocity: new T.Vector3(-Math.sin(yaw) * 2.5, 1, -Math.cos(yaw) * 2.5),
      age: 0,
      sleeping: false,
      tossed: false,
      owner,
      suppressed,
    };
    this.drops.push(drop);
    return drop;
  }
  drop(id = this.game.selected, toss = false) {
    if (this.game.network || this.game.mode === "deathmatch") return false;
    const g = this.game;
    if (!g.active || g.dead || isKnife(id) || !g.inventory().includes(id)) return false;
    const state = g.selected === id ? g : g.magazines[id];
    const drop = this.spawn(
      id,
      state.ammo,
      state.reserve,
      g.position,
      g.yaw,
      "player",
      g.isSuppressed(id),
    );
    if (toss && drop) {
      const { position, velocity } = this.toss();
      drop.mesh.position.copy(position);
      drop.velocity.copy(velocity);
      drop.tossed = true;
    }
    if (id === ZEUS && drop) drop.recharge = g.zeusRecharge;
    this.used(id);
    this.instances.delete(id);
    this.release(id);
    g.updateUI();
    return true;
  }
  private toss() {
    const g = this.game;
    return dropToss(
      g.position,
      g.eye,
      g.yaw,
      new T.Vector3(
        -Math.sin(g.yaw) * Math.cos(g.pitch),
        Math.sin(g.pitch),
        -Math.cos(g.yaw) * Math.cos(g.pitch),
      ),
      g.velocity,
      (from, to) => g.visible(from, to),
      g.world.collision,
    );
  }
  dropGrenade(kind: GrenadeKind) {
    const { position, velocity } = this.toss();
    this.spawnGrenade(kind, position, this.game.yaw, velocity, "player", true);
  }
  private spawnGrenade(
    kind: GrenadeKind,
    position: T.Vector3,
    yaw: number,
    velocity: T.Vector3,
    owner: Drop["owner"],
    tossed = false,
  ) {
    if (this.grenadeDrops.length >= 64) disposeGrenadeModel(this.grenadeDrops.shift()!.mesh);
    const mesh = createDroppedGrenade(kind);
    mesh.position.copy(position);
    mesh.rotation.y = yaw;
    this.game.scene.add(mesh);
    this.grenadeDrops.push({ kind, mesh, velocity, owner, tossed, age: 0, sleeping: false });
  }
  private dropAllGrenades(
    inventory: GrenadeInventory,
    feet: T.Vector3,
    yaw: number,
    owner: Drop["owner"],
  ) {
    const from = feet.clone().setY(feet.y + 0.7);
    carriedGrenades(inventory).forEach((kind, index) =>
      this.spawnGrenade(kind, from, yaw, deathScatter(yaw, index), owner),
    );
    Object.assign(inventory, emptyGrenades());
  }
  private pickupGrenade(inventory: GrenadeInventory, feet: T.Vector3, owner: Drop["owner"]) {
    const g = this.game;
    const index = this.grenadeDrops.findIndex(
      (drop) =>
        // bots never throw decoys
        (owner === "player" || drop.kind !== "decoy") &&
        canCarryGrenade(inventory, drop.kind, !g.teamMode || g.competitive) &&
        canPickupDroppedWeapon(
          drop.mesh.position,
          drop.age,
          drop.owner === owner,
          feet,
          (from, to) => g.visible(from, to),
        ),
    );
    if (index < 0) return false;
    const [drop] = this.grenadeDrops.splice(index, 1);
    disposeGrenadeModel(drop.mesh);
    inventory[drop.kind]++;
    return true;
  }
  /** Empties a weapon's slot and holds the best of what is left. */
  private release(id: number) {
    const g = this.game;
    if (id === ZEUS) {
      g.zeus = false;
      g.zeusRecharge = 0;
      if (g.selected !== ZEUS) return;
    } else if (weaponSlot(id) === 1) g.primary = null;
    else this.sidearmDropped = true;
    g.equip(g.primary ?? (!this.sidearmDropped ? g.secondary : g.knife));
  }
  pickup(use = false) {
    if (this.game.network || this.game.mode === "deathmatch") return false;
    const g = this.game;
    if (g.dead || !g.active) return false;
    const drop = this.drops.find(
      (d) =>
        (use || !d.buyDrop || d.owner !== "player") &&
        (d.id === ZEUS
          ? !g.zeus
          : use || (weaponSlot(d.id) === 1 ? g.primary === null : this.sidearmDropped)) &&
        canPickupDroppedWeapon(
          d.mesh.position,
          d.age,
          d.owner === "player",
          g.position,
          (from, to) => g.visible(from, to),
        ),
    );
    if (!drop) return false;
    drop.mesh.removeFromParent();
    this.drops.splice(this.drops.indexOf(drop), 1);
    if (drop.id === ZEUS) {
      disposeWorldGun(drop.mesh);
      g.zeus = true;
      g.zeusRecharge = Math.max(0, (drop.recharge ?? 0) - drop.age);
      g.magazines[ZEUS] = { ammo: g.zeusRecharge ? 0 : 1, reserve: 0 };
      this.instances.set(ZEUS, drop.instance);
      this.receipts.delete(ZEUS);
      g.updateUI();
      return true;
    }
    const slot = weaponSlot(drop.id),
      previous = slot === 1 ? g.primary : this.sidearmDropped ? null : g.secondary;
    if (previous !== null) this.drop(previous);
    if (slot === 1) g.primary = drop.id;
    else {
      g.secondary = drop.id;
      this.sidearmDropped = false;
    }
    // Equip saves the outgoing magazine. Set the pickup's ammo after that save,
    // including same-weapon replacements.
    g.suppressors[drop.id].attached = drop.suppressed;
    g.suppressors[drop.id].cancel();
    this.instances.set(drop.id, drop.instance);
    g.equip(drop.id);
    disposeWorldGun(drop.mesh);
    g.ammo = drop.ammo;
    g.reserve = drop.reserve;
    g.magazines[drop.id] = { ammo: drop.ammo, reserve: drop.reserve };
    this.receipts.delete(drop.id);
    g.updateUI();
    return true;
  }
  update(dt: number) {
    const g = this.game;
    if (!g.active) return;
    if (g.bomb?.defuser === "player") this.invalidateEquipment(true);
    const armorReceipt = this.equipmentReceipts.findLast((r) => r.kind !== "kit");
    if (
      armorReceipt &&
      (g.armor < armorReceipt.after.armor || g.helmet !== armorReceipt.after.helmet)
    )
      this.invalidateEquipment();
    const living = !g.dead && g.health > 0;
    if (this.playerAlive && !living && g.mode !== "deathmatch") {
      for (const id of g.inventory()) {
        const state = g.selected === id ? g : g.magazines[id];
        const drop = this.spawn(
          id,
          state.ammo,
          state.reserve,
          g.position,
          g.yaw,
          "player",
          g.isSuppressed(id),
        );
        if (drop && id === ZEUS) drop.recharge = g.zeusRecharge;
      }
      this.receipts.clear();
      this.dropAllGrenades(g.utility.inventory, g.position, g.yaw, "player");
      g.utility.receipts = emptyGrenades();
      g.utility.selected = null;
      g.utility.cancelThrow();
    }
    this.playerAlive = living;
    g.bots.forEach((bot, index) => {
      const living = bot.health > 0;
      if (this.alive.get(bot) === true && !living && bot.group.visible && g.mode !== "deathmatch") {
        this.spawn(
          bot.rig.weaponIndex,
          bot.ammo,
          bot.reserve,
          bot.group.position,
          bot.facing,
          index,
          bot.rig.suppressed,
        );
        const grenades = g.utility.botInventories.get(index);
        if (grenades) this.dropAllGrenades(grenades, bot.group.position, bot.facing, index);
      }
      this.alive.set(bot, living);
    });
    if (g.mode === "deathmatch") {
      if (this.drops.length || this.grenadeDrops.length) this.clearDrops();
      return;
    }
    for (const d of [...this.drops, ...this.grenadeDrops]) {
      advanceDroppedWeapon(d.mesh.position, d.velocity, d.mesh.rotation, d, dt, g.world.collision);
    }
    this.clock += dt;
    if (this.clock < 0.15) return;
    this.clock = 0;
    this.pickup();
    if (living && this.pickupGrenade(g.utility.inventory, g.position, "player")) g.updateUI();
    // Bots recover nearby better guns, enabling gifts and scavenging without
    // omniscient routing to unseen weapons across the map.
    for (let index = 0; index < g.bots.length; index++) {
      const bot = g.bots[index];
      if (bot.health <= 0) continue;
      const grenades = g.utility.botInventories.get(index);
      if (grenades) this.pickupGrenade(grenades, bot.group.position, index);
      if (bot.target !== null || bot.reloadTime > 0) continue;
      this.botEye.copy(bot.group.position).y += 0.6;
      const drop = this.drops.find(
        (d) =>
          d.age > 1 &&
          d.owner !== index &&
          d.ammo + d.reserve > 0 &&
          d.mesh.position.distanceToSquared(bot.group.position) < 2.56 &&
          weaponSlot(d.id) === 1 &&
          (weaponSlot(bot.rig.weaponIndex) !== 1 ||
            weaponPrice(d.id) > weaponPrice(bot.rig.weaponIndex)) &&
          g.visible(this.botEye, this.dropEye.copy(d.mesh.position).setY(d.mesh.position.y + 0.15)),
      );
      if (!drop) continue;
      drop.mesh.removeFromParent();
      this.drops.splice(this.drops.indexOf(drop), 1);
      this.spawn(
        bot.rig.weaponIndex,
        bot.ammo,
        bot.reserve,
        bot.group.position,
        bot.facing,
        index,
        bot.rig.suppressed,
      );
      setSoldierWeapon(bot.rig, drop.id, drop.suppressed, drop.instance);
      disposeWorldGun(drop.mesh);
      bot.ammo = drop.ammo;
      bot.reserve = drop.reserve;
      bot.reloadTime = 0;
    }
  }
}
