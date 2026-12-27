import modes from "./data/game-modes.json";
import defaults from "./data/convars.json";
import equipment from "./data/equipment-prices.json";
import { weapons } from "./physics";
export type MatchMode = "casual" | "competitive" | "deathmatch";
export type Team = "ct" | "t";
export type RoundReason = "elimination" | "bomb" | "defuse" | "timeout";
const cfg = modes.modes;
// a cfg that omits a convar leaves the engine default
function cvar(mode: MatchMode, name: string) {
  const value =
    (cfg[mode] as Record<string, unknown>)[name] ??
    (defaults.convars as Record<string, unknown>)[name];
  if (typeof value !== "number")
    throw new Error(`${name} missing from gamemode_${mode}.cfg and convar defaults`);
  return value;
}
function modeRules(mode: MatchMode, teamSize: number, maxRounds = cvar(mode, "mp_maxrounds")) {
  const roundMinutes = cvar(mode, "mp_roundtime_defuse") || cvar(mode, "mp_roundtime");
  const zeusLimit = cvar(mode, "mp_weapons_allow_zeus");
  return {
    startMoney: cvar(mode, "mp_startmoney"),
    maxMoney: cvar(mode, "mp_maxmoney"),
    freeArmor: cvar(mode, "mp_free_armor") > 0,
    freeKit: cvar(mode, "mp_defuser_allocation") === 2,
    freezeTime: cvar(mode, "mp_freezetime"),
    buyTime: cvar(mode, "mp_buytime"),
    roundTime: roundMinutes * 60,
    roundEndTime: cvar(mode, "mp_round_restart_delay"),
    bombTimer: cvar(mode, "mp_c4timer"),
    botDifficulty: cvar(mode, "bot_difficulty"),
    botEcoLimit: cvar(mode, "bot_eco_limit"),
    teamSize,
    plantReward: cvar(mode, "cash_player_bomb_planted"),
    defuseReward: cvar(mode, "cash_player_bomb_defused"),
    teamKillPenalty: cvar(mode, "cash_player_killed_teammate"),
    startingLossLevel: cvar(mode, "mp_starting_losses"),
    maxRounds,
    killDefault: cvar(mode, "cash_player_killed_enemy_default"),
    killFactor: cvar(mode, "cash_player_killed_enemy_factor"),
    winElimination: cvar(mode, "cash_team_elimination_bomb_map"),
    winBomb: cvar(mode, "cash_team_terrorist_win_bomb"),
    winDefuse: cvar(mode, "cash_team_win_by_defusing_bomb"),
    winTimeout: cvar(mode, "cash_team_win_by_time_running_out_bomb"),
    lossBonus: cvar(mode, "cash_team_loser_bonus"),
    lossBonusStep: cvar(mode, "cash_team_loser_bonus_consecutive_rounds"),
    plantedButDefused: cvar(mode, "cash_team_planted_bomb_but_defused"),
    friendlyFireBullets: cvar(mode, "ff_damage_reduction_bullets"),
    friendlyFireOther: cvar(mode, "ff_damage_reduction_other"),
    grenadeLimit: cvar(mode, "ammo_grenade_limit_total"),
    flashLimit: cvar(mode, "ammo_grenade_limit_flashbang"),
    /** Zeus purchases a player may make in a round. */
    zeusLimit: zeusLimit < 0 ? Infinity : zeusLimit,
    respawnImmunity: Math.max(0, cvar(mode, "mp_respawn_immunitytime")),
    spectatorFreezeTime: cvar(mode, "spec_freeze_time"),
  };
}
const rules = {
  casual: modeRules("casual", 10),
  competitive: modeRules("competitive", 5),
  // free-for-all deathmatch: the single "round" is the match clock
  deathmatch: modeRules("deathmatch", 10, 1),
};
export function rulesFor(mode: MatchMode) {
  return rules[mode];
}
export function weaponPrice(id: number) {
  return weapons[id]?.price ?? Infinity;
}
export function killReward(id: number, mode: MatchMode) {
  const { killDefault, killFactor } = rules[mode];
  return (weapons[id]?.killAward ?? killDefault) * killFactor;
}
export function weaponAvailable(id: number, team: Team) {
  const weapon = weapons[id];
  return !!weapon && (weapon.team === "both" || weapon.team === team);
}
const { item_kevlar: kevlar, item_assaultsuit: suit, item_defuser: kit } = equipment.prices;
// cs:go sdk GetWeaponPrice: the suit costs its price less kevlar over a full vest; with a helmet, only kevlar
export function equipmentPrice(kind: "vest" | "helmet" | "kit", armor: number, helmet: boolean) {
  if (kind === "kit") return kit;
  if (kind === "vest") return armor >= 100 ? 0 : kevlar;
  return helmet ? (armor >= 100 ? 0 : kevlar) : armor >= 100 ? suit - kevlar : suit;
}
export function addMoney(balance: number, amount: number, mode: MatchMode) {
  return Math.max(0, Math.min(rules[mode].maxMoney, balance + amount));
}
/** Call once after paying this round. Winning reduces accumulated loss level by one. */
export function nextLossLevel(level: number, won: boolean) {
  return Math.max(0, Math.min(4, level + (won ? -1 : 1)));
}
/** lossLevel is the counter entering this round; planted is true only for T.
 * The caller suppresses timeout loss income for a surviving terrorist. */
export function roundReward(
  mode: MatchMode,
  won: boolean,
  reason: RoundReason,
  lossLevel: number,
  planted: boolean,
) {
  const r = rules[mode];
  if (won)
    return reason === "bomb"
      ? r.winBomb
      : reason === "defuse"
        ? r.winDefuse
        : reason === "timeout"
          ? r.winTimeout
          : r.winElimination;
  return (
    r.lossBonus +
    Math.max(0, Math.min(4, lossLevel)) * r.lossBonusStep +
    (planted && reason === "defuse" ? r.plantedButDefused : 0)
  );
}
