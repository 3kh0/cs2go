# Bullet impacts

Each bullet that hits the map plays its surface's CS2 impact particle system and leaves one of CS2's impact decals. The effects play in `apps/game/src/impact-effects.ts` on the particle runtime that the muzzle flashes also use (`apps/game/src/particles.ts`).

The data comes from the CS2 1.42.0.1 install (depot 2347770, manifest `5999080774450858427`), decoded with Source2Viewer CLI 21.2.7894. `source.json` pins the build and every VPK member that was read, with its CRC32, SHA-256 and size, plus the hashes of the files here. That covers:

- 88 `particles/impact_fx` systems;
- the 28 particle textures;
- 62 decal materials and their textures;
- the two particle models and their materials;
- `scripts/surfaceproperties_impact_effects.txt` and `scripts/decalgroups.vdata_c`.

Every member is in `game/csgo/pak01_dir.vpk`, except `materials/particle/ash_flecks.vtex_c`, which is in `game/core/pak01_dir.vpk`.

| File | Contents |
| --- | --- |
| `impacts.json` | `surfaces`: the effect, impact decal group and grazing decal group for every surface property that the six maps' collision uses. They are resolved along the `base` chain from `packages/simulation/src/data/surface-properties.json`, with `default` filling anything the chain leaves unset. `decalGroups`: each group's materials and weights. `decals`: each material's atlas cell, `DecalWorldWidth`/`Height` (inches), `DecalSizeVariance`, cutoff angle and reference colour. `systems`, `textures`: as in `effects/muzzle`, plus each system's constraints, particle constants (`flConstantRadius`, `ConstantColor` and the rest) and the `screenSpace` flag. `models`: the two particle models. |
| `*.webp` (particle textures) | One atlas per particle texture. Each sheet sequence is resampled to at most 16 frames at 128 px. |
| `decals-color.webp` | An 8 × 8 grid of 256 px cells. RGB is the decal's colour; A is its translucency. |
| `decals-detail.webp` | The same grid at 128 px, lossless. RG is each decal's tangent-space normal (x right, y up the image), flat where a material has none; B is its ambient occlusion. |
| `flecks3.glb`, `fleks_color.webp` | Mesh groups 0 to 4 of `models/particle/flecks3.vmdl`, the concrete and plaster chips. Each mesh keeps only positions, normals, UVs and indices. |
| `impact_puff.glb`, `dirt2_color.webp` | The four meshes of `models/particle/impacts/impact_puff.vmdl`, with `materials/effects/smoke_puff_dirt.vmat`'s colour texture. |

## Runtime

`particles.ts` ports the parts of ValveResourceFormat's particle simulation that these systems use. On top of what the muzzle flashes needed, it adds:

- per-system control points: a write reaches the system and the systems below it, as in Source 2;
- particle constants;
- `C_INIT_InheritFromParentParticles`, `NormalOffset`, `NormalAlignToCP`, `DistanceToCPInit` and `RandomYawFlip`;
- the decay, fade, clamp, ramp, oscillate, noise, rotate, expression, dot-product and distance-cull operators;
- `C_OP_DistanceBetweenCPsToCP` and `C_OP_SetControlPointToPlayer`;
- the random and time-varying forces;
- `C_OP_WorldTraceConstraint`, which traces against the map collision with bounce, slide, scatter, kill and stick;
- `C_OP_RenderModels`, with `SUBMODEL_AS_MESHGROUP_MASK`/`INDEX`/`BODYGROUP_SUBMODEL` mesh-group selection and the normal basis and pitch/yaw/roll turn.

The chips are lit solids tinted by the particle colour, using the fleck colour texture. The puff is unlit, with a fresnel fade toward its silhouette.

A hit picks a decal from its surface's group by weight. It gives the decal a random rotation and scales it by its size variance. A decal whose corners would hang off an edge shrinks, up to twice. Decals stay until the round starts or a new match begins (CS2 cleans up the map's decals at round start). They live in a ring buffer of 512, drawn in a single instanced call.

