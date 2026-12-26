import { expect, test } from "vitest";
import { createMatch, createPlayer, endRound, joinMatch } from "./match";
import { damagePlayer } from "./combat";
import { testMap } from "./test-map";

function exchange() {
  const match = createMatch("competitive", testMap());
  const shooter = createPlayer("s", "Shooter", "ct");
  const victim = createPlayer("v", "Victim", "t");
  joinMatch(match, shooter);
  joinMatch(match, victim);
  victim.health = 100;
  victim.armor = 100;
  return { match, shooter, victim };
}

test("authoritative damage reports integer post-armor damage on nonlethal and lethal hits", () => {
  const { match, shooter, victim } = exchange();
  expect(damagePlayer(match, shooter, victim, 57.9, false, 0, 1)).toEqual([
    { kind: "hurt", attacker: "s", victim: "v", damage: 28 },
  ]);
  expect(victim.health).toBe(72);
  victim.health = 10;
  const lethal = damagePlayer(match, shooter, victim, 80, false, 0, 1);
  expect(lethal[0]).toEqual({ kind: "hurt", attacker: "s", victim: "v", damage: 40 });
  expect(lethal[1]).toMatchObject({ kind: "kill", killer: "s", victim: "v" });
  expect(victim.health).toBe(0);
  expect(damagePlayer(match, shooter, victim, 80, false, 0, 1)).toEqual([]);
});

test("self and zero damage do not create a misleading opponent hit", () => {
  const { match, shooter, victim } = exchange();
  expect(damagePlayer(match, shooter, victim, 0, false, 0)).toEqual([]);
  expect(damagePlayer(match, victim, victim, 10, false, 0)).toEqual([]);
});

test("match totals travel with each player and ignore team damage", () => {
  const { match, shooter, victim } = exchange();
  const mate = createPlayer("m", "Mate", "ct");
  joinMatch(match, mate);
  mate.health = 100;
  victim.armor = 0;
  damagePlayer(match, mate, victim, 60, false, 0, 1);
  damagePlayer(match, shooter, victim, 90, true, 0, 1);
  expect(mate.stats).toMatchObject({ damage: 60, assists: 1 });
  expect(shooter.stats).toMatchObject({ damage: 40, headshots: 1, firstKills: 1 });
  damagePlayer(match, shooter, mate, 50, false, 0, 1);
  expect(shooter.stats!.damage).toBe(40);
  match.state.phase = "live";
  endRound(match, "ct", "elimination");
  expect(shooter.stats).toMatchObject({ rounds: 1, roundsSurvived: 1 });
  expect(victim.stats).toMatchObject({ rounds: 1, roundsSurvived: 0 });
});
