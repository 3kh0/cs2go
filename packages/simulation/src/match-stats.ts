import type { MatchStats } from "@cs2go/protocol";
import { isKnife, weapons, weaponSlot } from "./physics";

const ASSIST_DAMAGE = 40;
const emptyStats = (): MatchStats => ({
  rounds: 0,
  damage: 0,
  utilityDamage: 0,
  assists: 0,
  headshots: 0,
  firstKills: 0,
  sniperKills: 0,
  pistolKills: 0,
  knifeKills: 0,
  roundsSurvived: 0,
});

export class MatchStatsTracker<Actor> {
  private stats = new Map<Actor, MatchStats>();
  private taken = new Map<Actor, Map<Actor, number>>();
  private firstKill = true;
  reset() {
    this.stats.clear();
    this.startRound();
  }
  startRound() {
    this.taken.clear();
    this.firstKill = true;
  }
  endRound(players: Iterable<{ actor: Actor; alive: boolean }>) {
    for (const { actor, alive } of players) {
      const stats = this.of(actor);
      stats.rounds++;
      if (alive) stats.roundsSurvived++;
    }
  }
  spawn(actor: Actor) {
    this.taken.delete(actor);
  }
  remove(actor: Actor) {
    this.stats.delete(actor);
    this.taken.delete(actor);
    for (const sources of this.taken.values()) sources.delete(actor);
  }
  of(actor: Actor) {
    let stats = this.stats.get(actor);
    if (!stats) this.stats.set(actor, (stats = emptyStats()));
    return stats;
  }
  hit(attacker: Actor, victim: Actor, damage: number, utility: boolean) {
    let sources = this.taken.get(victim);
    if (!sources) this.taken.set(victim, (sources = new Map()));
    let lost = 0;
    for (const amount of sources.values()) lost += amount;
    // overkill does not count toward ADR
    const amount = Math.max(0, Math.min(damage, 100 - lost));
    if (!amount) return;
    sources.set(attacker, (sources.get(attacker) ?? 0) + amount);
    const stats = this.of(attacker);
    stats.damage += amount;
    if (utility) stats.utilityDamage += amount;
  }
  kill(killer: Actor, victim: Actor, weapon: number, headshot: boolean) {
    const stats = this.of(killer);
    if (headshot) stats.headshots++;
    if (this.firstKill) stats.firstKills++;
    this.firstKill = false;
    if (weapon >= 0) {
      if (isKnife(weapon)) stats.knifeKills++;
      else if (weaponSlot(weapon) === 2) stats.pistolKills++;
      else if (weapons[weapon].zoomLevels > 1) stats.sniperKills++;
    }
    let assister: Actor | undefined;
    let most = ASSIST_DAMAGE;
    for (const [actor, damage] of this.taken.get(victim) ?? [])
      if (actor !== killer && damage > most) {
        assister = actor;
        most = damage;
      }
    if (assister !== undefined) this.of(assister).assists++;
    this.taken.delete(victim);
  }
}
