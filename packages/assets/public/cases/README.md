# Weapon cases

The Kilowatt Case model, icons, scroll masks and sounds from Counter-Strike 2 1.42.0.2 (depot 2347770, manifest `2937179926468589707`). They belong to Valve. `source.json` lists the VPK members behind every file with SHA-256 hashes of both.

- `kilowatt/case.glb`: `csgo_drop_crate_community_33` with the `fall`, `idle`, `open` and `open_idle` clips of `cs2_drop_crate_anims`. The textures are WebP at their original size; occlusion, roughness and metalness are packed from the color, normal and mask textures' spare channels.
- `kilowatt/*.webp`: inventory icons of the case, its key, the rare item and the Zeus x27 | Olympus.
- `lens.svg`, `lens-outer.svg`: `case-opening` and `case-opening-outer`, the masks of the item scroll.
- `*.ogg`: 48 kHz Opus. `src/case-menu.ts` holds each sound event's volume.

## Drop table

`apps/game/src/cases.ts` lists the items of `crate_community_33_lootlist` and the Kukri finishes of `set_community_33_unusual`, with each paint kit's `wear_remap_min` and `wear_remap_max` from `items_game.txt`.

The game files hold no odds. The percentages are the ones Perfect World published for China in 2017, as reported by [Dot Esports](https://dotesports.com/news/dota-2-csgo-rare-item-drop-rates-china-valve-14423) and [PCGamesN](https://www.pcgamesn.com/counter-strike-global-offensive/csgo-case-odds). Valve has not confirmed them for this case. How often each exterior drops comes from [CSFloat's measurements](https://blog.csfloat.com/analysis-of-float-value-and-paint-seed-distribution-in-cs-go), not from Valve.

## Rebuilding

Download `pak01_dir.vpk`, `steam.inf` and the archives named by `--vpk_dir` into `artifacts/cs2/mini-case/`, then export with Source2Viewer-CLI into its `out/` folder:

- `raw/`: every member listed in `source.json`, without `-d`
- `glb/`: the crate model, with `-d --gltf_export_format glb --gltf_export_materials --gltf_export_animations`
- `art/`: the images, masks and crate textures, with `-d`
- `snd/`: the sounds, with `-d`

Then run `uv run scripts/import-case/import.py` and `bun run assets:prepare`.
