# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "openexr", "pillow"]
# ///
"""Builds the inspect scenes: python3 capture.py, then uv run bake.py [map ...]

Inputs and steps are in apps/game/README.md, "Inspect scenery".
"""

import gzip
import hashlib
import json
import math
import re
import sys
from pathlib import Path

import numpy as np
import OpenEXR
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "artifacts/cs2/inspect-src"
TILES = ROOT / "artifacts/cs2/inspect-src/plates"
PLATES = ROOT / "packages/assets/public/ui/inspect/scenery"
LIGHTING = ROOT / "packages/assets/public/models/inspection-lighting"

# id used by the game -> CS2 vanity map
MAPS = {
    "baggage": "ar_baggage",
    "italy": "cs_italy",
    "office": "cs_office",
    "ancient": "de_ancient",
    "ancient_night": "de_ancient_night",
    "anubis": "de_anubis",
    "cache": "de_cache",
    "dust2": "de_dust2",
    "inferno": "de_inferno",
    "mirage": "de_mirage",
    "nuke": "de_nuke",
    "overpass": "de_overpass",
    "train": "de_train",
    "vertigo": "de_vertigo",
    "warehouse": "warehouse",
}
# ambient light fitted to CS2 screenshots of an AWP, a Deagle and an M9 at three angles in each scene: the diffuse
# gain per color channel and the reflection's gain, both on the reflection probe
AMBIENT = {
    "baggage": (0.77, 0.8, 0.79, 0.77),
    "italy": (0.82, 1.3, 1.74, 1.22),
    "office": (4.91, 3.8, 2.74, 1.43),
    "ancient": (0.05, 0.08, 0.05, 0.78),
    "ancient_night": (0.05, 0.05, 0.11, 0.69),
    "anubis": (0.78, 0.73, 0.62, 0.81),
    "cache": (1.19, 1.25, 1.4, 0.96),
    "dust2": (1.32, 1.32, 1.31, 1.11),
    "inferno": (1.04, 1.07, 1.07, 0.92),
    "mirage": (1.25, 1.21, 1.1, 1.16),
    "nuke": (6.25, 6.03, 6.69, 1.63),
    "overpass": (2.14, 1.76, 1.33, 1.59),
    "train": (3.31, 2.8, 2.38, 1.41),
    "vertigo": (1.14, 0.78, 0.61, 0.53),
    "warehouse": (3.95, 3.38, 2.8, 2.74),
    # its light volume is brighter and warmer where knives stand
    "warehouse-melee": (16.97, 12.55, 8.67, 3.82),
}
# profile -> item entity, camera entity, light suffix (inspect.js active_item_idx)
# inspect.js picks a camera by weapon class; the first-person view keeps it at a wider lens, all in focus
WEAPON_CAMERAS = ("0", "2", "3", "4", "5", "6", "7")
LOOK_FOV = math.degrees(2 * math.atan(math.tan(math.radians(68 / 2)) * 3 / 4))
PROFILES = {
    "weapon": ("item", "cam_4", ""),
    "melee": ("item8", "cam_melee", "8"),
    "music": ("item4", "cam_musickit_close", "4"),
    "gloves": ("item7", "cam_gloves", "7"),
    "agent": ("vanity_character5", "cam_char_inspect_wide", None),
    "case": ("item6", "cam_case", "6"),
}
# a plate shows this many times the camera's height, wide enough for a 21:9 screen
ASPECT = 2.4
# inspection-lighting.ts has this many light slots
MAX_LIGHTS = 4


def entities(native):
    text = (SOURCE / f"maps/{native}_vanity/entities/default_ents.vents").read_text("utf8")
    found = []
    for line in text.splitlines():
        if line.startswith("===="):
            found.append({})
            continue
        match = re.match(r"^(\S+)\s+(.*?)\s*$", line)
        if match and found:
            found[-1][match[1]] = match[2].strip('"').replace("[PR#]", "")
    return found


def numbers(text):
    return [round(float(x), 5) for x in re.findall(r"-?\d[\d.]*(?:e-?\d+)?", text)]


