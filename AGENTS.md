# Working on CS2GO

## Scope and stack

CS2GO is a desktop Counter-Strike-inspired browser FPS with single-player and private multiplayer Dust II rounds. Use TypeScript, Three.js, Bun, and Vite. Keep gameplay responsive. Development/offline assets stay local; production may load pinned asset releases from R2 (see apps/game/README.md and packages/assets/README.md). The game supports CS2 Dust II casual 10v10 and competitive 5v5 bomb rounds, Dust II practice/deathmatch, all 34 firearms, and 22 knives. Competitive uses paid armor, friendly fire, round economy and halftime; casual grants armor/helmets and CT kits. See packages/simulation/README.md for pinned current values.

Read the relevant implementation before editing. Preserve the user's changes and existing gameplay unless the task calls for a change. Do not add multiplayer, services, major dependencies, or a new engine as a routine implementation choice.

## Toolchain

- Package manager: Bun 1.5.0, pinned in `package.json`. Commit `bun.lock` when dependencies change; keep one package-manager lockfile.
- Vite: 8.3.6. Import `defineConfig` from `vite` and unit-test helpers from `vitest`. Use standalone Oxlint 1.92.0 and Oxfmt 0.77.0. Keep TypeScript on v6 (currently 6.0.3); Playwright is 1.65.1.
- `bunfig.toml` enables Bun for local JavaScript CLIs launched through `bun run`.
- Install with `bun install --frozen-lockfile`. Use `bun add` / `bun remove` to update dependencies. Do not use npm, npx, or generate `package-lock.json`.

Run from this directory:

```sh
bun run dev                 # Vite development server
bun run check               # Formatting, linting, and type-aware checks
bun run test                # Vite / Vitest unit tests
bun run test:browser         # Playwright browser tests
bun run build               # TypeScript checking and production build
bun run preview             # Serve the production build
```

Install browser binaries when needed with `bun run --bun playwright install chromium`. For formatting fixes, use `bun run format`. Use `bun run test`, since bare `bun test` selects Bun's separate test runner.

- Target one test while iterating: `bun run --cwd apps/game test src/<file>.test.ts` (Vitest) and `bun run --cwd apps/game test:browser tests/<file>.spec.ts` (Playwright). `bun run test:tools` runs the asset pipeline tests from `packages/assets/*.test.mjs`.
- The repo stores text with LF everywhere (`.gitattributes`: `* text=auto eol=lf`) because Oxfmt and the asset manifest hash LF bytes. An older or editor-mangled Windows working tree with CRLF files fails `bun run check` and makes `assets:check` report every text asset as changed. Diagnose with `git ls-files --eol` and renormalize with `git add --renormalize .`; do not "fix" it with `bun run format`, which rewrites hundreds of untouched files.
- If `git status` lists modified files that have no content diff, the index stat cache is stale: `git update-index -q --refresh`.

## Project map

