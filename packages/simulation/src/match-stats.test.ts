import { expect, test } from "vitest";
import { MatchStatsTracker } from "./match-stats";

test("damage is capped at the victim's health and a second attacker earns the assist", () => {
  const tracker = new MatchStatsTracker<object | "player">();
  const [mate, enemy] = [{}, {}];
  tracker.hit(mate, enemy, 60, false);
  tracker.hit("player", enemy, 120, false);
  tracker.kill("player", enemy, 2, true);
  expect(tracker.of("player")).toMatchObject({ damage: 40, headshots: 1, firstKills: 1 });
  expect(tracker.of(mate)).toMatchObject({ damage: 60, assists: 1 });
  // a respawned victim starts from full health
  tracker.hit("player", enemy, 100, true);
  expect(tracker.of("player")).toMatchObject({ damage: 140, utilityDamage: 100 });
});
