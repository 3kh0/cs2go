import { defaultAgent, savedAgentIds, selectedAgentId } from "./agent-roster";
import { loadCosmetics, rarities } from "./cosmetic-menu";
import { gloveChoices, savedGloves } from "./gloves";
import { defaultMusicKitId, loadMusicKits, musicKitStorageKey } from "./music-kits";
import { SharedList } from "./shared-storage";
import type { AgentTeam } from "./soldier";

export type CosmeticKind = "agents" | "gloves" | "music";
/** Only gloves have a wear and pattern. */
export type Cosmetic = { kind: CosmeticKind; id: string; wear: number; seed: number };
/** `adopted` was worn but not owned: from before the store, or from Steam at sign-out. */
export type OwnedCosmetic = Cosmetic & { at: number; adopted?: boolean };
export type SteamCosmetic = Cosmetic & { asset: string };
export type CosmeticInfo = {
  /** What wearing it selects; empty for default gloves. */
  id: string;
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
function worn(
  agents = { ct: selectedAgentId("ct"), t: selectedAgentId("t") },
  gloves = gloveChoices,
): Cosmetic[] {
  const kit = read(musicKitStorageKey);
  return [
    ...teams
      .filter((team) => agents[team] !== defaultAgent(team).id)
      .map((team) => ({ kind: "agents" as const, id: agents[team], wear: 0, seed: 0 })),
    ...teams
      .filter((team) => gloves[team].id)
      .map((team) => ({ kind: "gloves" as const, ...gloves[team] })),
    ...(kit && kit !== defaultMusicKitId
      ? [{ kind: "music" as const, id: kit, wear: 0, seed: 0 }]
      : []),
  ];
}

const saved = read(storageKey);
const list = new SharedList(storageKey, parseCosmetics, true);
let steam: SteamCosmetic[] = [];
function adopt(cosmetics: Cosmetic[]) {
  for (const { kind, id, wear, seed } of cosmetics) {
    const item = { kind, id, wear, seed };
    if (list.read().some((other) => sameCosmetic(other, item))) continue;
    addCosmetic(item, true);
  }
}
export function addCosmetic(item: Cosmetic, adopted = false) {
  const items = list.read();
  const at = Math.max(Date.now(), ...items.map((other) => other.at + 1));
  list.write([{ ...item, at, ...(adopted && { adopted }) }, ...items]);
}
export const ownedCosmetics = (): readonly OwnedCosmetic[] => list.read();
export const steamCosmetics = (): readonly SteamCosmetic[] => steam;
export const ownsCosmetic = (kind: CosmeticKind, id: string) =>
  [...list.read(), ...steam].some((item) => item.kind === kind && item.id === id);

/** What was equipped before there was a store; `owned` is what is kept elsewhere. */
export function adoptWorn(owned: Cosmetic[]) {
  if (saved !== null) return;
  adopt(worn().filter((item) => !owned.some((other) => sameCosmetic(other, item))));
  list.write(list.read());
}
/** Replaces what came from Steam; anything of it that is worn stays. */
export function setSteamCosmetics(next: SteamCosmetic[]) {
  const inUse = [...worn(), ...worn(savedAgentIds(), savedGloves())];
  const lost = steam.filter(
    (item) =>
      !next.some((other) => sameCosmetic(other, item)) &&
      inUse.some((other) => sameCosmetic(other, item)),
  );
  steam = next;
  list.write(
    list
      .read()
      .filter((item) => !item.adopted || !steam.some((other) => sameCosmetic(other, item))),
  );
  adopt(lost);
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
      for (const id of item.agentIds ?? [item.id || item.key])
        info.set(`${kind}:${id}`, {
          id: item.id,
          name: item.type,
          detail: item.variant,
          image: item.image,
          color: rarities[item.rarity].color,
          teams: item.teams,
          isDefault: item.isDefault && id === (item.id || item.key),
          collection: item.collection,
        });
  for (const kit of kits)
    info.set(`music:${kit.id}`, {
      id: kit.id,
      name: "Music Kit",
      detail: kit.name,
      image: kit.image,
      color: rarities.rare.color,
      teams: [],
      isDefault: kit.id === defaultKitId,
    });
  return info;
}