- `apps/game/src/main.ts`: UI markup, controls, settings bindings, and game initialization.
- `apps/game/src/game.ts`: fixed-step simulation, input, bot AI, hitscan, state transitions, scope, kill feed, and rendering.
- `apps/game/src/physics.ts`: movement, collision, and weapon definitions.
- `apps/game/src/ballistics.ts`: archived weapon attributes, range attenuation, and penetration damage loss.
- `apps/game/src/dust2.ts`: native Dust II rendering and lighting.
- `apps/game/src/map-visibility.ts`: baked per-NAV-area visibility culling of static map draws; rebake with `bun scripts/bake-visibility.mjs <map>` after map geometry changes.
- `packages/simulation/src/`: shared Dust II collision, movement, C4, weapon and round rules.
- `apps/server/src/`: authoritative Bun match server; deploy with the root DHI Dockerfile.
- `apps/game/src/weapons.ts`: GLB loading, first-person hands, and sampled weapon animation tracks.
- `apps/game/src/soldier.ts`: articulated soldiers and walking/death animation.
- `apps/game/src/agent-animations.ts`, `gloves.ts`, `cosmetic-menu.ts`: native animation packs, per-team gloves/arms and Inventory cosmetics.
- `apps/game/src/viewmodel-settings.ts`: Source viewmodel projection, presets and saved ranges.
- `apps/game/src/settings-tabs.ts`, `settings-rows.ts`, `graphics-controls.ts`: CS2-style settings pages and the row lists behind them.
- `apps/game/src/end-match.ts`, `end-match-lineup.ts`, `end-match-stage.ts`, `match-stats.ts`: match end sequence, posed agents, CS2's per-map stage and camera, accolades and offline map vote. Damage and assist totals come from `packages/simulation/src/match-stats.ts`, offline and online.
- `apps/game/src/home-scene.ts`, `home-backdrop.ts`, `home-backdrop-stage.ts`: homepage agent and per-map scenery; rebake images with `uv run scripts/bake-home-backdrops/bake.py <map>`.
- `apps/game/src/match-loading.ts`, `match-loading-slides.ts`: map loading screen and its image slideshow.
- `apps/game/src/audio.ts`: weapon clips and bounded Web Audio voices.
- `apps/game/src/spatial-audio.ts`: camera-relative HRTF positioning and bounded wall-occlusion filtering.
- `apps/game/src/bot-tactics.ts`: perception, aim, hit-region, burst, and defuser helpers.
- `apps/game/src/soundscape.ts`: music, movement/UI cues, and master/music/effects volume buses.
- `apps/game/src/style.css`: menu, settings, HUD, scope, and kill-feed styling.
- `packages/assets/public/`: bundled models, audio, icons, and fonts.
- `packages/assets/manifest.json`: checked-in SHA-256 release manifest; regenerate with `bun run assets:prepare` after any change under `packages/assets/public/` (READMEs included). `bun run check` fails while it is stale; see `packages/assets/README.md`.
- `apps/game/`: Vite app workspace and frontend container.
- `turbo.json`: task inputs, cache outputs, and environment configuration.
- `scripts/`: only the active asset build plugin (`build-assets.mjs`), service worker (`service-worker.js`), container smoke check (`smoke-container.py`), asset server sync, the map visibility baker (`bake-visibility.mjs`) and the homepage scenery baker (`bake-home-backdrops/`). Recover historical import/conversion and diagnostic tools with `git show 98ab4b7:scripts/<filename>`; their recorded generator names in asset provenance describe historical runs.
- `apps/game/tests/game.spec.ts`: browser integration checks. Unit tests live beside source files.

## Gameplay and performance

- Keep the fixed 128 Hz simulation independent of render frame rate. Bot movement runs every simulation step; navigation/targeting update at 16 Hz.
- Preserve counter-strafing, grounded/air movement, movement-dependent accuracy, and weapon cooldowns across switching. Mouse-wheel cycling wraps through owned primary, sidearm, knife, and carried grenade slots. Weapon IDs 0–6 remain stable for saved skins; use `isKnife` and `weaponSlot`, not numeric range assumptions.
- Keep camera/scoping, ammo transfer, animation phases, and sound cues synchronized with simulation state. Switching, death, respawn, and pause must handle cancellation coherently.
- Knives are equipped through Inventory, not purchased in the buy menu. Preserve native knife clip seconds and frame intervals; melee recovery must not compress animation playback.
- Maintain the AWP's two zoom levels, bolt lockout, and automatic rescope. The moving bolt shaft must remain inside the receiver, and reload hands must follow the magazine/action.
- Penetration must account for material, thickness, range attenuation, and the four-barrier budget. Damage each enemy once per shot despite overlapping decorative meshes. Thick cover must stop bullets.
- Use instancing/batching for static geometry. Avoid unnecessary per-frame work, bound transient audio/effect resources, and dispose owned GPU resources without disposing shared templates.
- Keep production free of development hooks such as `window.__game`. Preserve pointer-lock and user-gesture audio behavior.

## Assets and references

Read `README.md` and `packages/assets/public/audio/source/manifest.json` before modifying imported assets. Weapon OBJs and the first sound pack came from user-supplied Downloads folders. Those original source files are external inputs; leave them intact and keep converted runtime assets in `packages/assets/public/`.

### Asset hashes are release-critical

