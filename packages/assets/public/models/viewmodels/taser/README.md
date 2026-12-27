# Zeus x27

The view model, clips, grip, sounds, icons, effects and all seven finishes of the Zeus x27 from Counter-Strike 2 1.42.0.2 (depot 2347770, manifest `2937179926468589707`), exported with Source2Viewer-CLI 21.2. They belong to Valve. `source.json` lists the VPK members with their SHA-256 hashes and the clip lengths.

`scripts/import-zeus/import.py` writes everything the weapon needs:

- `../taser-hd.glb` and the clips here. The charge display is a texture with one column per percent; `apps/game/src/weapon-motion.ts` scrolls it as `weapon_pist_taser_chargemeter.vmat` does.
- `audio/taser_*.ogg`, their ranges in `apps/game/src/data/sound-ranges.json`, and their place in `audio/startup.bin`. The other clips in that pack keep their bytes.
- `icons/buy/taser.svg`, `icons/taser.png` and `skins/defaults/56.webp`
- the `31_*` finishes in `skins/`, with their names and texts in `apps/game/src/data/weapon-inspect-text.json`
- the particle systems and textures in `effects/muzzle/`, and `effects/taser-wire.webp`
- the third-person grip in `models/animations/grips/poses.json.gz` and the hitbox poses in `packages/simulation/src/data/player-hitboxes.json`
- `packages/simulation/src/data/zeus.json`: price, damage, range, accuracy, recoil and timing from `weapons.vdata`, and `mp_taser_recharge_time` (30 seconds)

The weapon has index 56, after the knives, so that saved skins keep their indices.

## Approximations

- `apps/game/src/zeus-wires.ts` draws the two wires itself, because the particle runtime has no rope renderer. Lifetime, gravity, radius, color and texture come from `weapon_tracers_taser_wire1a`, `wire1b` and `wire2`; their constraints against the map are left out.
- The muzzle flash leaves out `weapon_taser_flash`, whose blend mode the particle runtime does not have. `weapon_taser_glow` is drawn at 0.3 of its brightness, because the browser adds display colors where CS2 adds linear ones.
- The charging sound starts 0.25 seconds after the shot.
- The inspect view uses the camera CS2 falls back to for pistols.

## Rebuilding

Download `pak01_dir.vpk` and the archives the importer asks for into `artifacts/cs2/mini-case/` (see "Examining CS2 game files" in `AGENTS.md`), and put Source2Viewer-CLI in `artifacts/source2viewer/`. ffmpeg has to be on the path. Then run `uv run scripts/import-zeus/import.py`, `bun run format` and `bun run assets:prepare`.
