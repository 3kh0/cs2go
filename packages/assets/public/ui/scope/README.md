# AUG and SG 553 ironsight

CS2 does not give the AUG and SG 553 a 2D scope overlay. It raises the gun until the scope lines up with the eye, narrows the viewmodel lens so the housing fills the screen, and blurs everything outside the eyepiece. The world shows through the scope tube. These files and `models/viewmodels/{aug,sg556}/ironsight_{fidget,shoot}.glb` come from CS2 1.42.0.1 (depot 2347770, manifest `1194238290806285559`), downloaded anonymously with DepotDownloader and decoded with Source2Viewer CLI 21.1.7798. `source.json` here and `models/viewmodels/ironsight-clips-source.json` pin the resources and hashes.

| File | CS2 resource |
| --- | --- |
| `dot.png` | `materials/models/weapons/shared/scope/scope_dot_white_color_tga_be26db34.vtex_c` |
| `ironsight_fidget.glb` | `animation/anims/viewmodel/rifle/rifle_<weapon>/ironsight_fidget_<weapon>.vnmclip_c` |
| `ironsight_shoot.glb` | `animation/anims/viewmodel/rifle/rifle_<weapon>/ironsight_shoot_<weapon>.vnmclip_c` |

## What comes from the game data

- `viewmodel_gun.vnmgraph+aug` and `+sg556` blend the looping idle with `ironsight_fidget` (held at time 0) by `weapon_ironsight_amount`, and play `ironsight_shoot` in place of `shoot1` while `weapon_is_using_ironsights` is set.
- `scripts/weapons.vdata`: `m_bHideViewModelWhenZoomed = false`, pull-up speed 10/s, put-down speed 8/s, ironsight FOV 45, pivot forward 10 (AUG) and 8 (SG 553).
- `shared_scope_lens.vmat` fades the eyepiece glass with `pow(1 - $ent_ironsight, .5)` and is flagged `CSGO_Material_Flag_Stencil_Mask`. The eyepiece's screen circle stays sharp and the rest of the frame is blurred.
- `scope_lens_dirt` and the other `materials/models/weapons/shared/scope/` materials are not referenced by the AUG or SG 553 materials, and a CS2 screenshot shows no vignette inside the scope, so they are not used.

The clips use the same conversion as `models/viewmodels/verified-clips-source.json`: translations back to Source inches and the inverse root basis on root bones only. Mesh buffers left over from the export were removed.

## Approximations

The engine code that places the viewmodel camera, lights the scope and blurs the frame is not in the game files. These values were fitted to a 1920x1080 CS2 AUG screenshot by comparing the housing silhouette and the scope opening:

- The eye moves 3.5 in forward (plus 0.011 in right and 0.0225 in up) and the viewmodel lens narrows to 12.5 degrees (Source horizontal at 4:3). The opening radius, housing width and housing height then match within 1.5%, and the opening center within a pixel. `m_flIronSightPivotForward` does not fit as the eye offset, so it is not used. The world camera narrows to the ironsight FOV of 45.
- CS2 shows the bore between the eyepiece rim and the far opening as a near-black band (about sRGB 16, 20, 28). Our viewmodel lighting lights the inside of the tube, so a dark ring is added in the eyepiece plane; its hole is the opening seen from the eye (`ironsightBore`, measured per rifle on the native pose). The ring is built in the weapon_offset bone's space from the lens bind pose and the eye's position in that bone, which is the same for the HD and legacy bodies, so it is correct whatever animation is playing when the gun is first scoped.
- The blur (a sigma of about 8 px at 1080p) starts at the eyepiece rim, which matches where CS2's edges go soft. The dot uses about 45% opacity and a 3.5 px half-width at 1080p while standing, measured from the same screenshot. It takes the crosshair color, and with the dynamic crosshair setting on it grows to three times the current inaccuracy radius (capped at 12% of the screen), so firing and moving widen it; that scale is fitted to the standing size, not taken from game data. The dot marks where the next shot lands: the camera follows 45% of the aim punch and bullets follow all of it, so the dot traces the recoil pattern and settles back to the center as the punch decays.

The user viewmodel offsets fade out as the scope comes up, and the FOV blend is linear. `m_flIronSightLooseness` (0.03 for both rifles) is not implemented, because the engine code that turns it into sway is not in the game files. The SG 553 uses the AUG's eye and lens with its own measured opening; there is no CS2 SG 553 screenshot to check it against.

## Regenerating

Download `game/csgo/pak01_dir.vpk`, then the archives that hold the resources above, with `DepotDownloader -app 730 -depot 2347770 -filelist <list>`. Decode textures with `Source2Viewer-CLI -i <vtex_c> -d -o <dir>` and export clips with `Source2Viewer-CLI -i pak01_dir.vpk -f <vnmclip_c> -d --gltf_export_format glb -o <file>`. Run the clip conversion from the historical `scripts/import-verified-viewmodel-clips.py` (`git show c163c688:scripts/import-verified-viewmodel-clips.py`), then `bun run assets:prepare`.
