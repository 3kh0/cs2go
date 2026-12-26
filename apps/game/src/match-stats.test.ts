import { MatchStatsTracker } from "@cs2go/simulation/match-stats";
import { expect, test } from "vitest";
import { awardAccolades, type MatchTotals } from "./match-stats";

test("each player gets one title and no title repeats", () => {
  const row = (kills: number): MatchTotals => ({
    kills,
    deaths: 0,
    assists: 0,
    mvps: 0,
    score: 0,
    adr: 0,
    hsp: 0,
    stats: new MatchStatsTracker<string>().of("player"),
  });
  const rows = [row(12), row(9), row(0)];
  expect(awardAccolades(rows, rows)).toEqual([
    { title: "The Executioner", detail: "Most kills: 12" },
    { title: "The Fragger", detail: "Kills: 9" },
    { title: "The Reservist", detail: "" },
  ]);
});
