import { expect, test } from "vitest";
import { neutralInput } from "@cs2go/protocol";
import { createMatch, createPlayer, joinMatch, stepMatch, STEP } from "./match";
import { movePlayer } from "./movement";
import { fallDamage, SOURCE_UNIT } from "./physics";
import { testMap } from "./test-map";

function apex(player: ReturnType<typeof createPlayer>, map: ReturnType<typeof testMap>) {
  const floor = player.y;
  let top = floor;
  movePlayer(player, { ...neutralInput(), jump: true }, STEP, map);
  while (!player.grounded) {
    movePlayer(player, neutralInput(), STEP, map);
    top = Math.max(top, player.y);
  }
  return (top - floor) / SOURCE_UNIT;
}

test("an immediate second jump is lower until stamina recovers", () => {
  const map = testMap();
  const player = createPlayer("jumper", "Jumper", "t");
  const first = apex(player, map);
  const second = apex(player, map);
  expect(first).toBeCloseTo(57, 0);
  expect(second).toBeLessThan(first * 0.85);
  for (let tick = 0; tick < 128; tick++) movePlayer(player, neutralInput(), STEP, map);
  expect(player.stamina).toBe(0);
  expect(apex(player, map)).toBeCloseTo(first, 3);
});

test("landing faster than 580 units per second deals world damage that armor does not absorb", () => {
  expect(fallDamage(580 * SOURCE_UNIT)).toBe(0);
  expect(fallDamage(1000 * SOURCE_UNIT)).toBeCloseTo(100);
  const match = createMatch("casual", testMap());
  const player = createPlayer("faller", "Faller", "t");
  joinMatch(match, player);
  match.state.phase = "live";
  match.state.remaining = 100;
  Object.assign(player, { y: 400 * SOURCE_UNIT, grounded: false, vertical: 0, armor: 100 });
  const events = [];
  for (let tick = 0; tick < 256 && !player.grounded; tick++)
    events.push(...stepMatch(match, new Map([[player.id, neutralInput()]])));
  // about 800 u/s after a 400-unit drop
  expect(player.health).toBeLessThan(100);
  expect(player.health).toBeGreaterThan(40);
  expect(player.armor).toBe(100);
  expect(events.some((event) => event.kind === "kill")).toBe(false);
});
