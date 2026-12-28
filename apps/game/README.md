# Game frontend

Production runs at <https://cs2go.3kh0.net> as a prebuilt Docker Image application in Coolify. GitHub Actions builds `apps/game/Dockerfile`, smoke-tests it, and publishes `ghcr.io/3kh0/cs2go/client:latest` and `sha-<commit>` tags before requesting deployment. Coolify pulls the image without cloning this repository or building source. The workflow uses a partial, sparse checkout that excludes the asset tree; production assets stay on Cloudflare R2.

## Coolify configuration

Set the image repository to `ghcr.io/3kh0/cs2go/client`, tag to `latest`, container port to `3000`, health-check path to `/healthz`, and public domain to `https://cs2go.3kh0.net`. The image currently targets `linux/amd64`. Authenticate the deployment server to GHCR if the package is private. Configure a valid origin TLS certificate when using Cloudflare Full (strict).

The server honors the runtime `PORT` environment variable. If Coolify sets `PORT=80`, use exposed port `80` and health-check port `80`; alternatively set `PORT=3000` and use `3000` for both. The startup log reports the actual listening port.

Set these runtime environment variables in Coolify for Steam login:

- `STEAM_ORIGIN=https://cs2go.3kh0.net`
- `STEAM_SESSION_SECRET`: a stable secret of at least 32 characters. Preserve the existing value during migration to retain signed sessions.

The Bun server serves `/api/steam`, `/api/news`, static files, and `/healthz`. Hashed bundles receive immutable caching; HTML and the service worker require revalidation.

The generated service worker embeds the original built homepage for offline use. Online navigation stays network-first, so Cloudflare can inject per-request markup without breaking installation or changing the offline document. Bundles and assets still require matching revision hashes before they are cached. `bun run --cwd apps/game test:startup service-worker.spec.ts` exercises modified online HTML, cache reuse, offline navigation, and rejection of corrupted bundles in Chromium.

Offline play still requires the needed assets to have been cached online. The generated worker remains large, and Chromium temporary browser contexts can reject its registration with a storage error; those contexts fall back to network loading.

## GitHub Actions configuration

The `deploy.yml` workflow needs these repository secrets:

