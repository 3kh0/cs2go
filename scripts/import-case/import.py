# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow", "numpy"]
# ///
"""Converts every weapon case from Source2Viewer output: uv run scripts/import-case/import.py

Inputs and steps are in packages/assets/public/cases/README.md.
"""

import hashlib
import io
import json
import re
import shutil
import struct
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "artifacts/cs2/mini-case"
EXPORT = SOURCE / "out"
OUT = ROOT / "packages/assets/public/cases"
SKINS = ROOT / "packages/assets/public/skins"
TABLE = ROOT / "apps/game/src/data/cases.json"

CRATES = "models/props/crates"
PAINT = f"materials/{CRATES}"
OLD = f"{PAINT}/csgo_drop_crate/csgo_drop_crate"
NEW = f"{PAINT}/cs2_drop_crate/dropcrate_01a"
ECON = "panorama/images"
RARE_POOLS = "https://raw.githubusercontent.com/ByMykel/CSGO-API/a1e46c76694ba51e0f9baede63c2f8e98494ebc9/public/api/en/crates.json"
TIERS = {"rare": "milspec", "mythical": "restricted", "legendary": "classified", "ancient": "covert"}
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
# csgo_vertexlitgeneric.vfx keeps roughness in the normal map's alpha
BODIES = {
    "yellow": f"{OLD}_yellow_color_psd_c4f10d41",
    "black": f"{OLD}_black_color_psd_28981ffb",
    "dangerzone": f"{OLD}_dangerzone_color_psd_21c1913b",
    "dreams": f"{OLD}_community_30_color_psd_182ceeb0",
}
ROUGHNESS = {
    "rough": f"{OLD}_normal_psd_a0c4de24",
    "rough-dangerzone": f"{OLD}_normal_psd_6684e1fa",
    "rough-gold": f"{OLD}_gold_normal_psd_141897f1",
}
FLAT = f"{OLD}_normal_psd_66b07bea"
record = {}
pool = ThreadPoolExecutor()
jobs = []


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write(file, data, *members):
    """Takes the bytes, or a function that encodes them on the pool."""
    if callable(data):
        jobs.append(pool.submit(lambda: write(file, data(), *members)))
        return
    path = OUT / file
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    record[file] = {
        "sha256": digest(path),
        "resources": {member: digest(EXPORT / "raw" / member) for member in members},
    }


def webp(image, **options):
    data = io.BytesIO()
    image.save(data, "WEBP", method=6, **options)
    return data.getvalue()


def png(name):
    return np.asarray(Image.open(EXPORT / f"art/{name}.png").convert("RGBA"))


def rgb(array, quality=88):
    return webp(Image.fromarray(array[..., :3]), quality=quality)


def texture(file, name, quality=90):
    write(file, lambda: webp(Image.fromarray(png(name)), quality=quality), f"{name}.vtex_c")


def icon(file, image):
    name = f"{ECON}/{image.lower()}_png"
    write(file, lambda: webp(Image.open(EXPORT / f"art/{name}.png"), quality=88), f"{name}.vtex_c")


def glb(name):
    raw = (EXPORT / f"crates/{name}/{CRATES}/csgo_drop_crate_{name}.glb").read_bytes()
    size = struct.unpack("<I", raw[12:16])[0]
    return json.loads(raw[20 : 20 + size]), bytearray(raw[28 + size :])