- Treat `packages/assets/manifest.json` as generated output. Never hand-edit `release`, `sha256`, `bytes`, or transport hashes to silence a failure; regenerate the file with `bun run assets:prepare`.
- After any byte change under `packages/assets/public/`, regenerate the manifest in the same commit and push. That includes runtime files, source/catalog JSON, icons, and the READMEs inside `public/`; editing a `public/` file or README after preparing makes the recorded hashes stale.
- Before every push that touches assets, run `bun run assets:verify`, not only `bun run check`. `assets:check` compares source paths and raw hashes and does no compression, so it can pass while transport encodings, the `release` hash, or the bytes production serves would differ. `verify` checks source identities and cached wire payloads without re-encoding unchanged assets; run `bun run assets:verify --full` when compression code, Brotli parameters, or the manifest generator change, or when auditing a release. `--full` re-encodes with the local zlib/Brotli build and fails on any byte difference from the manifest, even when the stream decodes to the same source bytes.
- If an asset commit is amended, rebased, or merged, re-run `bun run assets:prepare` and `bun run assets:verify` and commit the resulting manifest. The `release` hash covers the exact file list and bytes, so any later `public/` change invalidates it.
- `assets:prepare` keeps the manifest's wire identity for every unchanged input, so it cannot repair an identity that no encoder reproduces. If `assets:verify --full` fails on unchanged inputs on both a Mac and na1, the manifest pinned bytes from some other environment (26fe0fab did this for 680 GLB gzip payloads). Restore those entries with a script from the last published manifest (`git show <sha>:packages/assets/manifest.json`, where `<sha>` comes from na1's `last-sync.json` or the last successful deploy), recompute `release` with `releaseId` from `pipeline.mjs`, and require `assets:verify --full` to pass. Copy values only from a published manifest; never type them in.
- Never upload to R2 or write `objects/`, `releases/`, or verification receipts by hand. The na1 `cs2go-assets-sync` service checks the `main` tip, publishes `manifest.release`, and records the receipt; a manually shifted release or unhashed upload is never verified or deployed.

The additional historical sound library comes from pinned `sourcesounds/csgo` inputs. Kill-feed icons come from the user's Killfeed Generator reference. Provenance and licenses remain beside runtime assets; packages/assets/README.md covers maintained tools and historical converter recovery. Keep attribution and regeneration instructions accurate, and retain local assets for development/offline play; production may use the pinned R2 CDN and optional Steam API.

The supplied OBJs are static meshes. Runtime combines imported native clips with reconstructed playback, retargeting and procedural behavior; imported samples do not establish complete native animation-graph parity. Ballistic and economy attributes use the documented pinned shipped-data snapshot, while body thickness and collision behavior retain approximations. Distinguish verified source values from approximations when changing or describing behavior.

### Working with the asset pipeline

- `packages/assets/.cache` is ignored and holds `identities.json` plus content-addressed payloads (`<sha256>.q11.br` for Brotli wire bytes and `<sha256>.glb.gz` for inflated gzip input), several gigabytes on a used checkout. Keep it warm: unchanged assets then cost a stat and a hash instead of a re-encode. Deleting it is safe but makes the next run slow.
- Expect about a second for a warm `prepare` or `verify`, roughly 12 s when identities are cold but payloads are cached, and about 24 minutes for `--full` (7 GB of Brotli plus 11 GB of inflated maps). `CS2GO_ASSET_WORKERS` sets the encode pool (default: available CPUs capped at 8).
- Identities invalidate like Git's index (size, mtime, ctime, inode), so a checkout, `format`, or any rewrite rehashes those files next run. That is expected, not a failure.
- `prepare` reuses the manifest's wire identity for unchanged sources, so it cannot repair a drifted encoding; repair that from a published manifest as described above and prove it with `--full`. A JSON or README edit under `public/` still changes the release hash.
- Inspect a change with `git diff --stat packages/assets/manifest.json` and `git show <sha>:packages/assets/manifest.json`, comparing the entry's `sha256`, `bytes`, `inputSha256` and `transport` block (`jq '.files["<path>"]'` or any JSON tool) rather than the whole file.
- The publisher tests need boto3 and run from the package folder: `cd packages/assets && uv run --no-project --with boto3 python sync_test.py`.
- Only the build and release path compresses. Vite serves `public/` verbatim in development, so an edited asset appears without `prepare`; you still must regenerate the manifest before committing.

## Examining CS2 game files

