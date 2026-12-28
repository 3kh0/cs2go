# New item popup

The three sounds of CS2's new item popup (`popup_acknowledge_item`), from depot 2347770 manifest `2937179926468589707` (CS2 1.42.0.2). They were read from `pak01` with Source2Viewer-CLI 21.2 and encoded with `ffmpeg -c:a libopus -b:a 96k`. Valve owns the originals. Gains come from `soundevents/game_sounds_ui.vsndevts_c`: open 0.3, scroll 0.4 and accept 0.5.

| File | Source under `sounds/ui/panorama/` | Decoded WAV SHA-256 | Output SHA-256 |
| --- | --- | --- | --- |
| `open.ogg` | `inventory_new_item_01.vsnd_c` | `8af5c757e0c081994077763c3c223d50ec3d71d14b3b653bdfadaf60ea558b45` | `8d42f82540fa0ac6788c9f2a850fed79e264b9774af51cbd055fd1d56113952a` |
| `scroll.ogg` | `inventory_new_item_scroll_01.vsnd_c` | `288b180f643cd86d4b08fa6b9843c7ab23d7d8ac5d72c845543cf25571ff2363` | `6a278e2f2684bbceca8fbbc5aa9949ebdbe319086066704a696022cf6f59d0f7` |
| `accept.ogg` | `inventory_new_item_accept_01.vsnd_c` | `56908e8ae12ccc83a1f59cb1fac3501aa59f45eaa6594e4b17201a11bb178cf8` | `500ca243d365db48a38679cf70ca1112cab31064255a2d87e870df7639a59adc` |

## Background textures

The textures of `particles/ui/ui_item_present_bokeh.vpcf` and its children, which `apps/game/src/new-item-backdrop.ts` ports. They come from depot 2347770 manifest `5999080774450858427` (CS2 1.42.0.1): `beam_flashlight` and `basic_flare` from `game/core/pak01`, the others from `game/csgo/pak01`, all under `materials/particle/`. Source2Viewer-CLI 21.2 decoded them and `magick <png> -quality 92 -define webp:exact=true -define webp:method=6` encoded them. `flares.webp` is sequences 0 to 3 of `particle_flares/basic_flare` at 512 pixels each, row by row; its output SHA-256 is `8de131adea0d3e8fad8c9befe8e2db9aad2a7151cf6b68b00a1d7e39c00f2beb`.

| File | Source texture | Decoded PNG SHA-256 | Output SHA-256 |
| --- | --- | --- | --- |
| `aircraft_hot.webp` | `particle_flares/aircraft_hot` | `37c498360f19c1b38e12ca0b74f044558d190cd4a04048a81ef2d8eebe36eb97` | `9f86a00a94f40f15917df07545775c443577cc42966b6769fd16ca162ce02d01` |
| `beam_cable.webp` | `beam_cable` | `c4585927532f17f881bcbe096acb7cd822a1dc1283539f88a8365f9aa9574764` | `51758056ccb16b95a819fb40ed70dcfcf6d063d120b0c11bcb88210b24f1afb6` |
| `beam_energy_01.webp` | `beam_energy_01` | `04a51aa339e0c7d53c780030780f9a818b611a5d5fec18c2d81a0aafa259d283` | `cc85cef0af70dadb22f4e12c9e5cfe583cf81cb4aaf0a084ac8e32cfd3fec9be` |
| `beam_flashlight.webp` | `beam_flashlight` | `078307e9b1b6c6c8376302deb0e7090792ddac24d40e279a52034c80515c8749` | `33ed881d077cf0b0f0c4742005f7ed462739e2ece063f24e45c32539fb575690` |
| `beam_taser.webp` | `beam_taser` | `ab618403609d5761a90ba26a80151e85885805d4e41e543d4874448614b6dc21` | `45ae8fec2c076e98020f431e15f7513212f34c8cd077023ea2daede16bed968d` |
| `glow_simple_01.webp` | `glow_simple_01` | `5d6b3b4069c2b10824e92225bf4cee8bc94df12118b671fd9fddcceef7e3c26f` | `fc26608f95361dc01ac4022c998524e053ca01fb4219df273b2a54b7f38f676b` |
| `paper_seq0.webp` | `paper/paper (sequence 0)` | `79226dbf9718a8c6668d9abc82e096b7fcb121ef693f15a3142ffda8b5453aa8` | `e01b51764311adca9b6c9d81f604875ddaba7cc66e958ce6a41a41aa8cde9834` |
| `particle_anamorphic_lens.webp` | `particle_anamorphic_lens` | `d6370521181a22fb4aba2179f77b5c0c9ad2a722899205fd34daaf8d1f579c62` | `4c2e970190c233599e99c172c95f0c0084c172d52d1934b61db6dafd5cb33dbe` |
| `tile_digital.webp` | `tile/tile_digital` | `801905c101ac1363296470a356ceafa484cbb9eedda2aeec944cdae3884061a1` | `c5b0c70ca5c2f978b18103cad95d01cfb0528cf45bf2c3045fbd12502bc93d4b` |
| `tile_distortion_03.webp` | `tile/tile_distortion/tile_distortion_03` | `e71910135780bc6b2f3215f0174d70346047228610b47316a5cbb5945d04bedd` | `beb7b2d866fd9793fed7686f6646df8ecf35fabb5e0620199c9277be6516e3d5` |