Decals are blended the way Source 1 blended its decals: mod2x, `result = 2 × decal × frame`. The shader divides the decal's colour by the material's reference colour. A decal therefore keeps the wall's own baked lighting, shadow and tint, and darkens or lightens the wall by how much the hole differs from the material around it. The decal's shading is divided by the flat wall's. Its ambient occlusion dims only the ambient part, as Source 2's does, and its normal map adds relief under the sun. The sun term is weighted by the baked sun visibility at the hit (`sampleSourceProbeSun`), so walls in shade show no relief that only sunlight would cast. The factor is encoded for the render target, sRGB on Dust II's canvas and linear in the other maps' HDR target, and tone mapping is skipped.

## Assumptions and approximations

The engine code that places impacts is not in the content depot, so these points are not settled by the game files:

- **Control points.**
  - CP0 is the hit point with its z axis along the surface normal. The puffs, `C_INIT_NormalOffset` and `impact_puff`'s `bOrientZ` all work along CP0's z.
  - CP1 is the hit point with its z axis along the shot reflected off the surface. Every CP1 reader ejects along +z: the chips' `VelocityRandom` (50 to 350 in/s along z), glass, dirt and the hemisphere-biased ricochet sparks.
  - CP5 is the viewer's position, which `C_OP_DistanceBetweenCPsToCP` reads to thin out distant impacts.
- **Grazing hits.** A hit more than 60° from the surface normal uses the surface's grazing group, with the image's up direction along the bullet's path on the surface. The 60° is the decal materials' cutoff angle; CS2's actual threshold is not known. A surface with no grazing group keeps its ordinary decal.
- **Decal size.** `DecalSizeVariance` scales a decal by up to ±¼ of its value. The real distribution is not in the shipped data.
- **Decal projection.**
  - Decals are flat quads 1 cm off the collision surface, not projected boxes, so they do not wrap around corners.
  - Parallax, specular, roughness and fog are not applied.
  - Decals with `F_BLEND_MODE` (scorch, upholstery) are blended like the rest.
- **Lighting.**
  - The mod2x reference is each material's own mean colour, not the colour of the wall the decal lands on.
  - Lit particle sprites take a light from 0.45 (shade) to 1 (sun), from the same sun visibility, rather than CS2's per-particle lighting.
  - The chips use three.js's scene lights rather than the map's light probes.
- **Collision and bouncing.**
  - The trace hits front faces only, as mesh traces do. A ray that starts inside a solid reports nothing, as in VRF.
  - A bounce that `flRandomDirScale` scatters into the surface is mirrored back out. Otherwise the particle would end behind the surface and fall through it, because a trace that starts inside a solid reports nothing. This is a deviation from VRF.
- **Not played.** The one reachable screen-space system (`impact_screen_smoke_small`, `m_bScreenSpaceEffect`) is not played, and `C_OP_ConstrainDistance`, which only that system uses, is not ported.
- **Multiplayer.** Multiplayer impact events carry no surface property, so the client probes its own collision under the hit point to find one.
- **Textures and the puff.** Atlases hold at most 16 frames per sequence. The puff's dirt mask (`TextureMask1`) is not applied.

## Regenerating

The scripts are not in the repository. These steps describe them; `source.json` records the inputs.

1. Decompile `scripts/surfaceproperties_impact_effects.txt`, `scripts/decalgroups.vdata_c` and every `particles/impact_fx/*.vpcf_c` with `Source2Viewer-CLI -i pak01_dir.vpk -f <path> -d -o <dir>`.
2. Collect the surface property names from the six maps' physics GLBs.
3. Resolve each name's entry along the base chain, follow each effect's `m_Children`, and export the systems as described in `effects/muzzle/README.md`, keeping `m_Constraints`, the `m_Constant*` keys and `m_bScreenSpaceEffect`.
4. Decompile each texture that a renderer draws first, and pack the atlases as for the muzzle flashes, reading clamp flags with `-a`.
5. Decompile the 62 decal materials with `-d`, which also writes their textures. Then bake `decals-color.webp` (colour, translucency in alpha, 256 px) and `decals-detail.webp` (normal x and y, AO; 128 px, lossless), and record each material's `Attributes` and mean opaque colour.
6. Export `models/particle/flecks3.vmdl_c` and `models/particle/impacts/impact_puff.vmdl_c` to glTF with `--gltf_export_format glb --gltf_export_materials`. Keep only the meshes and attributes listed above. Source2Viewer bakes the Source-to-glTF axis swap and inch-to-metre scale into the vertices, and the runtime undoes them.
7. Regenerate `source.json`, then run `bun run assets:prepare`.
