# Muzzle flashes

Every firearm uses its CS2 muzzle flash particle system, played in the browser by `apps/game/src/muzzle-flash.ts` on the shared particle runtime in `apps/game/src/particles.ts`, which also plays the bullet impacts (`effects/impacts`). The data comes from CS2 1.42.0.1 (depot 2347770, manifest `1194238290806285559`), downloaded anonymously with DepotDownloader and decoded with Source2Viewer CLI 21.1.7798. The systems were re-exported with Source2Viewer CLI 21.2 from the 1.42.0.1 install (manifest `5999080774450858427`), whose 91 systems are byte-identical to the pinned ones. `source.json` pins the 91 `particles/unified_weapon_fx/*.vpcf_c` systems, 13 textures, and the 34 weapon models and 51 viewmodel clips the weapon table was read from, with their VPK CRC32 and SHA-256, plus the hashes of the files here.

| File | Contents |
| --- | --- |
| `flashes.json` | `weapons`: per weapon, the system, control point configuration, attachment and attach type for the world (`world`), first-person (`view`) and AUG/SG 553 scoped (`ironsight`) flash, plus `worldAlt`/`viewAlt` for the Dual Berettas' left gun and the R8's alternate fire. `attachments`: each weapon model's `muzzle_flash` and `muzzle_flash2` (bone, offset in inches, rotation). `systems`: each system's group ID, particle limit, children (with delays), pre-emission operators, emitters, initializers, operators, forces, renderers, control point configurations and simulation time limits (`maxSimTime`, `minSimTime`, `minFrames`), with editor-only and unused keys removed and curves stored as `keys` and `domain`. `textures`: the atlas file, grid size, `[first cell, frame count]` and clamp flag per sheet sequence. |
| `*.webp` | One atlas per particle texture. Each sheet sequence is resampled to at most 16 frames at 128 px (WebP quality 90). |

## Which system each weapon uses

Third-person flashes come from the `AE_CL_CREATE_PARTICLE_EFFECT(_CFG)` event in each weapon model (`weapons/models/<weapon>/weapon_*.vmdl_c`). First-person flashes come from the `CNmParticleEvent` in the viewmodel shoot clips (`animation/anims/viewmodel/.../shoot1_*.vnmclip_c`, `ironsight_shoot_*` while the AUG or SG 553 is scoped, `shoot_left1_elite`/`shoot_right1_elite`, `shoot_alt1_revolver`), which name the `_fps` system and its configuration. They do not all follow one pattern: the UMP-45 uses the rifle flash in first person and the SMG flash in third person, the Tec-9 uses `primary_fps`, the shotguns, M249 and Negev use `fps_fire`, the G3SG1 and SCAR-20 use `scar_fps`, and the SSG 08 uses `ssg08`. The configurations drive the scale control points (CP3, CP5 and the `C_INIT_GlobalScale` CP), which is why the Dual Berettas' and Tec-9's first-person flash (CP3 0.75 to 1.0) is several times the Glock's (0.25).

The M4A1-S and USP-S use the default rifle and pistol clips, whose two flash events are tagged `silenced` and `unsilenced`. The silenced USP-S first-person event has no configuration and creates the flash at `muzzle_flash2` (the silencer tip), while its world model event uses `uweapon_muzsilenced_subm`'s `thirdperson` configuration on `muzzle_flash` (the bare barrel). The M4A1-S uses `muzzle_flash2` in both views. The Zeus x27 systems come from a later build and a separate importer (see `models/viewmodels/taser/README.md`).

Each flash is placed on the model attachment its configuration (or event) names: the bone and offset from the weapon model, which sits up to 7.7 in from the animation skeleton's `muzzle` bone on the SSG 08, AWP, Galil AR and Nova. Every muzzle attachment has no rotation relative to its bone, so the flash points along the gun's own barrel axis in both views. `PATTACH_POINT_FOLLOW` effects keep following the attachment; `PATTACH_POINT` effects stay where they were created. Bots and remote players use the same attachment on their carried gun, which follows its animated bones. Scoped shots from the AWP, SSG 08, G3SG1 and SCAR-20 skip the first-person flash, since `weapons.vdata` sets `m_bHideViewModelWhenZoomed` for them.

## Runtime

`particles.ts` is a port of the parts of ValveResourceFormat's particle simulation (`ValveResourceFormat/Particles`) these systems use, not a look-alike. It follows that code for:

