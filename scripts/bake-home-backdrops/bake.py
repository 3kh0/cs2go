# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "openexr", "pillow", "scipy"]
# ///
"""Bakes ui/home/backdrops from CS2's menu scenes: uv run scripts/bake-home-backdrops/bake.py [map ...]

Inputs live in artifacts/cs2/vanity; apps/game/README.md lists the capture and export steps.
"""

import gzip
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
import OpenEXR
from PIL import Image
from scipy.ndimage import map_coordinates
from scipy.signal import fftconvolve

from capture import OVERSCAN, STAGES, basis, tiles

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "artifacts/cs2/vanity"
WORK = ROOT / "artifacts/home-backdrops"
OUT = ROOT / "packages/assets/public/ui/home/backdrops"
BLENDER = os.environ.get("BLENDER", "/Applications/Blender.app/Contents/MacOS/Blender")
VPOST = {
    "dust2": "de_dust2_prefab/de_dust2_vanity",
    "mirage": "de_mirage_prefab/de_mirage_vanity",
    "nuke": "de_nuke_prefab/de_nuke_post",
    "inferno": "de_inferno_prefab/de_inferno_vanity",
    "vertigo": "de_vertigo_prefab/de_vertigo_prefab",
    "cache": "de_cache_prefab/de_cache_prefab",
}
WIDTH, HEIGHT, INCH = 3840, 1600, 0.0254
# widest blur as a share of the visible height, matched to CS2 screenshots
BLUR = 0.004
# CS2's menu against the same scene loaded as a map, measured from screenshots
MENU_LEVEL = {"mirage": 1.047, "nuke": 0.974, "vertigo": 1.103}
# the homepage's own exposure over its white point, see map-color.ts
HOME_GAIN = 1.0125 / 1.648926


def read(path):
    channels = {
        k: v.pixels for part in OpenEXR.File(str(path)).parts for k, v in part.channels.items()
    }
    color = next(v for k, v in channels.items() if "Combined" in k)[..., :3]
    depth = next((v for k, v in channels.items() if "Depth" in k), None)
    if depth is not None and depth.ndim == 3:
        depth = depth[..., 0]
    return np.nan_to_num(np.clip(color, 0, 60)).astype(np.float32), depth


def entities(name):
    text = (SOURCE / f"entities/{name}.txt").read_text()
    for block in re.split(r"\n====\d+====\n", text):
        yield dict(re.findall(r"^(\S+)\s+(.*)$", block, re.M))


def exposure(name):
    """How bright this menu scene's exposure and filmic curve leave a mid tone."""
    path = SOURCE / "files/lighting/postprocessing" / VPOST[name]
    text = path.with_suffix(".vpost").read_text()
    value = lambda key: float(re.search(rf"m_fl{key} = ([-\d.e]+)", text)[1])
    a, b, c, d, e, f = (
        value(k)
        for k in (
            "ShoulderStrength",
            "LinearStrength",
            "LinearAngle",
            "ToeStrength",
            "ToeNum",
            "ToeDenom",
        )
    )
    volume = next(
        x
        for x in entities(name)
        if "post_processing" in x.get("classname", "")
        and (name == "vertigo" or "post_vanity" in x.get("targetname", ""))
    )
    gain = float(volume["maxexposure"]) * 2 ** value("ExposureBias") * 2.8
    curve = lambda x: (a * (f - e) * x + b * (c * f - e)) * x / (f * (a * x * x + b * x + d * f))
    return curve(0.3 * gain) / curve(value("WhitePoint") * 2.8) / 0.3


def decode(x):
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)


def encode(x):
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.maximum(x, 1e-9) ** (1 / 2.4) - 0.055)


def stitch(name):
    """Joins the overlapping CS2 stills into one flat view from the menu camera."""
    stage = STAGES[name]
    tangent = np.tan(np.radians(stage["fov"] / 2)) * OVERSCAN
    forward, right, up = basis(stage["pitch"], stage["yaw"])
    y, x = np.mgrid[0:HEIGHT, 0:WIDTH]
    ray = (
        forward
        + (((x + 0.5) / WIDTH * 2 - 1) * tangent * WIDTH / HEIGHT)[..., None] * right
        + ((1 - (y + 0.5) / HEIGHT * 2) * tangent)[..., None] * up
    )
    color = np.zeros((HEIGHT, WIDTH, 3), np.float32)
    total = np.zeros((HEIGHT, WIDTH), np.float32)
    half, angles = tiles(name)
    for i, (pitch, yaw) in enumerate(angles):
        image = Image.open(SOURCE / f"tiles/{name}-{i}.png").convert("RGB")
        pixels = decode(np.asarray(image, np.float32) / 255)
        h, w = pixels.shape[0] // 2, pixels.shape[1] // 2
        pixels = pixels.reshape(h, 2, w, 2, 3).mean((1, 3))
        forward, right, up = basis(pitch, yaw)
        depth = ray @ forward
        u, v = ray @ right / depth / half * h / w, ray @ up / depth / half
        # the strips at the top and bottom hold overlay text
        inside = (depth > 0) & (abs(u) < 0.99) & (v < 0.955) & (v > -0.985)
        u, v = u[inside], v[inside]
        edge = np.minimum.reduce([0.99 - abs(u), 0.955 - v, v + 0.985, np.full_like(u, 0.2)])
        weight = edge**2 + 1e-6
        at = [(1 - v) / 2 * h - 0.5, (u + 1) / 2 * w - 0.5]
        for k in range(3):
            sample = map_coordinates(pixels[..., k], at, order=1, mode="nearest")
            color[..., k][inside] += sample * weight
        total[inside] += weight
    if total.min() <= 0:
        raise SystemExit(f"{name}: the tiles leave gaps")
    return color / total[..., None]


