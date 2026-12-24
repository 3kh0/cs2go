# Grenade effects

HE, flashbang, molotov, incendiary and decoy effects. They play in `apps/game/src/grenade-effects.ts` on the particle runtime in `apps/game/src/particles.ts`.

The data comes from CS2 1.42.0.1 (depot 2347770, manifest `5999080774450858427`), decoded with Source2Viewer CLI 21.2.7894. `source.json` pins every VPK member that was read, with its CRC32, SHA-256 and size, plus the hashes of the files here.

| File | Contents |
| --- | --- |
| `grenades.json` | The particle systems, the texture atlas table and the fleck model, in the format of `effects/impacts/impacts.json`. |
| `*.webp` (particle textures) | One atlas per texture and colour treatment. A suffix after the name marks a sheet with a channel mix or colour lookup baked in. |
| `scorch.webp` | Two 256 px cells: `scorch1_color` for the HE and `molotovscorch` for fires. Only the alpha is used. |
| `flecks3.glb`, `fleks_color.webp` | Copies of the files in `effects/impacts`. |

## Runtime

- The HE plays `explosion_hegrenade_brief`, and the decoy's final pop is the same system at 0.35 scale.
- A fire's flames read their positions from snapshots in CS2. Here the points are rebuilt over the cells that burn in the simulation, settled on the floor, and revealed outward over 0.7 seconds. The shipped remnant system plays when the fire ends.
- Scorch marks multiply the floor's colour. A mark that would hang off an edge shrinks; an HE mark that still does not fit is cut into 36 squares that each lie on the floor below. The newest 192 marks stay until the round starts.
- Lights are spheres that brighten what is already drawn, using the scene's depth. At most six draw at once.

## Assumptions and approximations

- `flash_puff` and `he_dust` are not shipped systems. `flash_puff` is the HE's ground smoke without its heat layer. `he_dust` is a set of slow sprites over the shipped `wispy_steam_set` sheet, for the dust that hangs after the blast.
- Fire overbright factors are multiplied by 0.28, and saturated blue and cyan stops in the colour lookups are darkened, because this renderer has no bloom or exposure to absorb them.
- Sheets hold at most 16 frames per sequence at 128 px. Smoke breakup layers, motion vectors, feathering, desaturation, distortion and bloom-only renderers are not reproduced. HE smoke fades out near the floor instead of using depth feathering.
- `aircraft_blue.vtex` is not in the shipped VPK index, so `aircraft_white` stands in for it.
- The HE's `scortch_projected_cheap` material is a flat colour, so the shipped `scorch1` texture is used.
- Smoke and embers during a fire come from the remnant system's children.
- Light colours, strengths and radii were chosen by eye, and the lights cast no shadows, so they can reach through thin walls.

## Regenerating

The scripts are not in the repository. Export the systems and textures as described in `effects/impacts/README.md`, starting from the system names in `grenades.json`. Bake each renderer's channel mix and colour lookup into its sheet, add the two derived systems, regenerate `source.json`, then run `bun run assets:prepare`.
