# Gameplay simulation and data

`packages/simulation/src/` holds the movement, combat, utility, C4 and round rules shared by offline play and the authoritative server. Its inputs in `src/data/` are pinned snapshots, not a claim of parity with later CS2 patches; each JSON records its source URLs, commit and SHA-256 hashes.

## Shipped inputs

`weapon-stats.json`, `accuracy.json`, `recoil.json` and `utility.json` come from [GameTracking-CS2 revision 5278de99318192d682ec7f0e1cc3ea9449f10c6e](https://github.com/SteamTracking/GameTracking-CS2/tree/5278de99318192d682ec7f0e1cc3ea9449f10c6e) (October 11, 2026): `weapons.vdata`, the competitive and casual configs, item definitions and the convar dump. These are shipped data, not CS2 engine code. The importers were removed from the tree; recover them with `git show 98ab4b7:scripts/<name>`:

```sh
python3 scripts/import-weapon-stats.py
python3 scripts/import-accuracy-data.py
python3 scripts/import-recoil-data.py
python3 scripts/import-utility-data.py
bun run format
```

They need curl. Review changed inputs deliberately rather than following upstream HEAD. Inventory IDs 0-36 stay stable, the extra knives append at 37-55 and the Zeus x27 is 56; use `isKnife` and `weaponSlot`, not numeric ranges.

The Zeus is `ZEUS` in `physics.ts`, with its numbers in `data/zeus.json` from CS2 1.42.0.2. It costs $200, reaches 120 units, holds one shot and charges for 30 seconds after it, also while holstered. It has a place of its own beside the knife, is for sale to both teams without a loadout slot, and a dropped one keeps its charge time. `mp_weapons_allow_zeus` limits purchases per round to 5 in competitive and 2 in casual. A new round charges it. Buying or picking one up does not switch to it, which is an assumption about CS2. Bots do not use it.

Magazine-fed guns discard the remaining rounds on reload and spend one spare magazine; the HUD shows reserve as bullets. The Nova, XM1014 and Sawed-Off load single shells; the MAG-7 uses magazines. Reload readiness and deployment use the shipped seconds independently of cosmetic playback. Ammo transfers at the imported reload markers. Burst spacing and zoom durations come from the weapon data.

## Game modes

`data/game-modes.json` holds every convar that `cfg/gamemode_competitive.cfg`, `gamemode_casual.cfg` and `gamemode_deathmatch.cfg` set in CS2 1.42.0.1 (depot 2347770, manifest `1194238290806285559`), with each file's SHA-256. Competitive layers `gamemode_competitive_tmm.cfg` over the base file, as official matchmaking does, which raises its freeze time from 15 to 20 seconds. `economy.ts` reads money limits, freeze, buy and round times, round counts, win and loss rewards, plant and defuse rewards, kill awards (the weapon's `m_nKillAward` times `cash_player_killed_enemy_factor`), the team-kill penalty, friendly fire, grenade carry limits, free armor and kits, and deathmatch spawn protection from it.

A dead player drops every grenade they carry, because the competitive and casual files both set `mp_death_drop_grenade` to 3, which CS2's convar help describes as all grenades. A convar dump of the CS2 server lists 2 as that setting's maximum, so whether CS2 applies the 3 is unverified. How the grenades spread around the body is our own choice. Deathmatch sets it to 0.

The cfgs do not set competitive and deathmatch `mp_round_restart_delay` or casual `mp_starting_losses`; those use the convar defaults, 7 seconds and 0. Team sizes, the four-step cap on the loss bonus and the rule that surviving Terrorists earn nothing on a timeout loss are engine behavior. `cash_team_bonus_shorthanded` (1000 in competitive) is not implemented.

To regenerate, download the cfgs with `DepotDownloader -app 730 -depot 2347770 -manifest <id> -filelist <list>`, where the list holds `regex:game/csgo/cfg/.*`. Read each layer in order: every line outside a `//` comment is a convar name and value, later layers override earlier ones, and numeric values are stored as numbers. Record each file's SHA-256 and the manifest.