def far_blur(color, depth, focus):
    """Depth of field in layers, far to near, so sharp things stay in front of soft ones."""
    widest = BLUR * color.shape[0] / OVERSCAN
    near, far = (v * INCH for v in focus)
    radius = widest * np.clip((depth - near) / (far - near), 0, 1)
    steps = max(2, int(np.ceil(widest / 1.5)))
    out = np.zeros_like(color)
    total = np.zeros(depth.shape, np.float32)
    for r in np.linspace(widest, 0, steps + 1):
        weight = np.clip(1 - np.abs(radius - r) / (widest / steps), 0, 1).astype(np.float32)
        layer = np.dstack([color * weight[..., None], weight])
        if r >= 0.7:
            n = int(np.ceil(r))
            y, x = np.mgrid[-n : n + 1, -n : n + 1]
            disc = np.clip(r + 0.5 - np.hypot(x, y), 0, 1)
            disc = (disc / disc.sum())[..., None].astype(np.float32)
            p = n + 1
            layer = np.pad(layer, ((p, p), (p, p), (0, 0)), mode="edge")
            layer = fftconvolve(layer, disc, mode="same", axes=(0, 1))[p:-p, p:-p]
        cover = np.clip(layer[..., 3], 0, 1)
        out = out * (1 - cover)[..., None] + np.maximum(layer[..., :3], 0)
        total = total * (1 - cover) + cover
    return out / np.maximum(total, 1e-3)[..., None]


def light(panorama, gain):
    """The game's 128x64 panorama (column 0 faces +X, turning toward +Z) and its six-axis irradiance."""
    h, w = panorama.shape[0] // 2, panorama.shape[1] // 2
    small = panorama.reshape(h, 2, w, 2, 3).mean((1, 3)) * gain
    small = np.roll(small, -w // 2, 1)
    b = (0.5 - (np.arange(h) + 0.5) / h) * np.pi
    a = (np.arange(w) + 0.5) / w * 2 * np.pi
    b, a = np.meshgrid(b, a, indexing="ij")
    ray = np.stack([np.cos(b) * np.cos(a), np.sin(b), np.cos(b) * np.sin(a)], -1)
    solid = np.cos(b) * (2 * np.pi / w) * (np.pi / h)
    irradiance = [
        (small * (np.maximum(sign * ray[..., axis], 0) * solid)[..., None])
        .sum((0, 1))
        .round(4)
        .tolist()
        for axis in range(3)
        for sign in (1, -1)
    ]
    mantissa, exponent = np.frexp(small.max(-1))
    scale = np.where(small.max(-1) > 1e-32, mantissa * 256 / np.maximum(small.max(-1), 1e-32), 0)
    rgbe = np.dstack([small * scale[..., None], exponent + 128]).clip(0, 255).astype(np.uint8)
    header = f"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y {h} +X {w}\n".encode()
    return gzip.compress(header + rgbe.tobytes(), 9, mtime=0), irradiance


def bake(name):
    base = WORK / name
    if "--keep-render" not in sys.argv:
        script = Path(__file__).with_name("scene.py")
        command = [BLENDER, "-b", "--python-exit-code", "1", "-P", script, "--"]
        command += [ROOT, SOURCE, name, WIDTH, base]
        subprocess.run([str(x) for x in command], check=True, stdout=subprocess.DEVNULL)
    _, depth = read(f"{base}.exr")
    panorama, _ = read(f"{base}-pano.exr")
    color = far_blur(stitch(name), depth, STAGES[name]["focus"])
    level = MENU_LEVEL.get(name, 1)
    pixels = ((encode(color) * level).clip(0, 1) * 255 + 0.5).astype(np.uint8)
    # one gain keeps the live agent's mid tones where CS2's curve puts the scene's
    gain = exposure(name) / HOME_GAIN
    environment, irradiance = light(panorama, gain)
    OUT.mkdir(parents=True, exist_ok=True)
    Image.fromarray(pixels).save(OUT / f"{name}.webp", quality=88, method=6)
    (OUT / f"{name}.hdr.gz").write_bytes(environment)
    digest = lambda file: hashlib.sha256((OUT / file).read_bytes()).hexdigest()
    path = OUT / "source.json"
    source = json.loads(path.read_text()) if path.exists() else {"maps": {}}
    source |= {
        "generator": "scripts/bake-home-backdrops/bake.py",
        "description": "Stills of CS2's maps/de_<map>_vanity.vpk taken in CS2 from its [PR#]cam_default camera, joined and blurred with distance. The .hdr.gz is the light around the menu agent, from a Blender render of the same scene.",
        "source": "CS2 1.42.0.2 (build 27459479), exported with Source2Viewer-CLI 21.2; rendered with Blender 5.3.1",
    }
    source["maps"][name] = {
        "image": digest(f"{name}.webp"),
        "environment": digest(f"{name}.hdr.gz"),
        "scene": hashlib.sha256(
            (SOURCE / name / f"maps/de_{name}_vanity.glb").read_bytes()
        ).hexdigest(),
        "exposure": round(gain, 4),
        "irradiance": irradiance,
    }
    path.write_text(json.dumps(source, indent=2) + "\n")
    size = (OUT / f"{name}.webp").stat().st_size / 1e6
    print(
        f"{name}: {size:.2f} MB, exposure {gain:.2f}, irradiance {[round(sum(c) / 3, 2) for c in irradiance]}"
    )


if __name__ == "__main__":
    WORK.mkdir(parents=True, exist_ok=True)
    for requested in [x for x in sys.argv[1:] if not x.startswith("--")] or list(STAGES):
        bake(requested)