def named(items, name):
    return [x for x in items if x.get("targetname") == name]


def lens(x):
    return {
        "origin": numbers(x["origin"]),
        "angles": numbers(x["angles"]),
        "fov": float(x["VerticalFOV"]),
        "focus": [float(x["dof_far_crisp"]), float(x["dof_far_blurry"])] if x.get("dof_enabled") == "true" else None,
    }


def stills(native):
    """Every camera a plate is taken from: the item types', each weapon class's and the first-person ones."""
    out = cameras(native)
    items = entities(native)
    out |= {f"weapon-{n}": lens(named(items, f"cam_{n}")[-1]) for n in WEAPON_CAMERAS}
    out |= {f"{k}-look": out[k] | {"fov": LOOK_FOV, "focus": None} for k in ("weapon", "melee")}
    del out["case"]
    del out["weapon"]
    out["character"] = lens(named(items, "cam_char_inspect_wide_intro")[0])
    return out


def cameras(native):
    items = entities(native)
    out = {}
    for profile, (_, camera, _) in PROFILES.items():
        found = named(items, camera)
        if found:
            out[profile] = lens(found[0])
    return out


def kelvin(k):
    """Tanner Helland's fit, as linear light normalised to its brightest channel."""
    t = k / 100
    if t <= 66:
        rgb = [255, 99.4708 * math.log(t) - 161.1196, 0 if t <= 19 else 138.5177 * math.log(t - 10) - 305.0448]
    else:
        rgb = [329.6987 * (t - 60) ** -0.13320, 288.1222 * (t - 60) ** -0.07551, 255]
    srgb = np.clip(rgb, 0, 255) / 255
    linear = np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)
    return (linear / linear.max()).round(4).tolist()


def light_color(x):
    if x.get("colormode") == "1":
        return kelvin(float(x["colortemperature"]))
    srgb = np.array(numbers(x["color"])[:3]) / 255
    return np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4).round(4).tolist()


def describe(x):
    light = {
        "origin": numbers(x["origin"]),
        "lumens": round(float(x["brightness_lumens"]) * float(x.get("brightnessscale", 1)), 3),
        "range": float(x["range"]),
        "color": light_color(x),
        "roughness": round(float(x.get("minroughness", 0.04)), 3),
    }
    if x["classname"] == "light_barn":
        light.update(
            angles=numbers(x["angles"]),
            size=numbers(x["size_params"]),
            soft=[float(x["soft_x"]), float(x["soft_y"])],
            skirt=[float(x["skirt_near"]), float(x["skirt"])],
        )
    return light


def reach(light, at):
    """How much of a light arrives at a point, for picking the ones that matter."""
    delta = np.array(at) - light["origin"]
    distance = max(float(np.linalg.norm(delta)), 1)
    if distance > light["range"]:
        return 0
    strength = light["lumens"] / distance**2
    if "angles" not in light:
        return strength
    pitch, yaw = np.radians(light["angles"][:2])
    forward = [math.cos(pitch) * math.cos(yaw), math.cos(pitch) * math.sin(yaw), -math.sin(pitch)]
    depth = float(delta @ forward)
    width, height, inverse_near = light["size"]
    spread = max(width, height) * max(inverse_near, 1e-4)
    off = float(np.linalg.norm(delta - depth * np.array(forward)))
    return strength if depth > 0 and off < depth * spread * 1.4 + max(width, height) else 0


def item_lights(items, suffix, at):
    # dust2 names its glove lights differently
    named_lights = [] if suffix is None else (
        named(items, f"light_item{suffix}") or named(items, f"light_item_new{suffix}")
    )
    lights = [describe(x) for x in named_lights]
    if lights:
        # the room's own lights are blocked in CS2: knives measured far too warm with them
        return lights[:MAX_LIGHTS]
    room = [
        describe(x)
        for x in items
        if x.get("classname") in ("light_barn", "light_omni2")
        and not x.get("targetname")
        and x.get("directlight") in ("2", "3")
        and x.get("enabled", "true") == "true"
    ]
    room = sorted((x for x in room if reach(x, at) > 0), key=lambda x: -reach(x, at))
    return room[:MAX_LIGHTS]


