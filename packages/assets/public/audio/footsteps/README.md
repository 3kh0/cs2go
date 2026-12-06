# Footsteps

Player footsteps use CS2's own surface bindings, sound events and recordings, played by `apps/game/src/native-footstep-audio.ts`. The data comes from CS2 1.42.0.1 (depot 2347770, manifest `1194238290806285559`), downloaded anonymously with DepotDownloader and decoded with Source2Viewer CLI. `source.json` records the SHA-256 of the three inputs, of `catalog.json`, and of each clip's decoded WAV and delivered Ogg file, with the `.vsnd_c` resource it came from.

`catalog.json` has two tables:

- `bindings`: for each surface property found on a shipped map's collision (69, including `default`), the CT and T left and right foot event names from `scripts/surfaceproperties_footsteps.txt` (`ct_player` and `t_player`, `walkleft` and `walkright`). The authored names are kept as written, so most surfaces use the `StepLeft` event for both feet and CT carpet's right foot plays `T_Carpet.StepLeft`.
- `events`: the 62 events those bindings name, from `soundevents/game_sounds_footsteps.vsndevts` with each event's `base` chain (`Base.Footstep`) applied: the `vsnd_files_track_01` clips, `volume` and its random range, `pitch` and its random range, the distance volume curve converted from inches to meters, `occlusion_intensity`, the 20-unit `position_offset` height and the 0.15-second `block_duration`.

The 198 clips are the recordings those events list, encoded from 44.1 kHz mono WAV to 96 kbps variable-bitrate Ogg Opus with FFmpeg/libopus at complexity 10. Clip names follow the resource path under `sounds/`.

## Assumptions

- A surface without its own `walkleft` uses the nearest base in `surfaceproperties/surfaceproperties.vsurf` (`m_baseNameHash`) that has one, then `default`. The engine's lookup is not in the content files.
- The tables define only `walkleft` and `walkright`, which play for every audible stride. When a stride is audible (not walking with Shift, crouching or on a ladder) is the simulation's existing rule, not read from the game.
- The curve's tangents are dropped and its points joined linearly, as for the other imported sound events.
- `block_matching_events` with `block_match_entity` is applied per actor and event name; the browser keeps the last 128 actor and event pairs.

## Regenerating

1. Download `game/csgo/pak01_dir.vpk` and the archives holding `scripts/surfaceproperties_footsteps.txt_c`, `soundevents/game_sounds_footsteps.vsndevts_c`, `surfaceproperties/surfaceproperties.vsurf_c` and the listed `.vsnd_c` files with `DepotDownloader -app 730 -depot 2347770 -manifest 1194238290806285559 -filelist <list>`.
2. Decompile the three scripts with `Source2Viewer-CLI -i pak01_dir.vpk -f <file>_c -d -o <dir>` and decode each recording to WAV the same way.
3. Collect the `SurfaceProperty` names on each map's `*-physics.glb.gz`, resolve their bindings and events as described above, encode the clips, and write `catalog.json` and `source.json`. Then run `bun run assets:prepare`.