def pack(gltf, binary, images, materials):
    """Swaps the exported materials for ours; every other image is loaded per case."""
    gltf["images"] = []
    for name, data in images.items():
        binary += bytes(-len(binary) % 4)
        gltf["bufferViews"].append({"buffer": 0, "byteOffset": len(binary), "byteLength": len(data)})
        gltf["images"].append({"name": name, "mimeType": "image/webp", "bufferView": len(gltf["bufferViews"]) - 1})
        binary += data
    binary += bytes(-len(binary) % 4)
    gltf["textures"] = [{"sampler": 0, "extensions": {"EXT_texture_webp": {"source": i}}} for i in range(len(images))]
    for key in ("extensionsUsed", "extensionsRequired"):
        gltf[key] = sorted({*gltf.get(key, []), "EXT_texture_webp"})
    gltf["materials"] = materials
    gltf["buffers"][0]["byteLength"] = len(binary)
    text = json.dumps(gltf, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    head = struct.pack("<4sII", b"glTF", 2, 28 + len(text) + len(binary))
    return head + struct.pack("<I4s", len(text), b"JSON") + text + struct.pack("<I4s", len(binary), b"BIN\0") + binary


def vmats(name):
    return [material["extras"]["vmat"] for material in glb(name)[0]["materials"]]


def modern_model():
    color, normal, mask = (png(f"{NEW}_{x}") for x in ("color_tga_e015a4fd", "normal_tga_b3aa90ee", "mask_tga_bf9d60e4"))
    # csgo_environment.vfx: occlusion in the color's alpha, roughness in the normal's, metalness in the mask's
    packed = np.dstack([color[..., 3], normal[..., 3], mask[..., 3]])
    images = {"body": rgb(color), "body-normal": rgb(normal, 92), "body-orm": rgb(packed, 90)}
    body = {
        "name": "body",
        "normalTexture": {"index": 1},
        "occlusionTexture": {"index": 2},
        "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}, "metallicRoughnessTexture": {"index": 2}},
    }
    decal = {
        "name": "decal",
        "alphaMode": "MASK",
        "alphaCutoff": 0.5,
        "pbrMetallicRoughness": {"metallicFactor": 0, "roughnessFactor": 0.6},
    }
    write(
        "crates/modern.glb",
        pack(*glb("community_33"), images, [body, decal]),
        f"{CRATES}/csgo_drop_crate_community_33.vmdl_c",
        f"{CRATES}/cs2_drop_crate_anims.vmdl_c",
        f"{PAINT}/cs2_drop_crate/cs2_drop_crate_01a.vmat_c",
        *(f"{NEW}_{x}.vtex_c" for x in ("color_tga_e015a4fd", "normal_tga_b3aa90ee", "mask_tga_bf9d60e4")),
    )


def classic_model():
    materials = [
        {"name": name, "normalTexture": {"index": 0}, "pbrMetallicRoughness": {"metallicFactor": 0}}
        for name in ("body", "side", "decal")
    ]
    normal = ROUGHNESS["rough"]
    write(
        "crates/classic.glb",
        pack(*glb("chroma"), {"normal": rgb(png(normal), 92)}, materials),
        f"{CRATES}/csgo_drop_crate_chroma.vmdl_c",
        f"{CRATES}/csgo_drop_crate_anims.vmdl_c",
        f"{normal}.vtex_c",
    )
    for name, source in BODIES.items():
        write(f"crates/{name}.webp", rgb(png(source)), f"{source}.vtex_c")
    for name, source in ROUGHNESS.items():
        rough = png(source)[..., 3].astype(np.float32)
        if name == "rough-gold":
            # g_vRoughnessAdjustBrightnessContrast is -1, 2
            rough = np.clip(rough * 2 - 255, 0, 255)
        write(f"crates/{name}.webp", rgb(np.dstack([rough.astype(np.uint8)] * 3), 90), f"{source}.vtex_c")


def crate(slug, model):
    """Writes one case's decals and says which shared parts it wears."""
    name = Path(model).stem.removeprefix("csgo_drop_crate_")
    materials = vmats(name)
    texture_of = lambda vmat, slot: vmat["TextureParams"][slot].removesuffix(".vtex")
    if len(materials) == 2:
        texture(f"{slug}/decal.webp", f"{PAINT}/cs2_drop_crate/decals/{texture_of(materials[1], 'g_tColor1')}")
        return {"rig": "modern"}
    base, side, decal = materials
    folder = f"{PAINT}/csgo_drop_crate/"
    texture(f"{slug}/side.webp", folder + texture_of(side, "g_tDecal"))
    texture(f"{slug}/decal.webp", folder + texture_of(decal, "g_tDecal"))
    body = {folder + texture_of(m, "g_tColor") for m in materials}
    assert len(body) == 1
    rough = folder + texture_of(side, "g_tNormal")
    assert rough == folder + texture_of(decal, "g_tNormal")
    under = folder + texture_of(base, "g_tNormal")
    assert under in (rough, FLAT)
    result = {
        "rig": "classic",
        "body": next(key for key, value in BODIES.items() if {value} == body),
        "rough": next(key for key, value in ROUGHNESS.items() if value == rough),
    }
    if under == FLAT:
        result["flat"] = True
    metalness = side["VectorParams"]["TextureMetalness"][0]
    if metalness:
        result["metalness"] = metalness
    return result


def keyvalues(text):
    root = {}
    stack, key = [root], None
    for match in re.finditer(r'"((?:[^"\\]|\\.)*)"|([{}])|//[^\n]*', text):
        value, brace = match.groups()
        if brace == "{":
            node = stack[-1].get(key)
            if not isinstance(node, dict):
                node = stack[-1][key] = {}
            stack.append(node)
            key = None
        elif brace == "}":
            stack.pop()
            key = None
        elif value is not None:
            if key is None:
                key = value
            else:
                stack[-1][key] = value
                key = None
    return root


class Game:
    def __init__(self):
        text = (EXPORT / "raw/scripts/items/items_game.txt").read_text("utf-8", "replace")
        self.data = keyvalues(text)["items_game"]
        words = (EXPORT / "raw/resource/csgo_english.txt").read_text("utf-8", "replace")
        self.words = {k.lower(): v for k, v in re.findall(r'"([^"\n]+)"\s+"((?:[^"\\]|\\.)*)"', words)}
        self.kits = {kit["name"]: number for number, kit in self.data["paint_kits"].items()}
        self.classes = {item["name"]: number for number, item in self.data["items"].items() if "name" in item}

    def text(self, token):
        return self.words[token.lstrip("#").lower()].replace("\\'", "'").replace('\\"', '"')

    def field(self, item, name):
        if name in item:
            return item[name]
        for prefab in item.get("prefab", "").split():
            found = self.field(self.data["prefabs"].get(prefab, {}), name)
            if found:
                return found

    def loot(self, name):
        for entry in self.data["client_loot_lists"].get(name, {}):
            if entry in self.data["client_loot_lists"]:
                yield from self.loot(entry)
            elif match := re.fullmatch(r"\[(.+)\](.+)", entry):
                yield name.rsplit("_", 1)[1], f"{self.classes[match[2]]}_{self.kits[match[1]]}"

    def wear(self, paint):
        kit = {**self.data["paint_kits"]["0"], **self.data["paint_kits"][paint]}
        return [float(kit["wear_remap_min"]), float(kit["wear_remap_max"])]


def slug_of(name):
    name = re.sub(r"\b(weapon )?case\b", "", name.lower().replace("cs:go", "csgo"))
    return re.sub(r"[^a-z0-9]+", "-", name).strip("-")


def cases():
    game = Game()
    skins = {skin["id"]: skin for skin in json.loads((SKINS / "catalog.json").read_text())}
    gloves = {glove["id"]: glove["name"] for glove in json.loads((SKINS / "gloves/catalog.json").read_text())}
    weapons = {id.split("_")[0]: skin["weapon"] for id, skin in skins.items()}
    community = {
        crate["def_index"]: crate
        for crate in json.loads((SOURCE / "csgo-api/crates.json").read_text())
        if crate["type"] == "Case"
    }
    items, pools, result = {}, [], []
    known = {*weapons, *(id.split("_")[0] for id in gloves)}
    named = {}
    for id in known:
        named.setdefault(game.text(game.field(game.data["items"][id], "item_name")), []).append(id)
    number = lambda entry: entry["value"] if isinstance(entry, dict) else entry
    found = [(id, item) for id, item in game.data["items"].items() if item.get("prefab") == "weapon_case"]
    assert {id for id, _ in found} == set(community)
    series = {id: number(item["attributes"]["set supply crate series"]) for id, item in found}

    def add(id):
        definition, _, paint = id.partition("_")
        if id in gloves:
            items[id] = [None, *gloves[id].split(" | "), *game.wear(paint)]
        else:
            items[id] = [weapons[definition], skins[id]["name"], *game.wear(paint)]
        return id

    for id, item in sorted(found, key=lambda entry: -int(series[entry[0]])):
        name = game.text(item["item_name"])
        slug = slug_of(name)
        entry = {"id": slug, "name": name}
        key_id = next(iter(item["associated_items"]))
        key = game.data["items"][key_id]
        shared = sum(key_id in other["associated_items"] for _, other in found) > 1
        entry["key"] = {"1203": "csgo", "1204": "esports"}[key_id] if shared else slug
        entry["keyName"] = game.text(game.field(key, "item_name"))
        icon(f"{slug}/case.webp", item["image_inventory"])
        icon(f"{entry['key']}/key.webp", game.field(key, "image_inventory"))
        entry["rareName"] = game.text(game.field(item, "loot_list_rare_item_name"))
        rare = item.get("image_unusual_item")
        entry["rareImage"] = "rare" if not rare else f"rare-{rare.split('_')[-3]}"
        icon(f"{entry['rareImage']}.webp", rare or game.field(item, "image_unusual_item"))
        entry["crate"] = crate(slug, item["model_player"]) if "model_player" in item else None
        for tier in TIERS.values():
            entry[tier] = []
        for tier, drop in game.loot(item.get("loot_list_name") or game.data["revolving_loot_lists"][series[id]]):
            entry[TIERS[tier]].append(add(drop))
        listed = sorted(drop["paint_index"] for drop in community[id]["contains"])
        assert listed == sorted(drop.split("_")[1] for tier in TIERS.values() for drop in entry[tier]), name
        rare_pool = []
        for drop in community[id]["contains_rare"]:
            weapon = drop["name"].removeprefix("\u2605 ").split(" | ")[0]
            choices = named[weapon]
            paint = drop["paint_index"]
            if paint is None:
                # a knife without a finish goes by its weapon index
                rare_pool.append(str(weapons[choices[0]]))
            else:
                rare_pool.append(add(next(f"{n}_{paint}" for n in choices if f"{n}_{paint}" in skins or f"{n}_{paint}" in gloves)))
        rare_pool.sort(key=lambda id: ("_" in id, id))
        assert len(rare_pool) == len(set(rare_pool))
        if rare_pool not in pools:
            pools.append(rare_pool)
        entry["rare"] = pools.index(rare_pool)
        result.append(entry)
    assert len({entry["id"] for entry in result}) == len(result)
    lines = lambda values: ",\n".join(json.dumps(value, ensure_ascii=False) for value in values)
    listed = ",\n".join(f"{json.dumps(id)}: {json.dumps(item, ensure_ascii=False)}" for id, item in items.items())
    TABLE.write_text(f'{{"items": {{\n{listed}\n}},\n"rare": [\n{lines(pools)}\n],\n"cases": [\n{lines(result)}\n]}}\n')


def main():
    readme = (OUT / "README.md").read_text()
    shutil.rmtree(OUT)
    OUT.mkdir()
    (OUT / "README.md").write_text(readme)
    modern_model()
    classic_model()
    cases()
    for file, name in MASKS.items():
        source = EXPORT / f"art/panorama/images/masks/{name}.svg"
        write(file, source.read_bytes(), f"panorama/images/masks/{name}.vsvg_c")
    for file, name in SOUNDS.items():
        command = ["ffmpeg", "-v", "error", "-y", "-i", EXPORT / f"snd/sounds/ui/{name}.wav", "-map_metadata", "-1"]
        command += ["-fflags", "+bitexact", "-flags", "+bitexact", "-c:a", "libopus", "-b:a", "96k", "-ar", "48000"]
        data = subprocess.run([*command, "-f", "ogg", "-"], check=True, capture_output=True).stdout
        write(f"{file}.ogg", data, f"sounds/ui/{name}.vsnd_c")
    for job in jobs:
        job.result()
    build = dict(line.split("=", 1) for line in (SOURCE / "game/csgo/steam.inf").read_text().split() if "=" in line)
    source = {
        "author": "Valve",
        "patchVersion": build["PatchVersion"],
        "depot": "2347770",
        "depotManifest": "2937179926468589707",
        "vpk": "game/csgo/pak01_dir.vpk",
        "tool": "Source2Viewer-CLI 21.2",
        "dropTables": {
            member: digest(EXPORT / "raw" / member)
            for member in ("scripts/items/items_game.txt", "resource/csgo_english.txt")
        },
        "rarePools": {"url": RARE_POOLS, "sha256": digest(SOURCE / "csgo-api/crates.json")},
        "files": dict(sorted(record.items())),
    }
    (OUT / "source.json").write_text(json.dumps(source, indent=2) + "\n")


if __name__ == "__main__":
    main()