CS2 is Steam app 730 and its content is depot 2347770. Depot manifest `5999080774450858427` (CS2 1.42.0.1, December 7, 2026) holds 3035 files, about 68 GB. Nearly everything sits behind `game/csgo/pak01_dir.vpk`, an 8 MB directory of about 145,000 entries that point into numbered archives of about 100 MB each (`pak01_000.vpk` onward, always three digits). Each map is a standalone `game/csgo/maps/<map>.vpk` (Dust II is 262 MB), shaders are in `game/csgo/shaders_vulkan_dir.vpk` and its archives, and `game/csgo/steam.inf` names the build (`PatchVersion`).

Game files are read-only external inputs. Keep tools, downloads and exports under the ignored `artifacts/` folder. Only converted runtime output goes in `packages/assets/public/`, with its provenance in that folder's README or `source.json`.

### Tools

Both tools ship as self-contained builds for macOS, Windows and Linux (arm64 and x64), so no .NET install is needed. Put each in its own folder:

- Source2Viewer-CLI from the ValveResourceFormat releases: `gh release download -R ValveResourceFormat/ValveResourceFormat -p 'cli-<os>-<arch>.zip' -D artifacts/source2viewer`, where `<os>` is `macos`, `windows` or `linux`, then unzip it there. Version 21.2 is current; earlier imports recorded 20.1 or 21.1 in their READMEs. On Windows, the same release has the `Source2Viewer.exe` GUI, which is easier for browsing. The `vpk:` links it copies can be passed to the CLI's `-i`.
- DepotDownloader from the SteamRE releases: `DepotDownloader-<os>-<arch>.zip` into `artifacts/depotdownloader/`. Downloads of the current build work anonymously, without a Steam login.

`gh release download` does not set macOS's quarantine flag. If Gatekeeper blocks a copy downloaded in a browser, run `xattr -d com.apple.quarantine <binary>`.

### Getting the files

