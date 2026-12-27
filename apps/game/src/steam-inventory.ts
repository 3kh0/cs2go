import type { AgentDefinition } from "./agent-roster";
import { caseKeys, weaponCases, type SteamContainer } from "./cases";
import type { GloveDefinition } from "./gloves";
import type { MusicKit } from "./music-kits";
import type { Skin, SkinChoice } from "./skins";
import type { AgentTeam } from "./soldier";
import { isKnife, weapons } from "./physics";

export type SteamItem = {
  assetId: string;
  name: string;
  weaponName: string;
  finish: string;
  /** The skin or glove catalog id its certificate names. */
  catalogId?: string;
  wear: number | null;
  seed: number | null;
  image?: string;
  type?: string;
  rarity?: string;
  color?: string;
};

const normalize = (name: string) =>
  name.normalize("NFKC").replace(/[™★]/g, "").trim().toLowerCase();
export function matchSteamSkin(item: SteamItem, catalog: Skin[]) {
  const weapon = weapons.findIndex((w) => normalize(w.name) === normalize(item.weaponName));
  const skins = catalog.filter((skin) => skin.weapon === weapon);
  return (
    skins.find((skin) => skin.id === item.catalogId) ??
    skins.find((skin) => normalize(skin.name) === normalize(item.finish))
  );
}

export function steamChoice(item: SteamItem, skin: { id: string }): SkinChoice | null {
  if (
    typeof item.wear !== "number" ||
    !Number.isFinite(item.wear) ||
    item.wear < 0 ||
    item.wear > 1 ||
    typeof item.seed !== "number" ||
    !Number.isInteger(item.seed) ||
    item.seed < 0 ||
    item.seed > 1000
  )
    return null;
  return { id: skin.id, wear: item.wear, seed: item.seed };
}

export type SteamCatalogs = {
  skins: Skin[];
  gloves: GloveDefinition[];
  agents: AgentDefinition[];
  kits: MusicKit[];
};
export type SteamCosmetic = { image: string; name: string; detail: string; color: string } & (
  | { kind: "gloves"; choice: SkinChoice }
  | { kind: "agent"; id: string; team: AgentTeam }
  | { kind: "music"; id: string }
);
export type SteamMatch =
  | { kind: "skin"; weapon: number; choice: SkinChoice }
  | ({ kind: "container" } & Omit<SteamContainer, "asset">)
  | { kind: "cosmetic"; cosmetic: SteamCosmetic }
  /** A default weapon, which every inventory has. */
  | { kind: "stock" };

/** What a Steam item is in this game; undefined without a counterpart. */
export function translateSteamItem(
  item: SteamItem,
  { skins, gloves, agents, kits }: SteamCatalogs,
): SteamMatch | undefined {
  const named = <T extends { name: string }>(entries: readonly T[], name: string) =>
    entries.find((entry) => normalize(entry.name) === normalize(name));
  const container = named(weaponCases, item.name);
  if (container) return { kind: "container", type: "case", of: container.id };
  const key = named(caseKeys, item.name);
  if (key) return { kind: "container", type: "key", of: key.id };

  const weapon = weapons.findIndex((w) => normalize(w.name) === normalize(item.weaponName));
  if (weapon >= 0 && !item.finish)
    return isKnife(weapon)
      ? { kind: "skin", weapon, choice: { id: "", wear: 0.01, seed: 1 } }
      : { kind: "stock" };
  const skin = matchSteamSkin(item, skins);
  const finish = skin && steamChoice(item, skin);
  if (finish) return { kind: "skin", weapon, choice: finish };

  const color = item.color ?? "#b0c3d9";
  const [type, detail = ""] = item.name.replace(/ \([^()]*\)$/, "").split(" | ");
  const glove =
    gloves.find(({ id }) => id === item.catalogId) ?? named(gloves, `${type} | ${detail}`);
  const choice = glove && steamChoice(item, glove);
  if (choice)
    return {
      kind: "cosmetic",
      cosmetic: { kind: "gloves", choice, image: glove.image, name: type, detail, color },
    };
  const listed = named(agents, item.name);
  // looks that share a model are equipped as the first of them
  const agent =
    listed && agents.find(({ team, model }) => team === listed.team && model === listed.model);
  if (agent)
    return {
      kind: "cosmetic",
      cosmetic: {
        kind: "agent",
        id: agent.id,
        team: agent.team,
        image: agent.image ?? "",
        name: type,
        detail,
        color,
      },
    };
  const kit = /music kit$/i.test(type) && named(kits, detail);
  if (kit)
    return {
      kind: "cosmetic",
      cosmetic: {
        kind: "music",
        id: kit.id,
        image: kit.image,
        name: "Music Kit",
        detail: kit.name,
        color,
      },
    };
}