- `DHI_USERNAME` and `DHI_TOKEN` to pull the Docker base images.
- `COOLIFY_WEBHOOK`: the authenticated Deploy webhook URL from the frontend application's Webhooks tab.
- `COOLIFY_TOKEN`: a Coolify API token with Deploy permission scoped to the frontend and na1 match server. Enable API access in self-hosted Coolify settings. The na2 match server belongs to a separate Coolify team and uses its own token; see [server deployment](../server/README.md#deployment).

Keep the `ASSET_CDN_URL` repository variable pointed at the public R2 asset origin. The workflow waits for the independent asset sync service's verification receipt, and the Docker build checks the published manifest before bundling. See [asset publication](../../packages/assets/README.md).

The deployment request runs only after the client image passes its smoke test and both tags are pushed. Missing Coolify secrets or a failed request fail the workflow; the published image remains available for manual deployment. A successful request means Coolify accepted it, so check the application's deployment log and health status to confirm rollout. The workflow does not wait for rollout completion. To roll back, select a known-good `sha-<commit>` image tag in Coolify and redeploy; restore `latest` for automatic releases.

Vercel is no longer used by the repository deployment workflow. Its old GitHub credentials can be removed, and any remaining Vercel project or external deployment integration can be retired after verifying Coolify.

Turborepo remote caching is disabled in the root configuration so builds do not contact the previously linked Vercel cache. Local task caching and GitHub Actions Docker layer caching remain available.

## Input and HUD defaults

Mouse sensitivity uses CS2 units: each mouse count turns the view by `m_yaw`/`m_pitch` (0.022 degrees) times the sensitivity, which defaults to 1.25 and ranges up to 8 like the `sensitivity` convar. Pointer lock requests `unadjustedMovement` so Chromium skips OS pointer acceleration, as CS2's raw input does, and falls back to a plain lock where the browser refuses it. Settings saved before the change (0.002 radians per count) are multiplied by 5.2087 on load, and values above 1.54 in the old scale clamp at 8.

The crosshair defaults to CS2's `cl_crosshair_length` 8, `cl_crosshair_gap` 4, `cl_crosshair_thickness` 2, green (`cl_crosshaircolor_r/g/b` 0, 255, 0) at full alpha, no center dot and a black outline. The values are CSS pixels; CS2 references them to a 1080-pixel screen (`cl_crosshair_screen_height`), which is not applied here. The dynamic gap adds the weapon's current inaccuracy, projected through the camera, beyond its standing value; whether CS2 subtracts that standing value is not verified.

The death banner stays up for the mode's `spec_freeze_time`: 2 seconds in competitive and deathmatch, 3 in casual and practice. The 0.8-second death animation and 0.3-second freeze-cam travel (`spec_freeze_deathanim_time`, `spec_freeze_traveltime`) are not modeled.

Every value above comes from the convar dump pinned in `packages/simulation/README.md` and the mode cfgs in `packages/simulation/src/data/game-modes.json`.

## Settings menu

The tabs, section titles, row names and measurements follow CS2 1.42.0.1's `panorama/layout/settings/*.vxml` and `panorama/scripts/settingsmenu*.vts`. `src/settings-rows.ts` builds the rows from a list and binds them to `game.settings`; `src/settings-tabs.ts` holds the lists. As in CS2, the crosshair page has a preview over map screenshots and the viewmodel has none.

These parts are ours. Browser and performance controls (render scale, occlusion culling, startup CPU use, GPU help) sit in Video. Field of View, the viewmodel sliders, Auto Bunnyhop and Play As sit in Game. The page background is the Play menu's `rgba(20, 20, 20, 0.4)`; CS2's own settings page is darker, at 75% black. The Classic viewmodel position (68, 2.5, 0, -1.5) was entered from memory and is not checked against a CS2 file. Follow Recoil, sniper sight width, the grenade line-up crosshair, Telemetry and the New tab are not implemented.

## News menu

The News page (`src/news-menu.ts`, `src/news-menu.css`) follows CS2 1.42.0.2's `panorama/layout/mainmenu_news.vxml` and `panorama/styles/mainmenu_news.vcss`. `news-feed.mjs` serves `/api/news` (in Vite dev/preview and `client-server.mjs`), fetching Steam's `store.steampowered.com/events/ajaxgetpartnereventspageable/` feed for app 730, skipping patch-note entries (`event_type === 12`) as `client.dll` (`CUiComponent_Blog`) does, proxying validated `clan.fastly.steamstatic.com` capsule images on the same origin, and linking each card to `https://www.counter-strike.net/newsentry/<gid>`.

## Homepage scenery

Each map's background is one still of CS2's own menu scene, `maps/de_<map>_vanity.vpk`, seen from the scene's `cam_default` camera, because that camera barely moves. The stills are taken in CS2, so color, light and static haze are the game's own. `src/home-backdrop.ts` places the still, sun and measured light around the live agent, and the menu fades to black while it switches. Dust II also draws its drifting haze, dust and blowing paper live over the still, with the hidden street model supplying depth.

To rebake, export the scenes with Source2Viewer-CLI into the ignored `artifacts/cs2/vanity/`, next to a full CS2 install so every material resolves:

- `<map>/`: `-i maps/de_<map>_vanity.vpk -f maps/de_<map>_vanity.vmap_c -d --gltf_export_format glb --gltf_export_materials --gltf_textures_adapt`
- `entities/<map>.txt`: the decompiled `default_ents.vents_c` from the same VPK
- `files/`: the `.vpost` files named in `bake.py` and the sky materials named in `scene.py`, decompiled with `-d` from `pak01_dir.vpk`
- `textures/`: PNGs of any `g_tColor*` and `g_tHeight*` textures the glTF export leaves out, in one flat folder
- `tiles/<map>-<0..19>.png`: overlapping zoomed stills. Start CS2 windowed at 1920x1080 with `-insecure -netconport 29017`, then run `python3 scripts/bake-home-backdrops/capture.py "<grab command>" [map ...]`, where the grab command saves CS2's screen under the name it is given

Then run `uv run scripts/bake-home-backdrops/bake.py [map ...]` and `bun run assets:prepare`. `BLENDER` sets the Blender binary, and `--keep-render` reuses the last renders.

- Blender renders only the depth, which drives the blur of distant parts, and the light around the agent. The blur radius was matched to CS2's menu by eye.
- Plants, water and smoke do not move, and the menu pet is left out.

## Inspect scenery

The picture button on the inspect bar lists CS2's 15 inspect scenes, and `cs2go-inspect-scenery` in local storage keeps the choice. "Main menu" follows the homepage scenery, as in CS2. `src/inspect-scenery.ts` draws the background and `src/inspection-lighting.ts` lights the item from `packages/assets/public/models/inspection-lighting/`.

A background is a still taken in CS2 with the camera of the item on show. `inspect.js` gives guns seven cameras by class (`weaponCameras` in `src/data/weapon-inspect-cameras.json`), and the first-person view uses a wider lens with everything in focus. A weapon's character view has its own camera, `cam_char_inspect_wide_intro`. `placement` in the same JSON file shifts items that CS2 does not center, measured from its screenshots. Water, plants and dust do not move.

To rebuild, fill `artifacts/cs2/inspect-src/` with Source2Viewer-CLI output:

- `maps/<map>_vanity/`: from `maps/<map>_vanity.vpk`, `entities/default_ents.vents_c` decompiled and the `cubemaps/` array as EXR
- `lighting/`: the `.vpost` files the entities name, decompiled, with each color correction as `.raw` next to it
- `plates/<map>-<shot>.png` and `-wide.png`: start CS2 as for the homepage tiles, then run `uv run --with numpy --with openexr --with pillow scripts/bake-inspect-scenery/capture.py "<grab command>" [map ...]`

Then run `uv run scripts/bake-inspect-scenery/bake.py [map ...]` and `bun run assets:prepare`.

## Match menu

Escape opens the match menu (`src/pause-menu.css`), laid out from CS2 1.42.0.1's `mainmenu.vxml`: Resume game, Choose team, Call vote and Exit to main menu over the scoreboard. CS2's Report server button is left out. The home page's top bar stays up over it and over Settings, Inventory, Loadout, Store and News. It is the same element: `match-menu-open` on `body` shows the header of the hidden `#menu`, without Play and Quit.

`src/match-vote.ts` holds the vote menu and the vote panel. F1 and F2 answer a vote. Offline, Change Map restarts the match on the chosen map at once and there is nobody to kick. The server rules are in `apps/server/README.md`. Icon provenance is in `packages/assets/public/ui/pause/source.json`.

## Store and inventory

The inventory lists what is owned and STORE lists everything there is, for free. The loadout offers every owned weapon, knife, glove and agent for the selected team, newest first, followed by the defaults. Both are `#skin-menu`; `data-store` marks the store. Pressing a store item opens a menu with only Inspect, since nothing else applies before it is owned. Its inspect screen follows, where GET puts it in the inventory and stays on the screen. Wear and pattern can be set in the three-dots menu there before pressing GET, and are fixed afterwards. Each GET of a finish, pair of gloves or case adds another copy, while one of each agent and music kit is enough. Stock weapons, and the default agents, gloves and music kit in their own sections, are always owned.

Finishes and knives are kept in `cs2go-local-inventory`. `src/owned-cosmetics.ts` keeps agents, gloves and music kits in `cs2go-cosmetics-v1`; the first time it runs, it adopts what was already equipped. `src/new-items.ts` remembers in `cs2go-new-items-v1` what GET brought in and shows the count below INVENTORY. Opening the inventory presents those items in `src/new-item-popup.ts`, after CS2's `popup_acknowledge_item`: its sizes, sounds and rarity colors are native. `src/new-item-backdrop.ts` ports the particle systems of the `ui/acknowledge_item` scene (the flash, constellation, radar, rays, smoke and dust) with their textures, counts, lifetimes and curves. The brightness of each, the curl noise and the entrance's timing were matched by eye to a recording, and the constellation's second set of trails is left out because it faces the camera and fades. With reduced motion the flash is skipped and the scene stands still. The page covers the game's canvas, so `drawInset` draws the item in a corner of it and the popup copies that. Case drops and Steam imports are not presented.

Agents, gloves and kits have catalog pages of their own in the store (`src/cosmetic-menu.ts`, `src/music-kit-menu.ts`), which also show the inspect screen for the inventory.

## Cases

`src/case-menu.ts` lists all 42 weapon cases in the store and the owned cases and keys in the inventory, and runs the opening, `src/case-preview.ts` draws the case, and `src/cases.ts` holds the odds and rolls over the generated `src/data/cases.json` (see `packages/assets/public/cases/README.md`). Inspecting what is in a case shows its place in the list and arrows to the previous and next item, as `popup_inventory_inspect.js` does: the rare special item counts but cannot be reached. Every owned key and case has its own card. An opening uses one key and one case. Select a spare key to get a matching case directly from Inventory. Escape or Close returns to the key. Keys are free too, but come from the page of an owned case and not from the store. The store hands out 1 to 20 cases at a time. GET KEY hands out 1 to 20 and only shows without a key. `cs2go-cases-v1` in local storage keeps the keys by kind, the cases and the last 200 pulls, plus every glove pull, which are stored nowhere else. A pull is saved and put in the inventory before its animation starts. Press Escape during the opening or scroll to skip directly to the NEW ITEM popup for that drop. Every drop is its own item in `cs2go-local-inventory`, marked with the time it was unboxed (`at`), so duplicates keep their own wear and pattern.

The timing, tick times and tile sizes come from CS2's `popup_capability_decodable` script and styles. The scroll easing, the overlay opacities and the camera waiting at `cam_case_intro` once there is a key were measured from a 60 fps recording of CS2, because the stylesheet's curve and opacities do not match what the game shows. StatTrak is left out. The case can be spun by dragging, although `inspect.js` sets `mouse_rotate` to false for it. The page does not show the odds. The eSports cases have no model in CS2 either, so their picture is shown and the scroll starts without an opening.

Cases use 3D scenery from the selected vanity map, viewed through `cam_case_intro`, `cam_case` and `cam_case_open`. The camera and case move together through the scene. The renderer applies depth of field to scenery and animates Cache grass. The models cover the camera path only. Vertex lighting, material blends, distant sky, wind and contact shadows approximate CS2.

To rebuild, use Source2Viewer-CLI 21.2 on each `maps/<native>_vanity.vpk` in the case scene source manifest. From a scratch directory under `artifacts/`, export `maps/<native>_vanity/world.vwrld_c` with `--gltf_export_format gltf --gltf_export_materials -o <native>` and decompile `maps/<native>_vanity/lightmaps/irradiance.vtex_c` into the same directory. For Cache, also export `maps/de_cache_vanity/worldnodes/n0_lr0_clutter` with the same glTF flags and save the `-a` dump of `maps/de_cache_vanity/worldnodes/n0.vwnod_c` as `de_cache-node.txt`. With gltfpack 0.24 on PATH, run `uv run <repo>/scripts/bake-inspect-scenery/case-world.py <native> ...` from that directory. The importer uses the checked-in material list and RGB gains measured from CS2. Check the views again if the map changes, then run `bun run assets:prepare` and `bun run assets:verify` at the root.

## Steam inventory

A sync, or an imported file, turns Steam items into the game's own. `steam-inventory-data.mjs` reads the inventory pages and `translateSteamItem` in `src/steam-inventory.ts` finds each counterpart: weapon cases and keys, finishes, knives, gloves, agents and music kits. The item certificate (property 6) names the exact paint, which is the only way to tell Doppler phases apart; without one, items match by name and a Doppler stays without a counterpart. StatTrak items become the plain ones.

Finishes go to `cs2go-local-inventory` marked with their Steam asset id (`steam`), cases and keys to `steam` in `cs2go-cases-v1`, and gloves, agents and kits are read from the `cs2go-steam-inventory` snapshot. Each sync replaces what the last one brought. A case or key used here is remembered in `used`, so a sync does not bring it back. Stickers, capsules, graffiti, medals and charms are only shown. Signing out removes the Steam items except those that are equipped.

## Inventory search

`src/inventory-search.ts` runs the search field of every inventory page. While nothing matches, it suggests five items: the best of a few kinds, then the best of the rest. The sort menu has CS2's Newest, Quality, Alphabetical, Type, Collection and Equipped.

## Match loading

`src/match-loading-slides.ts` follows `panorama/scripts/loadingscreen.vts`: a random first image that settles from 110% scale, then the next one every 4 seconds with the location name from `loadingscreen_title_*`. CS2 ships no titles for Cache. Image provenance is in `packages/assets/public/ui/loading/source.json`.

`src/match-loading.ts` lays the side panel out from `loadingscreen.vxml`, with CS2's `SFUI_Rules_*_Loading` text and `LoadingProgress_CSFunLoading*` status lines. The text says team collision is on for online casual, because the match server collides teammates in every mode. The number in "Compiling N shaders" counts the remaining compile batches.

## Scoreboard

`src/scoreboard.ts` uses the default columns of CS2 1.42.0.1's `scoreboard.vxml`. Casual shows money, kills, deaths, assists, MVPs and score, with no round timeline. Competitive shows headshot percentage and total damage instead of MVPs and score, player colors, half scores and the 24-round timeline with a trophy on the earliest round that can win the match. The casual score is two points per kill and one per assist; CS2's objective points are not counted. Deathmatch keeps its own columns. Mode icon provenance is in `packages/assets/public/ui/modes/source.json`.

## Match end

`src/end-match.ts` plays the sequence from `panorama/layout/endofmatch.vxml` and its `endofmatch-*` panels: a black fade, the result panel for 5 seconds, the local team's top five (top three in deathmatch) with stat cards, then the map vote. `src/end-match-lineup.ts` poses the agents in the loaded map with CS2's `celebrate_*` and `defeat_*` clips. `src/end-match-stage.ts` places them and the camera from each map's `end_of_match` entity and the shared `prefabs/misc/end_of_match` map (`src/data/end-match-stage.json`): a 60 degree 4:3 horizontal FOV, players at even steps along a 260-unit line, and a camera that drifts along a three-node arc for about 29 seconds. The even spacing and the per-node speed easing were read from the 1.42.0.1 `client.dll`. The client's depth of field is not reproduced. Art and sound provenance is in `packages/assets/public/ui/endmatch/source.json`.

- Offline, the player's pick wins the map vote immediately and an expired timer picks at random. Online, the match server counts one vote per player and moves the lobby (see "Map vote" in `apps/server/README.md`).
- `MatchStatsTracker` in `packages/simulation/src/match-stats.ts` counts damage, assists and accolade totals for offline play and the match server, which sends them as `PlayerState.stats`. The field is optional: with an older server the cards fall back to kills and deaths.
- CS2 chooses accolades on its servers and does not ship the rules. `src/match-stats.ts` uses the shipped titles with its own ranking order.
- An assist needs more than 40 damage, and ADR counts at most 100 damage per enemy life.
- The scoreboard starts hidden so it does not cover the lineup. Space toggles it.
- XP, rank and item drop panels are not implemented.

## Viewmodel animation

Firearm clips play at the native rate: every clip node in CS2 1.42.0.1's `animation/graphs/viewmodel/viewmodel_gun.vnmgraph` and its per-weapon overrides sets `m_flSpeedMultiplier` to 1.0, and the graph's only scale node scales bone poses, not time. Shot, inspect, draw and silencer durations therefore equal the clip lengths, as knives already did. Reloads and deploys stretch their clips to the shipped `weapons.vdata` seconds, independent of this rate.

## First-person body

`src/first-person-body.ts` keeps the local player's own agent in the world at the player's origin, as CS2 does: looking down shows the agent's legs and feet, which animate with the native locomotion clips for walking, running, crouching and jumping, and the body casts its shadow on the map through the same moving-sun caster path as the bots. Rigs face +Z at rotation 0, so the body takes the camera yaw plus π.

CS2 1.42.0.1 hides nothing by bone. It renders the local body through dedicated `FirstpersonLegsPrepass`, `FirstpersonLegsPass1` and `FirstpersonLegsPass2` layers, and a vertex and fragment patch on the body's own materials ports that path. The values below were read from the installed build (PatchVersion 1.42.0.1): shaders decompiled with Source2Viewer-CLI 21.2 from `shaders_vulkan_dir.vpk`, and constants disassembled from `game/csgo/bin/win64/client.dll`, where render attributes are referenced by their MurmurHash2 tokens (seed `0x31415926`, lowercase name).

- **Vertex distortion** (`csgo_character` and `csgo_legs_prepass` VS, active while `FirstpersonLegsFade > 0`). With `posOs` the posed vertex in object space (inches, Z up) and `f` the view forward, `t = pow(saturate((posOs.z + 1) * 0.0125) * 0.5 * saturate(-f.z)^2, 1.5)`, then `clip.xy *= 1 + 5t`, `clip.y -= 200t`, `clip.z -= 40t`, and the world normal is bent by `+0.5` Z whenever `t > 0`. Higher parts of the body, the more you look down, are enlarged and pushed below the bottom edge of the screen, which is why the thighs stream off the bottom of the view. Clip units are converted from inches to metres, and the depth offset doubles for three.js's `[-w, w]` depth range.
- **Prepass mask** (`csgo_legs_prepass` PS): a fragment survives only if `6 * smoothstep(fade - 35, fade, |eye - posWs|) * step(0.8, dot(normalize(posOs - (0, 0, 55)), (0, 0, -1))) - 1.5 + blueNoise >= 0`. Only a downward cone of about 37° below a point 55 units up the body's axis is ever drawn, so the torso, arms, head and hip core never appear, and the body dithers out as it nears the eye. The colour passes draw against that prepass's depth; here the same test discards directly in the colour shader.
- **Fade distance**: for the local player client.dll sets `FirstpersonLegsFade = 38 + 12 * clamp((-0.85 - f.z) / 0.1, 0, 1)`, so 38 units at shallow pitch and 50 when looking steeply down.
- **Visible angle**: `r_csgo_gpu_opt_firstpersonlegs_visible_angle` defaults to 40, and the legs layers are skipped until the view pitches 40° below the horizon. Above that, only the shadow is drawn.
- **Depth direction and near plane**: CS2's projection maps the near plane to depth 0 and the far plane to 1. The builder at `client.dll+0x1751340` reads the view's near plane at offset `0x20` and far plane at `0x24`, and its infinite-far variant (far `+Infinity`) gives `z = d - near`. So `clip.z -= 40t` pulls raised parts toward the near plane: they win depth tests against the floor, and a vertex is clipped once `d - 40t` falls below the near plane. Before creating the `FirstpersonLegsPass1` layer, client.dll adds `r_csgo_firstpersonlegs_nearz_offset` (0.1) to that near plane, and `fov_cs_near_z` is 6.5, so the legs are clipped at 6.6 units. That test is done per fragment here, because this camera's own near plane is closer.
- **Dither**: the mask's noise is `BlueNoise.Load(int2(SV_Position.xy) & 255).y`, the green channel of `textures/dev/blue_noise_256.vtex`, which `scenesystem.dll` binds as `BlueNoise`. `packages/assets/public/effects/first-person-legs/` ships that channel byte for byte. It is read with `texelFetch` at the same top-left pixel coordinates, so each screen pixel gets the same threshold as in CS2 at the same resolution.
- **Weapon**: `csgo_weapon` has no `FirstpersonLegsPrepass` mode and never reads the legs fade, so the carried weapon is never drawn in first person. It uses the player's held weapon and silencer state, which also choose the native knife, pistol or rifle locomotion, as on the bots.

These parts are approximations:

- Shadow maps draw with three.js's own depth material, so the shadow shows the whole undistorted agent. A CS2 screenshot of the local shadow shows the same, but the game files do not say whether the local shadow comes from a separate undistorted draw. The carried weapon casts a shadow; `csgo_weapon` has a depth mode, but nothing found pins whether the local player's world weapon reaches the shadow pass.
- The legs pose comes from this project's playback of CS2's native agent clips, not CS2's full animation graph, so layering and leaning can differ.
- CS2's cone test would cut a raised knee open, so vertices skinned to the legs skip it here, vertices skinned to the arms never draw, and the cone's top lowers with the crouch.
- The jump clip lifts the feet into view. 60% of the lift above ankle height is removed for the first-person body, so the legs hang below the eye. The amount was chosen by eye, not read from CS2.

Materials shared with other rigs are cloned before patching, and the body's meshes ignore raycasts.

Switching between clips blends the previous pose over the graph's global transition time into the new state: 0.2 seconds into idle, reloads and the silencer actions, 0.3 seconds into inspect, and none into shots and deploys. A shot that interrupts an inspect blends over 0.1 seconds, the time on the graph's `Actions` transition; that mapping and the 0.2-second fallback for the R8's `prepare` are an interpretation of a nested graph whose layers are not replicated here.

## Foot placement

`src/foot-ik.ts` sets living soldiers' feet, and the first-person legs, on the map after the animation mixer runs. It samples `MapCollision.floor` under each foot within 18 inches of the soldier's origin, lowers the hips when a foot has to reach a lower step (up to 12 inches), and solves each leg as two bones that bend in the plane the clip already bends them in. Feet tilt to the ground's normal, up to 35 degrees.

Placement is full up to 1.2 m/s, fades out by 5.5 m/s, and is off in the air and on ladders. Bots that are off screen or more than 40 m away are skipped. In multiplayer the hips drop at most 2 inches, because the server's hit capsules do not follow them, so a foot can still hang above a deep step there. The clip's own pose is restored before every mixer update; a ragdoll starts from the placed pose. These limits and speeds were chosen for this project and are not CS2 values.

## Grenade effects

`src/grenade-effects.ts` plays the HE, flashbang, fire and decoy systems on the shared particle runtime (`src/particles.ts`), and adds scorch marks and lights. `src/flash-blindness.ts` covers a flashed player's view with white, which clears to a still of the frame they were flashed on and then to the live view. Sources and approximations are in `packages/assets/public/effects/grenades/README.md`. With effects detail on low, the lights are off.

## Tracers

`src/data/tracers.json` holds each firearm's `m_szTracerParticle` system and `m_nTracerFrequency` from CS2 1.42.0.1's `scripts/weapons.vdata`, resolved through the `_base` chain. A shot draws a tracer when its frequency is nonzero and the shot's bullet number is a multiple of it. The bullet number counts from 1 at a full magazine, as in `CCSPlayer::CreateWeaponTracer` in the cstrike15 source (commit f82112a), where it is `GetMaxClip1() - Clip1() + 1` before the clip is decremented. Rifles, SMGs and the AUG/SG 553 use 3, so the third, sixth and ninth bullets draw; pistols, shotguns, snipers and machine guns use 1; the MP5-SD uses 0. Silenced weapons fire in the secondary mode, whose frequency is 0 for the M4A1-S and USP-S. Multiplayer shot events carry the bullet number as `bullet`.

The trail look comes from the matching native system, with the values pinned in `packages/assets/public/effects/tracer-source.json`. The SMG, machine gun and AUG/SG 553 systems are rope graphs, which the browser renderer draws with the assault-rifle trail. CS2 may phase the cadence differently from the CS:GO source; this code assumes it carried over unchanged.

## Ragdoll worker

Corpse ragdolls are solved in a module worker (`src/ragdoll-worker.ts`) so a burst of deaths does not stall the 128 Hz simulation. `src/ragdoll-host.ts` sends each new ragdoll's solver state, a query-only copy of the map collision (`MapCollision.snapshot`), and later door/breakable changes (`syncState`, keyed by `MapCollision.revision`), then batches one step message per frame. Bones are posed from the latest returned state, so a body trails its solver by about one frame. Where workers are unavailable or the worker errors, ragdolls continue on the main thread from their last returned state.

## Native uniform blocks on ANGLE D3D11

On Windows, Chromium browsers and Firefox run WebGL through ANGLE on D3D11. ANGLE turns a uniform block whose only member is a large array (50 or more elements) into a StructuredBuffer. Each StructuredBuffer takes a fragment texture (SRV) slot after the samplers. ANGLE sizes that slot table at 16 and doesn't check it, so a program with more than 16 samplers plus structured buffers crashes the GPU process. Before this workaround, Nuke and Inferno reached 17 and Cache 18; Mirage peaks at 15, Vertigo and Dust II at 16.

The workaround applies only when the renderer reports D3D11, or hides its backend (`nativeAngleD3D11Guarded` in `src/native-angle-srv-budget.ts`). Vulkan, Metal and OpenGL keep their existing declarations. Firefox on Windows reports a `Direct3D11` renderer (with a generic GPU name), so it gets the workaround; Cache loaded and rendered there without a crash.

- **Reflection field:** sized to the device's `MAX_UNIFORM_BLOCK_SIZE` (64 KiB on D3D11), so large maps keep one block instead of two. That alone keeps Nuke and Inferno at 16.
- **Final compile hook:** a hook on map and sky materials preprocesses the fragment shader with three.js's feature macros and counts the samplers it actually references. If samplers plus single-array blocks would exceed 16, it adds a trailing `vec4` member to the fewest blocks needed, which makes them ordinary constant buffers. It pads the same blocks in the vertex shader, because a block shared by both stages must match. When a condition or array size can't be evaluated, it counts conservatively. The uploaded groups always carry the extra `vec4`, so padded and unpadded programs share buffers.
- **Environment parameters:** on D3D11 these use one small block per distinct parameter set (`NativeEnvironmentParameterField` with `compactBlocks`), with individually named `vec4` members and constant accesses. The block has no array, so it never takes a slot. It also avoids padding the shared 4095-row bank, whose dynamic indexing makes FXC compile very slowly. three.js r187 binds each block at its program's own block index, so the number of these blocks isn't limited by `MAX_UNIFORM_BUFFER_BINDINGS`.

Padding a reflection block costs FXC compile time, so only the programs that need it pay it; on Cache those are its 16-sampler materials. In development builds, `src/native-angle-srv-audit.ts` checks every linked program on the main and render-worker renderers. It warns in the console when a program's fragment samplers plus single-array uniform blocks (any block name, 50 or more elements) exceed 16. On a backend where the guard is off (Vulkan, for example), it leaves out the blocks the guard would pad, so the warning means D3D11 would still crash with the guard applied. Production builds don't include it.

## Shader compile time on ANGLE D3D11

On D3D11, ANGLE compiles every program with FXC, which takes far longer than the Vulkan path (a typical 100 KB map fragment shader took about 3 s). Two things keep the count and the cost down:

- **Shared programs:** three.js shares a program between materials whose `customProgramCacheKey` matches, so a key should include only what changes the generated source. Layered blend materials key on which texture bindings alias one another (`sourceLayerAliasPattern`), not on the texture names. Static overlays key on their mode and animation constants. Before this, Dust II's blend materials alone compiled about 110 programs whose source was identical apart from `SHADER_NAME`.
- **Cube seam filter:** `sourceCubeSample` (also reused by map fog, glass fog and parallax) filters across cube faces near face edges. FXC inlines every function call, so the unrolled form (2 mip levels × 4 corners × up to 3 cross-face taps) made it the costliest code in most map shaders. It now runs as one loop with a single tap and a trip count FXC can't fold. A random-direction comparison on D3D11 and Vulkan matched the old version within 1e-6. Near face edges, the loop costs about 0.03 ms more per 512×512 pass on the test rig.

On the Windows test rig (Chrome, D3D11, fresh profile, run alone), the menu became ready in 47 s instead of 120 s and Nuke loaded in 57 s instead of 181 s, with 428 programs instead of 551. To profile a load, record each linked program's sources and recompile them one at a time in a page launched with `--disable-gpu-program-cache --disable-gpu-shader-disk-cache`, adding a unique `#define` so no cache answers.

## Render worker (opt-in)

Add `?renderWorker` to the URL to draw the native map in a module worker (`src/world-render-worker.ts`) with its own `WebGLRenderer` on an `OffscreenCanvas`. It loads the same map through `loadNativeMap` (`src/worker-shims.ts` swaps `TextureLoader` for `ImageBitmapLoader`) and renders it with water, effects, coverage, local lights, cables, sky and PVS culling. Each frame it returns one opaque RGBA8 `ImageBitmap` twice the frame width (`src/world-frame-codec.ts`). The right half holds linear view depth in 24-bit fixed point. The left half holds color in one of two forms:

- Display (maps without an HDR frame composite, such as Dust II): the map's own tone-mapped, sRGB-encoded and graded output, exactly as the main canvas path draws it. The worker renders into an RGBA8 target that three.js treats as display-referred (`isXRRenderTarget`, explicit `RGBA8` internal format), so its programs have the same sources as the main thread's.
- HDR (maps with a frame composite): exposure-scaled linear color through an invertible Reinhard/gamma curve.

`src/world-render-host.ts` posts the camera, door states, breakable changes and water contacts for frame N. It then draws frame N-1 at the camera pose the worker used. The map scenery and skybox are hidden on the main thread. Through the smoke compositor's `beforeOpaque` seam, one fullscreen pass writes the color and a `gl_FragDepth` rebuilt for the current pass's projection, so smoke, actors, decals and the viewmodel depth-test against the map. Display frames are copied unchanged. HDR frames take the map's output transform, which the HDR composite target disables. Static sun shadows that actors receive still refresh on the main thread. The refresh pass renders into a 1x1 target, and its camera sees only a spare layer that holds just the shadow-casting lights, so it draws nothing but the shadow map. An override material over the map instead compiled one program per kind of map object.

Start-up: the worker loads the map right away but compiles only after the main thread's shader warm-up (`assetsReady`). Display-mode programs then reuse the GPU process's compiled binaries instead of compiling a second variant. On the Windows test rig with a fresh profile, the worker was ready about 7 s after `assetsReady`, against 50–85 s when it compiled linear variants concurrently. Most of that time is one hidden 1x1 frame that compiles shadow and depth programs. Like `Game.warmUp`, the worker also prepares the native effects and coverage roots and the 3D skybox (`warmSourceSky`). Without those, the first frame of a match took 3.8 s in the worker, and the shared GPU process stalled the main thread for 1.6 s. With them, that frame takes about 60 ms.

Water and effects compile their linear scene-capture variants in the worker on first use; the stale-frame fallback below keeps the view moving meanwhile. Compiling them ahead (in the background, after a match had started, or in batches of 8) blocked the main thread's own draws for about 20 s through the shared GPU process, and made match loading 23 s slower.

three.js keys the blit's program on its output target: the canvas gets the output transform, a render target stays linear. The smoke depth pass is the first blit into a target, so `warmBlit` compiles both variants outside a frame once the first worker frame arrives. Compiled mid-frame, the target variant doubled the first smoke's hitch (about 490 ms against 230 ms without the worker). Frame replies carry the worker's program count (`stats.programs`), so first-use compiles during play show up there.

Moving-sun shadows: each request also carries the main thread's moving-sun casters (bots, bodies, dropped items: meshes with `sourceSunDynamic` on the moving-sun layer, outside the map root). Geometry (position, index, skin attributes) is sent once per `BufferGeometry`. After that, each frame sends world and bind matrices plus each skeleton's bone matrices. The worker mirrors them as shadow-only meshes on the moving-sun layer, so their shadows fall on its map. Alpha-tested cutouts cast solid shadows there.

Fallbacks:

- Until the worker is ready, the main thread draws the map.
- A request outstanding for more than 120 ms counts as stale, and the main thread draws the map until the next frame. That late frame is dropped rather than shown at its old pose.
- More than 20 late frames within 10 s disable the worker for the session.
- After a resize, the previous frame stretches to the new size until the worker answers at the new size.
- A lost worker WebGL context starts a replacement worker, up to 3 times; the main thread draws the map meanwhile. Calls on a lost context can throw before `webglcontextlost` fires, so errors on a lost context also count as a loss. In testing, the replacement was ready and rendering within about 2.5 s.
- Any other worker error disables the worker.

Limitations:

- The view lags one frame (accepted).
- The map is resident on both threads.
- The main-thread fallback draw can hitch (about 250–500 ms in testing) when it first draws the map after a long stretch of worker frames.
- Checked on the Windows rig: at a 3840×2160 drawing buffer, frames held the 128 FPS cap with no stale frames, and the bitmap upload plus blit took about 0.1 ms of main-thread time. Online play against a local match server also uses worker frames; remote players were not part of that test. The production build serves the worker chunk from the service worker's precache.
- Door swings refresh the static sun shadow on both threads. Measured on Dust II with a refresh forced every frame: 6–8 ms median frames with the worker, 15–18 ms without.
- The muzzle-flash point light lives in the viewmodel scene and lights only the viewmodel, in both paths.
