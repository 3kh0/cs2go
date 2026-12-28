import { defaultAgent, selectedAgentId } from "./agent-roster";
import { loadCosmetics, rarities } from "./cosmetic-menu";
import { gloveChoices } from "./gloves";
import { defaultMusicKitId, loadMusicKits, musicKitStorageKey } from "./music-kits";
import type { AgentTeam } from "./soldier";

export type CosmeticKind = "agents" | "gloves" | "music";
/** Only gloves have a wear and pattern. */
export type Cosmetic = { kind: CosmeticKind; id: string; wear: number; seed: number };
/** `adopted` was worn but not owned: from before the store, or from Steam at sign-out. */
export type OwnedCosmetic = Cosmetic & { at: number; adopted?: boolean };
export type SteamCosmetic = Cosmetic & { asset: string };
export type CosmeticInfo = {
  name: string;
  detail: string;
  image: string;
  color: string;
  teams: AgentTeam[];
  isDefault: boolean;
  collection?: string;
};

const storageKey = "cs2go-cosmetics-v1";
const teams = ["ct", "t"] as const;
export const sameCosmetic = (a: Cosmetic, b: Cosmetic) =>
  a.kind === b.kind &&
  a.id === b.id &&
  (a.kind !== "gloves" || (a.wear === b.wear && a.seed === b.seed));

export function parseCosmetics(text: string | null): OwnedCosmetic[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text ?? "[]");
  } catch {
    return [];
  }
  return (Array.isArray(raw) ? (raw as OwnedCosmetic[]) : []).filter(
    (item) =>
      !!item &&
      ["agents", "gloves", "music"].includes(item.kind) &&
      typeof item.id === "string" &&
      !!item.id &&
      Number.isFinite(item.wear) &&
      item.wear >= 0 &&
      item.wear <= 1 &&
      Number.isInteger(item.seed) &&
      item.seed >= 0 &&
      item.seed <= 1000 &&
      Number.isFinite(item.at),
  );
}

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
/** The gloves, agents and music kit in use, without the defaults. */
function worn(): Cosmetic[] {
  const kit = read(musicKitStorageKey);
  return [
    ...teams
      .filter((team) => selectedAgentId(team) !== defaultAgent(team).id)
      .map((team) => ({ kind: "agents" as const, id: selectedAgentId(team), wear: 0, seed: 0 })),
    ...teams
      .filter((team) => gloveChoices[team].id)
      .map((team) => ({ kind: "gloves" as const, ...gloveChoices[team] })),
    ...(kit && kit !== defaultMusicKitId
      ? [{ kind: "music" as const, id: kit, wear: 0, seed: 0 }]
      : []),
  ];
}

const saved = read(storageKey);
let items = parseCosmetics(saved);
let steam: SteamCosmetic[] = [];
const save = () => {
  try {
    localStorage.setItem(storageKey, JSON.stringify(items));
  } catch {
    /* They last until the page closes. */
  }
};
function adopt(cosmetics: Cosmetic[]) {
  for (const { kind, id, wear, seed } of cosmetics) {
    const item = { kind, id, wear, seed };
    if (items.some((other) => sameCosmetic(other, item))) continue;
    addCosmetic(item, true);
  }
}
export function addCosmetic(item: Cosmetic, adopted = false) {
  const at = Math.max(Date.now(), ...items.map((other) => other.at + 1));
  items = [{ ...item, at, ...(adopted && { adopted }) }, ...items];
  save();
}
export const ownedCosmetics = (): readonly OwnedCosmetic[] => items;
export const steamCosmetics = (): readonly SteamCosmetic[] => steam;
export const ownsCosmetic = (kind: CosmeticKind, id: string) =>
  [...items, ...steam].some((item) => item.kind === kind && item.id === id);

/** What was equipped before there was a store; `owned` is what is kept elsewhere. */
export function adoptWorn(owned: Cosmetic[]) {
  if (saved !== null) return;
  adopt(worn().filter((item) => !owned.some((other) => sameCosmetic(other, item))));
  save();
}
/** Replaces what came from Steam; anything of it that is worn stays. */
export function setSteamCosmetics(next: SteamCosmetic[]) {
  const inUse = worn();
  const lost = steam.filter(
    (item) =>
      !next.some((other) => sameCosmetic(other, item)) &&
      inUse.some((other) => sameCosmetic(other, item)),
  );
  steam = next;
  items = items.filter(
    (item) => !item.adopted || !steam.some((other) => sameCosmetic(other, item)),
  );
  adopt(lost);
  save();
}

/** Names and pictures by kind and id. The default gloves share an id, so theirs end in the team. */
export async function loadCosmeticInfo() {
  const [agents, gloves, { kits, defaultKitId }] = await Promise.all([
    loadCosmetics("agents"),
    loadCosmetics("gloves"),
    loadMusicKits(),
  ]);
  const info = new Map<string, CosmeticInfo>();
  for (const [kind, list] of [
    ["agents", agents],
    ["gloves", gloves],
  ] as const)
    for (const item of list)
      info.set(`${kind}:${item.id || item.key}`, {
        name: item.type,
        detail: item.variant,
        image: item.image,
        color: rarities[item.rarity].color,
        teams: item.teams,
        isDefault: item.isDefault,
        collection: item.collection,
      });
  for (const kit of kits)
    info.set(`music:${kit.id}`, {
      name: "Music Kit",
      detail: kit.name,
      image: kit.image,
      color: rarities.rare.color,
      teams: [],
      isDefault: kit.id === defaultKitId,
    });
  return info;
}