def sun(items):
    found = [x for x in items if x.get("classname") == "light_environment"]
    if not found:
        return None
    x = found[0]
    # inspect.js sets the light named "sun" to 1.1, and most scenes leave theirs unnamed
    brightness = 1.1 if x.get("targetname") == "sun" else float(x["brightness"])
    return {"angles": numbers(x["angles"]), "color": light_color(x), "brightness": brightness}


def grade(items):
    volumes = [
        x
        for x in items
        if x.get("classname") == "post_processing_volume" and x.get("targetname", "") in ("", "post_vanity")
    ]
    if not volumes:
        return None, None
    volume = volumes[-1]
    path = SOURCE / re.search(r'lighting/[^"]+\.vpost', volume["postprocessing"])[0]
    values = dict(re.findall(r"m_fl(\w+) = (-?[\d.]+)", path.read_text().split("CBloomLayer")[0]))
    curve = [
        float(values[k])
        for k in ("ShoulderStrength", "LinearStrength", "LinearAngle", "ToeStrength", "ToeNum", "ToeDenom")
    ]
    low, high = float(volume["minexposure"]), float(volume["maxexposure"])
    lut = np.frombuffer(path.with_suffix(".raw").read_bytes(), np.uint8).reshape(-1, 3)
    tone = {
        "exposure": round((low + high) / 2 * 2 ** float(values["ExposureBias"]), 4),
        "curve": curve,
        "white": float(values["WhitePoint"]),
    }
    return tone, np.column_stack([lut, np.full(len(lut), 255, np.uint8)]).tobytes()


def probe(items, at):
    """The reflection the item gets: the highest-priority, then smallest, volume around it, or the nearest."""
    best = []
    for x in items:
        # the warehouse's env_cubemap_box probes do not reach inspected items: CS2's stills rule them out
        if x.get("classname") != "env_combined_light_probe_volume":
            continue
        yaw = numbers(x["angles"])[1]
        turn = math.radians(-yaw)
        east, north, up = np.array(at) - numbers(x["origin"])
        local = np.array([
            east * math.cos(turn) - north * math.sin(turn),
            east * math.sin(turn) + north * math.cos(turn),
            up,
        ])
        low, high = np.array(numbers(x["box_mins"])), np.array(numbers(x["box_maxs"]))
        inside = bool(((local >= low) & (local <= high)).all())
        size = float(np.prod(high - low)) if inside else float(np.linalg.norm(local))
        best.append((not inside, -int(x.get("indoor_outdoor_level", 0)), size, int(x["array_index"]), yaw))
    return min(best)[3:]


