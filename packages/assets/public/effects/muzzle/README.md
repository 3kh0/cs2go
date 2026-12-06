# Muzzle flashes

Every firearm uses its CS2 muzzle flash particle system, played in the browser by `apps/game/src/muzzle-flash.ts`. The data comes from CS2 1.42.0.1 (depot 2347770, manifest `1194238290806285559`), downloaded anonymously with DepotDownloader and decoded with Source2Viewer CLI 21.1.7798. `source.json` pins all 91 `particles/unified_weapon_fx/*.vpcf_c` systems and 13 textures with their VPK CRC32 and SHA-256, plus the hashes of the files here.

| File | Contents |
| --- | --- |
| `flashes.json` | `weapons`: per weapon, the root system and control point configuration for the world (`world`), first-person (`view`) and AUG/SG 553 scoped (`ironsight`) flash. `systems`: each system's group ID, children, emitters, initializers, operators, renderers and control point configurations, with editor-only keys and default values removed. `textures`: the atlas file, grid size and `[first cell, frame count]` per sheet sequence. |
| `*.webp` | One atlas per particle texture. Each sheet sequence is resampled to at most 16 frames at 128 px (WebP quality 90). |

## Which system each weapon uses

The weapon models (`weapons/models/<weapon>/weapon_*.vmdl_c`) start the flash with an `AE_CL_CREATE_PARTICLE_EFFECT_CFG` event that names a root system and a control point configuration. First-person shots use the root's `_fps` wrapper with its `fps_view` (or `game`) configuration, and the AUG and SG 553 switch to `uweapon_muzflsh_aug_fps_ironsight` and `uweapon_muzflsh_sg_fps_ironsight` while scoped. The configurations drive the scale control points (CP3, CP5 and the `C_INIT_GlobalScale` CP), which is how one system covers several weapon sizes. Scoped shots from the AWP, SSG 08, G3SG1 and SCAR-20 skip the first-person flash, because the scope overlay hides the viewmodel.

The M4A1-S and USP-S models carry two flash events: the silenced system, and `uweapon_muzflsh_ak47` or `uweapon_muzzleflash_pist` for the unsilenced weapon. Silenced shots start at the skeleton's `muzzle2` node at the silencer tip; `uweapon_muzsilenced_rif` binds to the model's `muzzle_flash2` attachment, and the USP-S is assumed to match. The Zeus x27 has no flash event.

Bots and remote players spawn the world system at their carried gun's muzzle, following the animated weapon bone, aimed at where the shot went. The spectated player's flash plays in first person.

## Approximations

The particle runtime is a reimplementation of the subset these systems use. It covers the literal, random, particle-field, age and control point float inputs with remap, curve and multiply mappings; the spawn, velocity, ring, color, sequence and scale initializers; and the movement, fade, radius, ramp, lerp, color, spin and cull operators. Emission is instantaneous, and `C_OP_ChooseRandomChildrenInGroup` treats a missing `m_nChildGroupID` as group 1.

- Not implemented: `C_INIT_AgeNoise` (spark age jitter), `C_INIT_InheritVelocity`, `C_INIT_RemapInitialDirectionToTransformToVector` (smoke orientation), `C_OP_SetVec`, the sniper control point setup operators, `C_OP_StopAfterCPDuration` and `C_INIT_PositionPlaceOnGround`. `C_INIT_CreateWithinBox` is only used with its zero-size default, so it is not needed.
- Each renderer draws only its first texture. `materials/particle/particle_ring_wave_8.vtex`, a secondary texture of the AWP and Desert Eagle flashes, is not in the shipped VPK.
- Sprites face the camera and trails stretch along their velocity, using the trail length field, `flLengthScale`, the min/max length and `flLengthFadeInTime`. Additive and lighten blending use additive and max blend equations.
- `C_OP_RenderStandardLight` lights the viewmodel through one point light. Its brightness (6 times the particle's alpha and intensity) was tuned by eye, not taken from game data. World flashes have no light.

## Regenerating

1. Download `game/csgo/pak01_dir.vpk`, then the archives holding the resources listed in `source.json`, with `DepotDownloader -app 730 -depot 2347770 -manifest 1194238290806285559 -filelist <list>`. Archive names are zero-padded (`pak01_095.vpk`).
2. Decompile the systems with `Source2Viewer-CLI -i pak01_dir.vpk -f particles/unified_weapon_fx/<name>.vpcf_c -d -o <dir>` and the textures with `-f <texture>.vtex_c -d -o <dir>`, which writes each sheet's frames and a `.mks` sequence list.
3. Read the flash events from the weapon models with `Source2Viewer-CLI -i pak01_dir.vpk -f <vmdl_c> -a`.
4. Build `flashes.json` from the decompiled KV3, starting from each root and its `_fps` wrapper and following `m_Children`. Drop disabled operators and children, `m_flOp*`, `m_nOp*`, notes and LOD keys, and parameter values equal to their defaults, and keep the renderer keys the runtime reads.
5. Pack each texture's sequences into an atlas and add the `textures` table, regenerate `source.json`, then run `bun run assets:prepare`.