With CS2 installed (a Windows gaming PC, for example), read the install directly. The default path is `C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\game\csgo\`, and other Steam libraries are listed in `steamapps\libraryfolders.vdf`. According to its `--help`, the CLI also resolves `steam:730/game/csgo` as an input path; this hasn't been tested from a Mac, because CS2 does not install on macOS. `steam.inf` gives the installed `PatchVersion`, and `steamapps\appmanifest_730.acf` gives its depot manifest under `InstalledDepots` -> `2347770` -> `manifest`. Steam updates the install in place, so record that manifest id for any import that has to be reproducible, or copy the archives you used into `artifacts/`.

Without an install (macOS, Linux or a server), download only the files you need:

```sh
DD=artifacts/depotdownloader/DepotDownloader
mkdir -p artifacts/cs2
$DD -app 730 -depot 2347770 -manifest-only -dir artifacts/cs2/manifest   # file list with sizes, no download
printf 'game/csgo/pak01_dir.vpk\ngame/csgo/steam.inf\n' > artifacts/cs2/filelist.txt
$DD -app 730 -depot 2347770 -filelist artifacts/cs2/filelist.txt -dir artifacts/cs2/depot
```

Without `-manifest`, DepotDownloader takes the latest build, and its log line `Manifest <id> (<date>)` names it. Pass that `-manifest <id>` on every later download in the same import so the archives match the directory you listed. Filelist entries are depot paths, one per line. In PowerShell, use `artifacts\depotdownloader\DepotDownloader.exe`, and write the filelist with `Set-Content artifacts\cs2\filelist.txt 'game/csgo/pak01_dir.vpk','game/csgo/steam.inf'`.

Older pinned manifests are not anonymous: requesting one returns `Encountered 401 for depot manifest` and the suggestion to log in with `-username`. A reproducible import therefore needs a Steam account that can still reach that id, so record the manifest id you actually used and keep the downloaded archives under `artifacts/` when the work has to be repeatable later. DepotDownloader also writes `<dir>/.DepotDownloader/<depot>_<manifest>.manifest`, which lists every path and size in that build; keep it to re-list files without contacting Steam again and to diff one build against another.

### Listing, extracting and decompiling

```sh
S2V=artifacts/source2viewer/Source2Viewer-CLI
VPK=artifacts/cs2/depot/game/csgo/pak01_dir.vpk
$S2V -i $VPK -l -f weapons/models/ak47/                  # list paths; needs only the _dir file
$S2V -i $VPK --vpk_dir -f scripts/items/items_game.txt   # fnumber=544 -> game/csgo/pak01_544.vpk
# after downloading the archives named by fnumber:
$S2V -i $VPK -f scripts/items/items_game.txt -o artifacts/cs2/out/                # raw file
$S2V -i $VPK -f soundevents/game_sounds_footsteps.vsndevts_c -d -o -              # decompile to stdout
$S2V -i $VPK -f weapons/models/ak47/weapon_rif_ak47.vmdl_c --gltf_export_format glb --gltf_export_materials -o artifacts/cs2/out/
$S2V -i $VPK -f soundevents/ --vpk_search "footsteps.grass"                       # search file contents
```

`-f` matches path prefixes, or whole paths with `*` and `?`. `-a` prints every resource block, which is how earlier imports read model attachments and animation events. `--help` lists the rest, including texture decode flags, animation export and `--kv_flatten` for line-diffing KeyValues between builds.

Models, materials and maps load dependencies from other archives, and the CLI stops at the first missing one with `Could not find file '.../pak01_NNN.vpk'`. The error goes to the console or to `exceptions.txt` in the working directory. Download that archive and rerun until nothing is missing: the AK-47 with materials needed three more archives. Searches skip archives that aren't present and print a warning. Material export warns `Failed to find shader "csgo_weapon.vfx"` without the shader VPK, but still exports geometry and textures. A full install has none of these gaps.

Record provenance next to the converted asset: the depot manifest id (or `appmanifest_730.acf`'s for an install), `PatchVersion`, tool name and version, VPK member paths, and SHA-256 of inputs and outputs. Earlier imports pinned different builds, so read each folder's `README.md`/`source.json` instead of copying the ids from this file: footsteps used `1194238290806285559`, map and C4 sources used `4758919807587010422`, and the current build is `5999080774450858427`. `packages/assets/public/audio/footsteps/README.md`, `effects/muzzle/README.md` and `audio/music-kits/README.md` are worked examples. The historical `import-*.py` scripts (recover with `git show 98ab4b7:scripts/<file>`) show the same pattern; some read VPKs with Python `srctools`.

When an export needs more archives, the missing-file error names the archive to fetch next, and rerunning after each download converges in a few passes. `--vpk_dir` gives you the archive number before you download anything, and a search over a partial set warns and skips archives it does not have instead of failing.

## Servers and asset publication

The match servers na1 and na2 deploy through Coolify from `.github/workflows/deploy.yml` (see `apps/server/README.md`), and na1 also runs the asset publisher described in `packages/assets/README.md`. This repository is public and keeps no connection details; ask the user for SSH access.

- `cs2go-assets-sync` is a systemd user unit of the `cs2go-assets` account, so root's `systemctl status cs2go-assets-sync` reports it as not found. Inspect it with `journalctl _UID=$(id -u cs2go-assets)` and `sudo -u cs2go-assets XDG_RUNTIME_DIR=/run/user/$(id -u cs2go-assets) systemctl --user status cs2go-assets-sync.service`. State lives in `/var/cache/cs2go-assets`: `last-sync.json`, `failures/<asset tree>`, and the shared `transport/` payload cache. The checkout in `/opt/cs2go-assets/work/` belongs to `cs2go-assets`, so run git there as that user.
- The unit runs `/opt/cs2go-assets/sync-assets-server.sh`, a root-owned copy of `scripts/sync-assets-server.sh`, and its unit files are copies of `scripts/cs2go-assets-sync.*`. A push changes none of these on na1. Copy the new file next to its target, `mv` it into place, and compare `sha256sum` with the repo. `sync.py` and `pipeline.mjs` run from the checkout at the `main` tip, so they deploy on push. When the sync misbehaves, diff the deployed copies against the repo first.
- Keep na1's Bun (`/home/cs2go-assets/.bun/bin/bun`) on the version pinned in `package.json`. After upgrading it, check that gzip and Brotli output for a sample of assets still matches the manifest hashes.
- A deploy stuck on "Wait for server asset publication" is waiting for this service, and its journal says why.
- Read status from files, not guesses: `last-sync.json` names the last synced commit and release, `releases/<release>/verified/<asset tree>.json` is the receipt the workflow waits for, `releases/<release>/failed/<asset tree>.json` carries the consecutive failure count and first error line, and the bucket's `latest.json` names the published release. R2 objects are content-addressed under `objects/`, so a changed release key means the wire bytes or the file list changed.
- The timer fires every two minutes and takes `flock` on `/var/cache/cs2go-assets/sync.lock`, so a manual run can silently do nothing. It refuses a checkout with tracked modifications and needs 20 GiB free. Its checkout is `/opt/cs2go-assets/work/cs2go/cs2go` (the doubled folder is intentional), owned by `cs2go-assets`.
- `Missing local wire payload` from `sync.py publish` means fast verification accepted an object R2 does not hold, usually because the release that first pinned it was cancelled or superseded (see how the workflow diffs against the last successful deploy). The service then runs `assets:verify --full` once and retries. A failure after that rebuild means the pinned bytes are not reproducible with na1's Bun/zlib/Brotli, which is the cross-environment case above.

## Documentation

- Write documentation only in `README.md` files in the folder that needs it. Update an existing local README or create one alongside the affected code or assets when documentation is needed.
- Never update the root `README.md` unless absolutely necessary for repository-wide setup, installation, or basic usage. Feature details, asset provenance, regeneration instructions, and limitations belong in the relevant folder's README.
- Do not create separate documentation files or a central docs directory. This restriction does not apply to required machine-readable asset manifests, licenses, or agent instruction files such as `AGENTS.md`.

## Local verification in Chromium

`bun run dev` serves on `http://127.0.0.1:5173` with `publicDir` pointed at `packages/assets/public/`, so development loads the checked-in assets. Only a build with `ASSET_CDN_URL` set rewrites them to the R2 release. Development builds also attach the `Game` instance to `window.__game` (`apps/game/src/app.ts`); production builds do not, so never depend on it there.

