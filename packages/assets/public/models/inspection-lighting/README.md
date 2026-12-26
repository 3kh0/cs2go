# Inspect scene lighting

Lighting for CS2's 15 inspect scenes, one per `maps/<map>_vanity.vpk`, written by `scripts/bake-inspect-scenery/bake.py`. The background stills are in `ui/inspect/scenery/`. Steps to rebuild both are under "Inspect scenery" in `apps/game/README.md`.

- `scenes.json`: for each scene, the sun, its ambient light, the tone curve and exposure of its post processing volume, and for each item type (weapon, melee, music, gloves, agent) the item and camera entities, up to four lights and the reflection probe. Source inches and degrees; light colors are linear.
- `<map>-<n>.hdr.gz`: reflection probe `n` from the map's cubemap array, at half its export size, as gzipped Radiance RGBE.
- `<map>.lut.bin`: the scene's 32x32x32 RGBA8 color correction, unchanged. Scenes without one have no file.
- `source.json`: CS2 build and the SHA-256 of every file, stills included.

`panorama/scripts/inspect.js` chooses which lights stay on for each item type. Where a scene names no lights for one, the closest lights of the room are used.

These parts are approximations: light temperatures use Tanner Helland's fit, the area lights have no shape in highlights, and the map's baked indirect light is not exported. `ambient` stands in for it with two gains on the reflection probe, one for diffuse light (per color channel) and one for the reflection. Both were fitted per scene to CS2 screenshots of an AWP, a Desert Eagle and an M9 Bayonet at three angles, and the warehouse has a second pair for knives, fitted to four of them. Knife blades in the warehouse still reflect cooler than in CS2.

Valve/Counter-Strike data remains the property of its respective owners. This unofficial browser project is not affiliated with Valve.
