import { expect, test } from "vitest";
import data from "./data/bot-profiles.json" with { type: "json" };
import {
  botDifficulty,
  createAimFocus,
  pickBotProfile,
  preferredWeapons,
  updateAimFocus,
  type BotProfile,
} from "./bot-profile";

const profile = (name: string) => data.profiles.find((entry) => entry.name === name) as BotProfile;

test("profiles inherit Default, then each template in order, then their own fields", () => {
  expect(profile("Muhlik")).toMatchObject({
    skill: 1,
    reactionTime: 0.05,
    attackDelay: 0,
    aimFocusOffsetScale: 0.05,
    difficulty: ["expert"],
    weaponPreference: ["m4a1", "ak47", "famas", "galilar", "mp7"],
  });
  const normal = data.profiles.filter((entry) => entry.templates[0] === "Normal");
  expect(normal.length).toBeGreaterThan(0);
  for (const entry of normal)
    expect(entry).toMatchObject({ skill: 0.5, reactionTime: 0.6, attackDelay: 0.8 });
});

test("each mode uses its gamemode cfg bot_difficulty", () => {
  expect(botDifficulty("casual")).toBe("normal");
  expect(botDifficulty("competitive")).toBe("hard");
  expect(botDifficulty("deathmatch")).toBe("hard");
});

test("picks unused profiles of the difficulty before reusing one", () => {
  const taken = new Set<string>();
  const count = data.profiles.filter((entry) => entry.difficulty.includes("hard")).length;
  let seed = 1;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let i = 0; i < count; i++) {
    const picked = pickBotProfile("hard", "t", taken, random);
    expect(picked.difficulty).toContain("hard");
    expect(taken.has(picked.name)).toBe(false);
    taken.add(picked.name);
  }
  expect(pickBotProfile("hard", "t", taken, random).difficulty).toContain("hard");
});

test("weapon preferences map to weapon ids in order", () => {
  expect(preferredWeapons(profile("Muhlik"))).toEqual([9, 0, 19, 20, 27]);
});

test("aim focus follows CCSBot::PickNewAimSpot", () => {
  const easy = {
    ...profile("Muhlik"),
    aimFocusDecay: 0.5,
    aimFocusOffsetScale: 0.5,
    aimFocusInterval: 1,
  };
  const state = createAimFocus();
  const half = () => 0.5;
  // focus = min(60, offset) * scale, radius = random * focus
  expect(updateAimFocus(state, easy, 90, 0, half)[0]).toBeCloseTo(-15);
  expect(state.focus).toBe(30);
  expect(state.next).toBe(1);
  expect(updateAimFocus(state, easy, 0, 0.5, half)[0]).toBeCloseTo(-15);
  // decays by AimFocusDecay per second of the previous interval
  updateAimFocus(state, easy, 0, 1, half);
  expect(state.focus).toBeCloseTo(15);
  updateAimFocus(state, easy, 50, 2, half);
  expect(state.focus).toBe(25);
});
