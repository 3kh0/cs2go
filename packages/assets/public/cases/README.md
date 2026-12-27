# Weapon cases

The crates, icons, scroll masks and sounds of all 42 weapon cases from Counter-Strike 2 1.42.0.2 (depot 2347770, manifest `2937179926468589707`). They belong to Valve. `source.json` lists the VPK members behind every file with SHA-256 hashes of both.

- `crates/modern.glb`: the Kilowatt, Gallery and Fever crate with the clips of `cs2_drop_crate_anims`. Occlusion, roughness and metalness are packed from the color, normal and mask textures' spare channels.
- `crates/classic.glb`: the crate of the 36 older cases that have a model, with the clips of `csgo_drop_crate_anims`. Their geometry and clips are byte-identical in the game, so one copy serves them all.
- `crates/*.webp`: the body colors of the classic crate, and its roughness maps from the normal maps' alpha. `rough-gold` has the CS20 Case's brightness and contrast applied; reading those as `value * contrast + brightness` is an assumption.
- `<case>/decal.webp`, `<case>/side.webp`: the front and side decals.
- `<case>/case.webp`, `<key>/key.webp`: inventory icons. The three CS:GO Weapon Cases and the Operation Bravo Case share the CS:GO Case Key, the three eSports cases the eSports Key.
- `rare*.webp`: the rare item tile, `rare.webp` for the cases without their own.
- `lens.svg`, `lens-outer.svg`: `case-opening` and `case-opening-outer`, the masks of the item scroll.
- `*.ogg`: 48 kHz Opus. `src/case-menu.ts` holds each sound event's volume.

The eSports cases have no `model_player` in `items_game.txt`. CS2 shows their icon instead, and so does this game.

## Drop tables

`apps/game/src/data/cases.json` is generated. The normal drops, their tiers and every `wear_remap_min` and `wear_remap_max` come from `items_game.txt`.

The game files only name each case's rare pool (`set_community_33_unusual`) without listing it. The knives and gloves come from [ByMykel/CSGO-API](https://github.com/ByMykel/CSGO-API) (MIT) at the commit in `source.json`. Its normal drops match `items_game.txt` for all 42 cases, and the importer fails if they ever differ.

The game files hold no odds. The percentages are the ones Perfect World published for China in 2017, as reported by [Dot Esports](https://dotesports.com/news/dota-2-csgo-rare-item-drop-rates-china-valve-14423) and [PCGamesN](https://www.pcgamesn.com/counter-strike-global-offensive/csgo-case-odds). Valve has not confirmed them for any of these cases. Within a tier every entry is equally likely, and each Doppler phase counts as one entry; that split is an assumption. How often each exterior drops comes from [CSFloat's measurements](https://blog.csfloat.com/analysis-of-float-value-and-paint-seed-distribution-in-cs-go), not from Valve.

## Rebuilding

Download `pak01_dir.vpk`, `steam.inf` and the archives named by `--vpk_dir` into `artifacts/cs2/mini-case/`, and the `crates.json` at `source.json`'s `rarePools` URL into its `csgo-api/` folder. Then export with Source2Viewer-CLI into its `out/` folder:

- `raw/`: every member listed in `source.json`, without `-d`
- `crates/<name>/`: every `csgo_drop_crate_<name>` model, with `-d --gltf_export_format glb --gltf_export_materials --gltf_export_animations`
- `art/`: the images, masks and crate textures, with `-d`
- `snd/`: the sounds, with `-d`

Then run `uv run scripts/import-case/import.py`, format `cases.json` with `bun run format`, and run `bun run assets:prepare`. The importer empties this folder first, apart from this file.