- Start a match from a probe without the menu: set `button.onclick = () => window.__game.start("practice")` and click, then `waitForFunction(() => window.__game.locked)`. When the browser cannot hold pointer lock, set `window.__game.locked = true`; the existing browser tests do both.
- Wait on `window.__game.menuReady` and `assetsReady` rather than a fixed delay. A cold load compiles hundreds of programs; through ANGLE/D3D11 on Windows that is minutes, while a warm GPU program cache is fast. Raise Playwright default timeouts for those specs instead of polling the DOM.
- Measure frames through the game loop: wrap `game.frame`, read `renderer.info`, and count `renderBufferDirect` calls per material class to separate the shadow pass from the color pass. Frames are usually CPU-bound in three.js scene preparation and bot simulation, so a fast GPU does not guarantee a steady rate, and a frame cap that does not divide the display refresh shows up as alternating frame gaps.
- The Playwright MCP can only load scripts inside the repository; put probe and screenshot scripts in the ignored `artifacts/` folder and keep screenshots there as well. `.playwright-mcp/` is ignored too.
- When changing asset loading, assert in the browser test that request origins equal the base URL; `game.spec.ts` already fails on external requests and page errors.
- Useful flags instead of code edits: `?renderWorker` switches native map rendering to the worker, and the quality, FPS and viewmodel settings exercise different draw and shadow paths.

## Validation and delivery

Run `bun run check` and `bun run build` for code/toolchain changes. Run relevant unit tests for movement, collision, or ballistics changes. Use browser tests for input, pointer lock, weapons, scopes, audio, menus, or gameplay integration. For any change under `packages/assets/public/`, also run `bun run assets:prepare` and `bun run assets:verify`, then commit the regenerated `manifest.json` in the same push; a stale manifest fails the deploy gate and the na1 publication. Use `--full` on the verification when the asset encoder changes.

Visually inspect meaningful rendering and animation changes in Chromium; passing numeric checks alone does not establish a convincing animation. Screenshots go in the ignored `artifacts/` directory. Check browser errors and external requests when changing asset loading. Avoid adding tests that merely repeat implementation details.

Keep relevant folder-local README instructions, controls, toolchain commands, asset provenance, and limitations current, following the documentation rules above. Report the behavior changed, verification performed, and any material limitations. Do not commit generated `dist/`, `node_modules/`, test reports, or screenshots.
