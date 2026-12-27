import { expect, test } from "vitest";
import { matchesSearch, suggest } from "./inventory-search";

test("a suggestion's own name finds the item again", () => {
  expect(matchesSearch("\u2605 Bayonet Doppler", "\u2605 Bayonet | Doppler")).toBe(true);
  expect(matchesSearch("AK-47 Case Hardened", "case ak")).toBe(true);
  expect(matchesSearch("AK-47 Case Hardened", "fever case")).toBe(false);
  expect(matchesSearch("AK-47", "  ")).toBe(true);
});

test("suggestions take one good item of each kind and fill up with the rest", () => {
  const kinds = ["KNIFE", "CONTAINER", "SNIPER RIFLE", "SUBMACHINE GUN", "SHOTGUN", "SIDEARM"];
  const items = kinds.flatMap((kind) =>
    Array.from({ length: 9 }, (_, rank) => ({ name: `${kind} ${rank}`, kind, rank })),
  );
  const picks = suggest(items, Array(7).fill(0.99));
  expect(picks.slice(0, 6).map(({ name }) => name)).toEqual(kinds.map((kind) => `${kind} 4`));
  expect(new Set(picks).size).toBe(7);
  expect(suggest(items.slice(0, 2), Array(7).fill(0))).toHaveLength(2);
  expect(suggest([...items.slice(0, 1), ...items.slice(0, 1)], Array(7).fill(0))).toHaveLength(1);
});