- the frame loop: the first frame's 0.05 s previous step, sub-steps of at most 0.1 s, and `m_flMaximumSimTime`/`m_nMinimumFrames`, which keep the 50 ms fireballs on screen for at least one rendered frame at any frame rate;
- per-particle random draws that stay fixed for the particle's life, the biased, remap, curve and notched number providers, and Source's lattice value noise for `C_INIT_AgeNoise`, `C_INIT_CreationNoise`, `C_INIT_InitialVelocityNoise` and the curl and turbulence forces;
- previous-position velocity, `C_INIT_GlobalScale` scaling position and velocity about the control point (the view flash's CP5 of 0.35 shrinks the whole fireball toward the muzzle), `C_OP_BasicMovement` drag and gravity in world space, smoothstep fades, `C_OP_Cull`, `C_OP_PositionLock` and `C_OP_ChooseRandomChildrenInGroup`;
- the spritecard and trail renderers: `bOnlyRenderInEffectsBloomPass` renderers are skipped, trails are clamped to their length (`flConstrainRadiusToLengthRatio`) and tapered, texture controls flip the spark texture so the bright end leads, sheet frames cross-fade, and colour is `overbright × (self-illumination + diffuse) × (1 + add self)`.

Sparks are part of the CS2 systems: `uweapon_muzflsh_gen_spark` is one of three group 2 choices for each AK-47 shot (two are picked, so about two shots in three), and the silenced pistol and rifle always play one. They are 0.1 to 0.25 in wide, live 0.05 to 0.65 s, fade to black from a quarter of their life, and most are culled early.

## Assumptions and approximations

These are not settled by the game files:

- The engine code that turns an event into control points is not in the content depot. Where an event names an attachment and also a configuration (the MP5-SD's first-person event), the event's attachment is assumed to replace the configuration's CP0 driver. Control points with no driver (the Desert Eagle's world event has no configuration) read as zero, so operators whose strength reads one of them, such as some `C_OP_PositionLock`s, do not run.
- The AWP's first-person clip also plays `uweapon_muzflsh_ground_smoke` with no attachment or configuration; it is not played. `C_INIT_PositionPlaceOnGround` gets no collision traces from the muzzle flashes, so every trace is a miss.
- `C_OP_ChooseRandomChildrenInGroup` treats a missing `m_nChildGroupID` as group 1, as VRF does. Each of the 11 systems that pick children has one chooser set to group 2 and one left at the default.
- Particles are not lit: the diffuse term uses a light of 1, so smoke is as bright in a dark room as in the sun. There is no depth feathering, each renderer draws only its first texture, and sprites always face the camera. `materials/particle/particle_ring_wave_8.vtex`, a secondary texture of the AWP and Desert Eagle flashes, is not in the shipped VPK.
- Atlases hold at most 16 frames per sequence where CS2's sheets have up to 26, and colours pass through three.js's ACES tone mapping rather than CS2's HDR and bloom pipeline.
- `C_OP_SetControlPointOrientation` sets the rotation directly without its random range, and `C_OP_ExternalWindForce` adds no wind.
- `C_OP_RenderStandardLight` lights the viewmodel through one point light. Its brightness (6 times the particle's alpha and intensity) was tuned by eye. The third-person systems also contain this light, but world flashes cast none, to avoid a light per bot shot.

## Regenerating

1. Download `game/csgo/pak01_dir.vpk`, then the archives holding the resources listed in `source.json`, with `DepotDownloader -app 730 -depot 2347770 -manifest 1194238290806285559 -filelist <list>`. Archive names are zero-padded (`pak01_095.vpk`).
2. Decompile the systems with `Source2Viewer-CLI -i pak01_dir.vpk -f particles/unified_weapon_fx/<name>.vpcf_c -d -o <dir>` and the textures with `-f <texture>.vtex_c -d -o <dir>`, which writes each sheet's frames and a `.mks` sequence list.
3. Read the flash events and `m_attachments` from the weapon models, and the `CNmParticleEvent`s from the viewmodel clips, with `Source2Viewer-CLI -i pak01_dir.vpk -f <vmdl_c or vnmclip_c> -a`.
4. Build `flashes.json` from the decompiled KV3, starting from each event's system and following `m_Children`, and take each reference's attachment and attach type from its configuration's CP0 driver unless the event names one. Keep every operator class with its keys minus the `m_` prefix, drop disabled operators and children, editor notes and preview state, number-provider keys that the provider type does not read (LOD values outside `PF_TYPE_PARTICLE_DETAIL_LEVEL`, noise keys outside `PF_TYPE_PARTICLE_NOISE`), and store curves as `{keys: [[x, y, slope in, slope out, tangent in, tangent out]], domain}`. Read each sheet sequence's `m_bClamp` from `Source2Viewer-CLI -a` on the texture (the `.mks` loop flags are not reliable).
5. Pack each texture's sequences into an atlas and add the `textures` table, regenerate `source.json`, then run `bun run assets:prepare`.