## Convar defaults

`data/convars.json` holds the defaults of the engine convars the simulation reads, taken from the `DumpSource2/convars.txt` of [GameTracking-CS2 revision bc3f7a3218fa441ee1daf0e1f041a897c8aaf02d](https://github.com/SteamTracking/GameTracking-CS2/tree/bc3f7a3218fa441ee1daf0e1f041a897c8aaf02d), which matches CS2 build 2000951 (1.42.0.1). Spot checks against the float constants that `libserver.so` from depot 2347773 passes when registering `sv_jump_impulse`, `sv_accelerate`, `sv_friction`, `sv_ladder_scale_speed`, `sv_staminamax`, `sv_timebetweenducks` and `sv_falldamage_scale` agree with the dump. `physics.ts` reads acceleration, friction, stop speed, gravity, jump impulse, step height, the ladder speed scale, the duck interval and the stamina and fall damage settings from it; `economy.ts` falls back to it when a mode cfg omits a convar, which is how the bomb timer (`mp_c4timer`, 40 seconds), `mp_round_restart_delay` and `mp_starting_losses` are set.

To regenerate, download that revision's `convars.txt`, take each listed name's first value, store numbers as numbers and record the file's SHA-256.

## Equipment and tagging data

`data/equipment-prices.json` holds the `in game price` of `item_kevlar` (650), `item_assaultsuit` (1000) and `item_defuser` (400) from `scripts/items/items_game.txt`, and `data/tagging.json` each weapon's `m_flFlinchVelocityModifierLarge` and `m_flFlinchVelocityModifierSmall` from `scripts/weapons.vdata_c` with its `_base` chain applied, both from CS2 1.42.0.1 (depot 2347770, manifest `1194238290806285559`) with the files' SHA-256 hashes. Firearms map to `weapon_<slug>`, every knife to `weapon_knife` and the HE to `weapon_hegrenade`.

## Bot profiles

`data/bot-profiles.json` holds the 147 named personalities in CS2 1.42.0.1's `botprofile.db` with the file's SHA-256, each resolved the way `BotProfile::Inherit` in the cstrike15 source (commit f82112a) does it: `Default`, then each template in the name's `+` list in order, then the entry's own lines. Skill, aggression and teamwork are divided by 100. A block's `WeaponPreference` lines replace the inherited list, and `Difficulty` replaces the inherited flags. `bot-profile.ts` uses it as follows.

- `botDifficulty(mode)` maps the mode cfg's `bot_difficulty` (casual 1, competitive and deathmatch 2) to easy, normal, hard or expert, the order of the convar's help text.
- `pickBotProfile` picks at random among the unused profiles of that difficulty, as `BotProfileManager::GetRandomProfile` does. CS2 refuses to add a bot once every profile is taken; this code reuses one instead.
- A bot recognizes a new target after its `ReactionTime` and fires only once `AttackDelay` has also passed, as `CCSBot::FireWeaponAtEnemy` requires.
- `updateAimFocus` ports `CCSBot::PickNewAimSpot`. Every `AimfocusInterval` seconds, randomized by a factor of 0.8 to 1.2, the focus decays by `AimFocusDecay` raised to the previous interval, grows to at least `min(60, offset) * AimFocusOffsetScale` degrees, and the aim error becomes a random point within that radius. `AimFocusInitial` is parsed but never read by that source, so it is unused here too.
- Bots buy the first available, affordable `WeaponPreference`, then armor, and skip buying with less money than `bot_eco_limit` (2000), the order of the CS:GO bot buy state.

The look-angle spring constants, the per-part target choice and the `bot_autodifficulty_threshold_*` adjustment are not ported. Whether CS2 still runs this CS:GO code unchanged is a guess, since only the profile file and convars ship with the game.

## Surface properties

`data/surface-properties.json` resolves all 164 surface properties in CS2 1.42.0.1 (depot 2347770, manifest `1194238290806285559`): each one's base from `surfaceproperties/surfaceproperties.vsurf` (`m_baseNameHash`, with `default` under any root) and its game material letter and `bulletPenetrationDistanceModifier`/`bulletPenetrationDamageModifier` from `scripts/surfaceproperties_game.txt`, inherited down the base chain. The file records both inputs' SHA-256 hashes. Map collision, doors and breakables pass their native `SurfaceProperty` name to the bullet solver, compared without regard to case; meshes without one, and names the file lacks, use `default`. Players are `flesh`.

To regenerate, decompile both files from `pak01_dir.vpk` with Source2Viewer CLI (`-f surfaceproperties/surfaceproperties.vsurf_c -d` and `-f scripts/surfaceproperties_game.txt_c -d`), map each name hash to its name, walk every surface's base chain from `default` down, and keep the three game keys.

## Third-person animation

`character-air.ts` follows the `InAir` state of CS2 1.42.0.1's `animation/graphs/worldmodel/worldmodel_locomotion.vnmgraph` (with its rifle, pistol and knife overrides) and the `BodyAdditives` jump states of `worldmodel.vnmgraph`; `character-actions.ts` takes its blend times from that graph's `Weapon Shoot` layer and from `worldmodel_gun.vnmgraph`. The browser rig and the server's hitbox evaluator run the same code, and the server replicates the state in each player's `animation` clock (`air`, `fall`, `land`, `height`, `spring`, `cut`).

- Leaving the ground blends into the air state over 0.1 s after a jump and 0.3 s after walking off a ledge. A jump plays the jump blend space (stand, n, e, s and w at 225 units/s standing and 96 crouched, mixed by crouch amount) once at clip rate, 0.4 s, then cuts to the in-air state.
- The in-air state mixes the in-air blend space, looping at half speed, with held poses of the same clips. Height above the floor in inches passes through the graph's linear curve (10 to 0, 40 to 50) and a 5 Hz spring with damping ratio 1 that starts at 50; at 50 only the loop plays, at 10 or below only the held poses. Held poses sample their clips at a normalized time from two more curves of height: 1 up to 5.8 inches, falling to 0 at 50, when standing, and a five-key spline when crouched.
- Landing blends back to locomotion over 0.05 s once the in-air state has run 0.3 s (its `MS_AIR_FINISHING` event) and over 0.2 s before that.
- The additive layer blends `jump_additive_start` in over 0.2 s at takeoff and holds its last frame, then crossfades to `jump_additive_land` over 0.2 s at touchdown. Rifles and pistols use the `_rifle` and `_pistol` variants, knives the plain clips, and crouch amounts of 0.5 or more the crouch clips. On the ground the layer turns off at once when the player is not idle, meaning faster than 5 units/s or in a shot, reload or draw.

Shots enter their additive layer at once, reloads blend in over 0.2 s and draws over 0.1 s, and each blends out over 0.2 s on its last frame once the clip ends.

Some of this is interpretation. The spring's integrator is engine code; this uses the exact critically damped solution with an angular frequency of 2 pi times 5, and I'm guessing that matches. Curves evaluate as cubic Hermite segments with their stored slopes. Height comes from the map's floor support within 50 inches below the feet. The transitions' bone masks and the additive layer's synchronized 0.2 s stand/crouch switch are not modeled (the stance is picked by threshold), the priority between the additive layer's `Off` and `JumpAdditiveLand` transitions is unknown (`Off` wins here), and the shoot layer is assumed to leave when its clip ends because its condition reads an action parameter the engine sets. Body pitch and yaw come from the graph's `Aim IK` node, whose algorithm is not in the content files, so third-person bodies do not aim up or down.

The clips are in `packages/assets/public/models/animations/air/air.glb`, whose `source.json` records each `.vnmclip_c` and export hash. Each was exported with `Source2Viewer-CLI -i pak01_dir.vpk --vpk_filepath <clip>.vnmclip_c --gltf_export_format glb` and its channels mapped by bone name onto the `locomotion/diagonal.glb` skeleton. `data/player-hitboxes.json` holds the same clips' hitbox bones in inches, appended after the existing data, with `additive` set on the bind-relative jump additives.

## Reference implementation

Where shipped data stops, behavior follows the leaked CS:GO source at [cstrike15_src f82112a](https://github.com/perilouswithadollarsign/cstrike15_src/tree/f82112a2388b841d72cb62ca48ab1846dfcc11c8). It is the closest available reference, not CS2's implementation, and every value below that cites it is an assumption about CS2.

- HE damage (`utility.ts`): `CCSGameRules::RadiusDamage` in `cs_gamerules.cpp` applies a Gaussian falloff with the grenade's range at three standard deviations, so the vdata's 99 damage at the center falls to about 32% at half of the 350-unit range and 1% at its edge. Line of sight to the body center gates it; the SDK instead scales by the fraction of the body visible.
- Blast armor (`cs_player.cpp`, `OnTakeDamage`): a grenade uses its own vdata armor ratio (HE 1.2), halved like a bullet's. Fire is `DMG_BURN`, which armor never absorbs.
- Knife timing (`weapon_knife.cpp`): the next attack is 0.4 s after a slash that misses and 0.5 s after one that hits anything, world included; a stab takes 1.0 or 1.1 s. The SDK lets a stab follow any slash after 0.5 s; the game keeps one shared cooldown. Damage is 40 for the first slash and 25 for repeats, 65 for a stab, and 90/180 from behind, with 48/32-unit reach.
- Hit groups: arms and the stomach take armor like the chest; arms take 1x, the stomach 1.25x and legs 0.75x. The neck (hit group 8) counts as chest, which the SDK does not settle for CS2.
- Stamina (`cs_gamemovement.cpp`): a jump adds `sv_staminajumpcost` times the jump's vertical speed in units per second, a landing adds `sv_staminalandcost` times the fall speed, capped at `sv_staminamax` and recovering at `sv_staminarecoveryrate` per second. While positive, it scales jump speed by `1 - stamina / 100` and the target speed by its square, so an immediate second jump reaches about 72% of the first one's height. The bunny-hop takeoff limit still uses the unscaled weapon speed.
- Fall damage (`gamemovement.cpp` `CheckFalling`, `CCSGameRules::FlPlayerFallDamage`): landing faster than 580 units per second deals `(speed - 580) * 100 / 420` times `sv_falldamage_scale`, so 1000 units per second is lethal. It is world damage that armor does not absorb. The fall speed is the vertical speed before the landing tick; leaving a ladder never counts as a fall. Offline bots follow the same stamina and fall damage rules.
- Penetration (`cs_player_shared.cpp`, `HandleBulletPenetration` with `sv_penetration_type` 1): the surface's distance modifier sets the loss, glass and grate materials (`Y`, `G`) use 3 and lose 5% instead of 16%, and wood and cardboard (`W`, `U`) use 3 and plastic (`L`) 2 when the exit material matches. The SDK averages the entry and exit modifiers and never applies the damage modifier; here the exit surface is assumed to be the entry surface, so a bullet crossing two materials uses the first one's values.
- Armor prices (`cs_player_shared.cpp` `GetWeaponPrice`, `cs_player.cpp` `AttemptToBuyAssaultSuit`): the assault suit costs its price less kevlar's over a full vest and cannot be bought with a helmet, so damaged armor with a helmet refills at kevlar's price.
- Tagging (`cs_player.cpp` `OnTakeDamage`, `cs_gamemovement.cpp`): a bullet, knife or HE hit lowers a flinch stack toward the attacking weapon's large modifier, stepping by its small modifier on repeat hits; the HE adds `(1 - health damage / 40) * 1.05` to its large modifier, capped at 1.5. The stack is scaled by `mp_tagging_scale` and by the victim's held weapon speed, clamped between `max(0.2, ratio / 4)` and `max(0.65, large)`, and adds `8 * (1 - modifier)` stamina. Allied hits lerp it toward 1 by the friendly fire ratio, and fire never tags. The lowest modifier wins; it multiplies the target speed only on the ground and recovers 0.4 per second there, while the stack recovers 0.35 per second. Offline bots are slowed by bullet and knife hits; an offline HE does not tag anyone.
- Ladders (`gamemovement.cpp` `LadderMove`): climbing runs at the SDK's 200 units per second scaled by `sv_ladder_scale_speed`.

## Reconstruction boundaries

| System          | Verified inputs                                                                                            | Remaining approximations                                                                                |
| --------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Firearms        | Damage, armor ratio, ranges, penetration, pellet count, cycles, ammo, action markers and surface modifiers | Damage dispatch, exit surfaces, body thickness and current native timing                                |
| Recoil/accuracy | Per-weapon and per-mode seeds, angles, magnitudes, stance and recovery coefficients                        | The Source-style random stream, spread and punch integration, and CS2's fixed shotgun patterns          |
| Movement        | Native map triangles, hulls, triggers and movement convar defaults                                         | Stamina, tagging, fall damage and ladder formulas from the CS:GO SDK; fixed 128 Hz instead of subtick   |
| Utility         | Prices, armor ratios, HE damage and range, fire parameters, native models and sounds                       | Launch and bounce solver, flash falloff, fire spread, and coarse smoke cells instead of Source 2 fluids |
| Animation/audio | Pinned models, clip tracks, recordings and markers                                                         | Retargeting, graph blends, procedural constraints and the spatial mix                                   |
| World props     | Native ball origin, sphere radius and surface data                                                         | Contact impulses, rolling, sleep and rigid-body filtering                                               |

`recoil.ts` follows the reference's legacy formulas; CS2's current constants and trajectories are not verified. Unit and browser tests establish deterministic behavior, not equivalence with the engine.

Players and bots use the 32x72-unit (54 crouched) CS2 hull from `physics.ts`, with eyes at 64 or 46 units. Bullets hit native bone-local capsules on every animated body; the offline local player has no rig, so bots hit a head sphere and box inside that hull instead. Penetration has a four-barrier budget, and an actor takes damage once per shot despite overlapping meshes.

## Damage audit

All 34 firearm damage values, head multipliers, armor ratios, penetration powers, ranges, range modifiers and pellet counts were checked against the pinned `weapons.vdata`. `damage-audit.test.ts` covers authoritative damage for standing and crouched head, chest, stomach and leg hits, armor and helmet states, shotgun pellets, friendly fire and AK range and cover cases; `apps/game/tests/damage-audit.spec.ts` covers offline A-site traces.

A clean AK headshot through a helmet deals 111 damage point-blank and about 109 at 12.7 m. Cover penetration, very long range (about 69 m onward against full armor) or competitive team damage can leave a headshot survivable. No unconditional one-shot override is applied.

## Native Dust II data

`dust2-buy-zones.json` holds the map's buy and bomb-target hulls, reduced to bounds after the importer verifies their vertices and planes. Membership uses actor hull contact.

The C4 field has 85,697 native positions and 171,394 site-major records; `packages/assets/public/models/maps/bomb-source.json` records the map and resource hashes. The query adapts the [statically audited C4 model](https://github.com/Starfie1d1272/cs2-c4-damage/tree/4e288d3c986183b5357c1264bc4793cd3d394688) (Apache-2.0, notices kept with the source and assets). It returns health damage, so armor must not be applied again. Collision filters, C4 armor depletion and the timing of the blast's arrival are not verified; damage applies at detonation. Missing field data fails loading instead of falling back to an invented radius.

Nav areas flagged `0x10000` are crouch areas: on every shipped map, most of them measure under 72 units of headroom.
