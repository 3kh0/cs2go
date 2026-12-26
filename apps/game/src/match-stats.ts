import type { MatchStats } from "@cs2go/protocol";
import data from "./data/accolades.json";

export type MatchTotals = {
  kills: number;
  deaths: number;
  assists: number;
  mvps: number;
  score: number;
  adr: number;
  hsp: number;
  stats: MatchStats;
};
type Accolade = keyof typeof data.accolades;
const value: Record<Accolade, (row: MatchTotals) => number> = {
  kills: (row) => row.kills,
  adr: (row) => row.adr,
  headshotkills: (row) => row.stats.headshots,
  hsp: (row) => (row.kills >= 5 ? row.hsp : 0),
  mvps: (row) => row.mvps,
  firstkills: (row) => row.stats.firstKills,
  utilitydamage: (row) => row.stats.utilityDamage,
  assists: (row) => row.assists,
  sniperkills: (row) => row.stats.sniperKills,
  pistolkills: (row) => row.stats.pistolKills,
  knifekills: (row) => row.stats.knifeKills,
  roundssurvived: (row) => row.stats.roundsSurvived,
  score: (row) => row.score,
  deaths: (row) => row.deaths,
};
/**
 * One title per shown player, ranked against everyone in the match. CS2 picks them on its servers
 * with rules it does not ship, so this order is our own.
 */
export function awardAccolades(shown: MatchTotals[], everyone: MatchTotals[]) {
  const used = new Set<string>();
  return shown.map((row, index) => {
    for (const place of [0, 1])
      for (const key of Object.keys(value) as Accolade[]) {
        const own = value[key](row);
        if (used.has(key + place) || own <= 0) continue;
        if (everyone.filter((other) => value[key](other) > own).length !== place) continue;
        used.add(key + place);
        const text: { first: string[]; second: string[]; suffix?: string } = data.accolades[key];
        const [title, description] = place ? text.second : text.first;
        return { title, detail: `${description} ${Math.floor(own)}${text.suffix ?? ""}` };
      }
    return { title: data.participation[index % data.participation.length], detail: "" };
  });
}
