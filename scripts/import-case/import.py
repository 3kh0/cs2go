# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow", "numpy"]
# ///
"""Converts one weapon case from Source2Viewer output: uv run scripts/import-case/import.py

Inputs and steps are in packages/assets/public/cases/README.md.
"""

import hashlib
import io
import json
import struct
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "artifacts/cs2/mini-case"
EXPORT = SOURCE / "out"
OUT = ROOT / "packages/assets/public/cases"

CRATE = "models/props/crates/csgo_drop_crate_community_33"
BODY = "materials/models/props/crates/cs2_drop_crate/dropcrate_01a"
DECAL = "materials/models/props/crates/cs2_drop_crate/decals/cs2_drop_crate_decal_community_33_color_psd_e9e035c1"
ECON = "panorama/images/econ"
IMAGES = {
    "kilowatt/case.webp": f"{ECON}/weapon_cases/crate_community_33_png",
    "kilowatt/rare.webp": f"{ECON}/weapon_cases/crate_community_33_rare_item_png",
    "kilowatt/key.webp": f"{ECON}/tools/crate_key_community_33_png",
    "kilowatt/zeus.webp": f"{ECON}/default_generated/weapon_taser_zeus_thunder_god_light_png",
}
SOUNDS = {
    "fall": "panorama/case_drop_01",
    "open": "panorama/case_unlock_01",
    "ticker": "csgo_ui_crate_item_scroll",
    "key": "panorama/case_purchase_key_01",
    "reveal-common": "panorama/case_reveal_rare_01",
    "reveal-uncommon": "panorama/case_reveal_mythical_01",
    "reveal-rare": "panorama/case_reveal_legendary_01",
    "reveal-mythical": "panorama/case_reveal_ancient_01",
}
MASKS = {"lens.svg": "case-opening", "lens-outer.svg": "case-opening-outer"}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def webp(image, **options):
    data = io.BytesIO()
    image.save(data, "WEBP", method=6, **options)
    return data.getvalue()


def png(name):
    return np.asarray(Image.open(EXPORT / f"art/{name}.png").convert("RGBA"))


def textures():
    color = png(f"{BODY}_color_tga_e015a4fd")
    normal = png(f"{BODY}_normal_tga_b3aa90ee")
    mask = png(f"{BODY}_mask_tga_bf9d60e4")
    # csgo_environment.vfx: occlusion in the color's alpha, roughness in the normal's, metalness in the mask's
    packed = np.dstack([color[..., 3], normal[..., 3], mask[..., 3]])
    return [
        webp(Image.fromarray(color[..., :3]), quality=88),
        webp(Image.fromarray(normal[..., :3]), quality=92),
        webp(Image.fromarray(packed), quality=90),
        webp(Image.fromarray(png(DECAL)), quality=90),
    ]


def model():
    raw = (EXPORT / f"glb/{CRATE}.glb").read_bytes()
    size = struct.unpack("<I", raw[12:16])[0]
    gltf = json.loads(raw[20 : 20 + size])
    binary = bytearray(raw[28 + size :])
    images = []
    for name, data in zip(("body", "body-normal", "body-orm", "decal"), textures()):
        binary += bytes(-len(binary) % 4)
        gltf["bufferViews"].append({"buffer": 0, "byteOffset": len(binary), "byteLength": len(data)})
        images.append({"name": name, "mimeType": "image/webp", "bufferView": len(gltf["bufferViews"]) - 1})
        binary += data
    binary += bytes(-len(binary) % 4)
    gltf["images"] = images
    gltf["textures"] = [{"sampler": 0, "extensions": {"EXT_texture_webp": {"source": i}}} for i in range(4)]
    gltf["extensionsUsed"] = sorted({*gltf.get("extensionsUsed", []), "EXT_texture_webp"})
    gltf["extensionsRequired"] = sorted({*gltf.get("extensionsRequired", []), "EXT_texture_webp"})
    gltf["materials"] = [
        {
            "name": "body",
            "normalTexture": {"index": 1},
            "occlusionTexture": {"index": 2},
            "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}, "metallicRoughnessTexture": {"index": 2}},
        },
        {
            "name": "decal",
            "alphaMode": "MASK",
            "alphaCutoff": 0.5,
            "pbrMetallicRoughness": {"baseColorTexture": {"index": 3}, "metallicFactor": 0, "roughnessFactor": 0.6},
        },
    ]
    gltf["buffers"][0]["byteLength"] = len(binary)
    text = json.dumps(gltf, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    total = 28 + len(text) + len(binary)
    head = struct.pack("<4sII", b"glTF", 2, total)
    return head + struct.pack("<I4s", len(text), b"JSON") + text + struct.pack("<I4s", len(binary), b"BIN\0") + binary


def main():
    (OUT / "kilowatt").mkdir(parents=True, exist_ok=True)
    record = {}

    def note(file, *members):
        record[file] = {
            "sha256": digest(OUT / file),
            "resources": {member: digest(EXPORT / "raw" / member) for member in members},
        }

    (OUT / "kilowatt/case.glb").write_bytes(model())
    note(
        "kilowatt/case.glb",
        f"{CRATE}.vmdl_c",
        "models/props/crates/cs2_drop_crate_anims.vmdl_c",
        "materials/models/props/crates/cs2_drop_crate/cs2_drop_crate_01a.vmat_c",
        *(f"{BODY}_{x}.vtex_c" for x in ("color_tga_e015a4fd", "normal_tga_b3aa90ee", "mask_tga_bf9d60e4")),
        f"{DECAL}.vtex_c",
    )
    for file, name in IMAGES.items():
        (OUT / file).write_bytes(webp(Image.open(EXPORT / f"art/{name}.png"), quality=88))
        note(file, f"{name}.vtex_c")
    for file, name in MASKS.items():
        (OUT / file).write_text((EXPORT / f"art/panorama/images/masks/{name}.svg").read_text())
        note(file, f"panorama/images/masks/{name}.vsvg_c")
    for file, name in SOUNDS.items():
        command = ["ffmpeg", "-v", "error", "-y", "-i", EXPORT / f"snd/sounds/ui/{name}.wav", "-map_metadata", "-1"]
        command += ["-fflags", "+bitexact", "-flags", "+bitexact", "-c:a", "libopus", "-b:a", "96k", "-ar", "48000"]
        subprocess.run([*command, OUT / f"{file}.ogg"], check=True)
        note(f"{file}.ogg", f"sounds/ui/{name}.vsnd_c")
    build = dict(line.split("=", 1) for line in (SOURCE / "game/csgo/steam.inf").read_text().split() if "=" in line)
    source = {
        "author": "Valve",
        "patchVersion": build["PatchVersion"],
        "depot": "2347770",
        "depotManifest": "2937179926468589707",
        "vpk": "game/csgo/pak01_dir.vpk",
        "tool": "Source2Viewer-CLI 21.2",
        "files": record,
    }
    (OUT / "source.json").write_text(json.dumps(source, indent=2) + "\n")


if __name__ == "__main__":
    main()