def rgbe(path, yaw):
    """Radiance .hdr of the native cubemap at half its export size."""
    pixels = OpenEXR.File(str(path)).channels()
    image = next(iter(pixels.values())).pixels if len(pixels) == 1 else np.dstack([pixels[c].pixels for c in "RGB"])
    image = np.nan_to_num(image[..., :3].astype(np.float64)).clip(0, 60000)
    h, w = image.shape[0] // 2, image.shape[1] // 2
    small = image[: h * 2, : w * 2].reshape(h, 2, w, 2, 3).mean((1, 3))
    # the export starts half a turn from where three.js looks for -X, and is relative to its volume
    small = np.roll(small, w // 2 - round(yaw / 360 * w), axis=1)
    peak = small.max(2)
    exponent = np.where(peak > 1e-9, np.floor(np.log2(np.maximum(peak, 1e-9))) + 1, -128)
    scale = np.where(peak > 1e-9, 256 / 2**exponent, 0)
    data = np.dstack([small * scale[..., None], exponent + 128]).clip(0, 255).astype(np.uint8)
    header = f"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y {h} +X {w}\n".encode()
    return gzip.compress(header + data.tobytes(), 9, mtime=0)


def plate(name, shot):
    """CS2's own 16:9 view, with the wide shot carrying on past its sides for ultrawide screens."""
    centre, wide = (Image.open(TILES / f"{name}-{shot}{end}.png").convert("RGB") for end in ("", "-wide"))
    width, height = round(centre.height * ASPECT), centre.height
    crop = round(wide.width / ASPECT)
    top = (wide.height - crop) // 2
    wide = wide.crop((0, top, wide.width, top + crop)).resize((width, height), Image.LANCZOS)
    across = np.arange(centre.width)
    fade = np.minimum(across + 1, across[::-1] + 1)
    mask = np.tile((fade * 255 / 48).clip(0, 255).astype(np.uint8), (height, 1))
    wide.paste(centre, ((width - centre.width) // 2, 0), Image.fromarray(mask))
    return wide


def digest(data):
    return hashlib.sha256(data).hexdigest()


def ambient(key):
    return {"diffuse": AMBIENT[key][:3], "reflection": AMBIENT[key][3]}


def bake(name, record):
    native = MAPS[name]
    items = entities(native)
    entry = {"sun": sun(items), "ambient": ambient(name), "tone": None, "profiles": {}}
    entry["tone"], lut = grade(items)
    files = {}
    if lut:
        files[LIGHTING / f"{name}.lut.bin"] = lut
    exports = sorted((SOURCE / f"maps/{native}_vanity/cubemaps").glob("*.exr"))
    for profile, camera in cameras(native).items():
        item, _, suffix = PROFILES[profile]
        found = named(items, item)
        if found:
            origin, angles = numbers(found[0]["origin"]), numbers(found[0]["angles"])
        else:
            origin, angles = camera["origin"], [0, 0, 0]
        # agents and cases stand on the floor
        at = [origin[0], origin[1], origin[2] + {"agent": 46, "case": 10}.get(profile, 0)]
        index, yaw = probe(items, at)
        if profile == "case":
            # case-preview.ts tilts its own camera, so the item's floor stays level
            camera = camera | {"angles": [0, camera["angles"][1], 0]}
        entry["profiles"][profile] = {
            "item": origin,
            "itemAngles": angles,
            "camera": {k: camera[k] for k in ("origin", "angles", "fov")},
            "lights": item_lights(items, suffix, at),
            "reflection": index,
        }
        if f"{name}-{profile}" in AMBIENT:
            entry["profiles"][profile]["ambient"] = ambient(f"{name}-{profile}")
        target = LIGHTING / f"{name}-{index}.hdr.gz"
        if target not in files:
            files[target] = rgbe(exports[index] if len(exports) > 1 else exports[0], yaw)
    for shot in stills(native):
        if (TILES / f"{name}-{shot}.png").exists():
            path = PLATES / f"{name}-{shot}.webp"
            plate(name, shot).save(path, quality=84, method=6)
            files[path] = None
    for path, data in files.items():
        if data is not None:
            path.write_bytes(data)
    record[name] = {
        "map": f"maps/{native}_vanity.vpk",
        "files": {path.name: digest(path.read_bytes()) for path in sorted(files)},
    }
    return entry


def main():
    PLATES.mkdir(parents=True, exist_ok=True)
    scenes_path, source_path = LIGHTING / "scenes.json", LIGHTING / "source.json"
    scenes = json.loads(scenes_path.read_text()) if scenes_path.exists() else {}
    source = json.loads(source_path.read_text()) if source_path.exists() else {}
    record = source.get("maps", {})
    for name in sys.argv[1:] or MAPS:
        scenes[name] = bake(name, record)
        print(name, flush=True)
    scenes_path.write_text(json.dumps({k: scenes[k] for k in MAPS if k in scenes}, separators=(",", ":")) + "\n")
    source = {
        "description": "CS2's inspect scenes: entities, reflection probes and color grading decoded from maps/<map>_vanity.vpk and lighting/postprocessing with Source2Viewer-CLI 21.2. Plates are stills taken in CS2 at each scene's inspect cameras. Source inches and degrees.",
        "build": "CS2 1.42.0.2",
        "maps": {k: record[k] for k in MAPS if k in record},
    }
    source_path.write_text(json.dumps(source, indent=2) + "\n")


if __name__ == "__main__":
    main()
