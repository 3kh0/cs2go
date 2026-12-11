# First-person legs

`blue-noise-256-g.bin` is the dither texture for the local player's legs, used by `apps/game/src/first-person-body.ts`. It holds the green channel of CS2's `textures/dev/blue_noise_256.vtex_c` from `game/core/pak01_dir.vpk`: 65,536 bytes, one per texel, rows top to bottom. `source.json` pins the install (PatchVersion 1.42.0.1, depot 2347770, manifest `5999080774450858427`) and the SHA-256 of the input and output.

## Why this texture

`csgo_legs_prepass` reads `g_tBlueNoise.Load(int2(SV_Position.xy) & mask).y`, where `BlueNoise` is a render attribute. In `game/bin/win64/scenesystem.dll`, the code that registers `textures/dev/blue_noise_256.vtex` then fetches the `BlueNoise` attribute (MurmurHash2 token `0x88243422`, seed `0x31415926`) and reads its width with a default of 256, which sets the pixel mask to 255. It is the only blue-noise texture in the shipped archives. The texture is `VTEX_FORMAT_RGBA8888`, 256 by 256, with one mip level, and the shader samples it as linear data.

The `.vtex_c` stores its 262,144 pixel bytes uncompressed after a 2,004-byte header. Every channel of those bytes matches Source2Viewer's PNG export of the same texture in the same row order, and the green channel has exactly 16,384 texels in each quarter of its range. Only green is kept. The other channels are not read, and alpha varies per texel, so a PNG with alpha would lose precision when the browser premultiplies it.

## Regenerating

1. Extract `textures/dev/blue_noise_256.vtex_c` with `Source2Viewer-CLI -i game/core/pak01_dir.vpk -f textures/dev/blue_noise_256.vtex_c -o <dir>`.
2. Take the last 262,144 bytes of the file and keep every fourth byte starting at offset 1 (green).
3. Check the SHA-256 against `source.json`, then run `bun run assets:prepare`.
