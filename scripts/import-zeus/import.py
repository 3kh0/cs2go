# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow", "numpy", "openexr", "resvg-py"]
# ///
"""Converts the Zeus x27 and its finishes from CS2: uv run scripts/import-zeus/import.py

Inputs and steps are in packages/assets/public/models/viewmodels/taser/README.md.
"""

import base64
import gzip
import hashlib
import io
import json
import math
import re
import struct
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import OpenEXR
import resvg_py
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
CLI = ROOT / "artifacts/source2viewer/Source2Viewer-CLI"
VPK = ROOT / "artifacts/cs2/mini-case/game/csgo/pak01_dir.vpk"
CACHE = ROOT / "artifacts/cs2/import-zeus"
PUBLIC = ROOT / "packages/assets/public"
SKINS = PUBLIC / "skins"
VIEW = PUBLIC / "models/viewmodels"
CLIENT = ROOT / "apps/game/src/data"
SIMULATION = ROOT / "packages/simulation/src/data"
ID = 56
ITEM = 31
MODEL = "weapons/models/taser/weapon_pist_taser"
MATERIALS = "weapons/models/taser/materials"
INCH = 0.0254

RARITY = {
    "common": "Consumer Grade",
    "uncommon": "Industrial Grade",
    "rare": "Mil-Spec Grade",
    "mythical": "Restricted",
    "legendary": "Classified",
    "ancient": "Covert",
}
# an existing recipe compiled from the same composite shaders with the same settings
FINISHES = {
    "zeus_thunder_god": ("community/community_33/zeus_thunder_god", "30_1462", "set_arabesque/tec9_sultan"),
    "zeus_standard_issue": ("set_train_2025/zeus_standard_issue", "30_1462", "set_arabesque/tec9_sultan"),
    "zeus_tosai": ("community/community_35/zeus_tosai", "60_1340", "community/community_36/m4a1s_quick_liquidation"),
    "cu_overpass_dragon_zeus": ("set_overpass_2024/cu_overpass_dragon_zeus", "7_142", "set_overpass_2024/cu_overpass_monster_ak47"),
    "hy_digicam_forest": ("timed_drops/hy_digicam_forest", "25_1333", "timed_drops/hy_cloud_camo"),
    "hye_earth_mandala_lc": ("timed_drops/hye_earth_mandala_lc", "36_1369", "timed_drops/hye_car_wrap_3"),
    "soe_electric_blue": ("timed_drops/soe_electric_blue", "40_1304", "timed_drops/so_ceramic_green_ssg08"),
}
SOUNDS = {
    "taser_shoot": "Weapon_Taser.Single",
    "taser_hit": "Weapon_Taser.Hit",
    "taser_draw": "Weapon_Taser.Draw",
    "taser_charging": "Weapon_Taser.Charging",
    "taser_charge_ready": "Weapon_Taser.ChargeReady",
    "taser_empty": "Weapon_Taser.ChargeNotReady_Empty",
}
UPPER_BODY = [f"spine_{i}" for i in range(4)] + [
    f"{bone}_{side}" for side in "LR" for bone in ("clavicle", "arm_upper", "arm_lower", "hand")
]
inputs: dict[str, str] = {}


def digest(data: bytes):
    return hashlib.sha256(data).hexdigest()


def export(member: str, *flags: str, suffix: str):
    """The decompiled file for one VPK member."""
    folder = CACHE / ("raw" if "none" in flags else "auto")
    out = folder / Path(member).with_suffix(suffix)
    if not out.exists():
        folder.mkdir(parents=True, exist_ok=True)
        run = subprocess.run(
            [CLI, "-i", VPK, "-f", f"{member}_c", "-d", "-o", folder, *flags],
            capture_output=True, text=True, cwd=CACHE,
        )
        if not out.exists():
            raise SystemExit(f"{member}: {run.stdout[-600:]}{run.stderr[-600:]}")
    data = out.read_bytes()
    inputs[member] = digest(data)
    return out


def texture(member: str, suffix=".png"):
    return export(member, "--texture_decode_flags", "none", suffix=suffix)


def shrink(image: Image.Image, limit: int):
    """Resizes each channel by itself: colour under a zero mask is data here."""
    if max(image.size) <= limit:
        return image
    scale = limit / max(image.size)
    size = tuple(max(1, round(side * scale)) for side in image.size)
    parts = [part.resize(size, Image.Resampling.LANCZOS) for part in image.split()]
    return Image.merge(image.mode, parts)


# --- models


def read_glb(path: Path):
    data = path.read_bytes()
    size = struct.unpack_from("<I", data, 12)[0]
    return json.loads(data[20 : 20 + size]), data[28 + size :]


def write_glb(path: Path, doc: dict, blob: bytes):
    blob += b"\0" * (-len(blob) % 4)
    doc["buffers"] = [{"byteLength": len(blob)}]
    head = json.dumps(doc, separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(
        struct.pack("<III", 0x46546C67, 2, 28 + len(head) + len(blob))
        + struct.pack("<II", len(head), 0x4E4F534A) + head
        + struct.pack("<II", len(blob), 0x004E4942) + blob
    )


TYPES = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def accessor(doc: dict, blob: bytes, index: int):
    entry = doc["accessors"][index]
    view = doc["bufferViews"][entry["bufferView"]]
    kind, width = np.dtype(TYPES[entry["componentType"]]), WIDTH[entry["type"]]
    offset = view.get("byteOffset", 0) + entry.get("byteOffset", 0)
    stride = view.get("byteStride", kind.itemsize * width)
    assert stride == kind.itemsize * width
    values = np.frombuffer(blob, kind, entry["count"] * width, offset)
    return values.reshape(entry["count"], width).copy()


class Builder:
    def __init__(self):
        self.blob = bytearray()
        self.views: list[dict] = []
        self.accessors: list[dict] = []

    def view(self, data: bytes, **extra):
        self.blob += b"\0" * (-len(self.blob) % 4)
        self.views.append({"buffer": 0, "byteOffset": len(self.blob), "byteLength": len(data), **extra})
        self.blob += data
        return len(self.views) - 1

    def add(self, values: np.ndarray, kind: str, source: dict, bounds=False):
        entry = {"bufferView": self.view(values.tobytes()), "count": len(values), "type": kind}
        entry["componentType"] = source["componentType"]
        if source.get("normalized"):
            entry["normalized"] = True
        if bounds:
            entry.update(min=values.min(0).tolist(), max=values.max(0).tolist())
        self.accessors.append(entry)
        return len(self.accessors) - 1


def multiply(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return [
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ]


def matrix(rotation, position):
    x, y, z, w = np.array(rotation) / np.linalg.norm(rotation)
    out = np.eye(4)
    out[:3, :3] = [
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ]
    out[:3, 3] = position
    return out


# Source2Viewer turns the root bones to glTF axes and puts every bone in metres
UNBAKE = [0.5, 0.5, 0.5, 0.5]


def source_rotation(rotation, root: bool):
    return [float(v) for v in (multiply(UNBAKE, rotation) if root else rotation)]


def source_position(position, root: bool):
    order = (2, 0, 1) if root else (0, 1, 2)
    return [float(position[i]) / INCH for i in order]


def joints(doc: dict):
    found = {j for skin in doc["skins"] for j in skin["joints"]}
    parents = {c: i for i, node in enumerate(doc["nodes"]) for c in node.get("children", [])}
    return found, parents, {j for j in found if parents.get(j) not in found}


def image_view(builder: Builder, image: Image.Image):
    out = io.BytesIO()
    image.save(out, "WEBP", lossless=True, method=6, exact=True)
    return builder.view(out.getvalue())


def octahedral(image: Image.Image):
    packed = np.asarray(image.convert("RGB"), np.float32)
    x = (packed[..., 0] + packed[..., 1]) / 255 - 1.003922
    y = (packed[..., 0] - packed[..., 1]) / 255
    normal = np.stack([x, y, 1 - np.abs(x) - np.abs(y)], -1)
    normal /= np.maximum(np.linalg.norm(normal, axis=-1, keepdims=True), 1e-8)
    return Image.fromarray(np.clip((normal * 0.5 + 0.5) * 255, 0, 255).astype(np.uint8))


def model():
    doc, blob = read_glb(
        export(f"{MODEL}.vmdl", "--gltf_export_format", "glb", "--gltf_export_materials", suffix=".glb")
    )
    names = [
        "taser_color_psd_25f382cb", "taser_rough_tga_7140d135", "taser_ao_tga_76cd49eb", "taser_normal_tga_865babdd",
    ]
    color, rough, ao, normal = (
        shrink(Image.open(texture(f"{MATERIALS}/{name}.vtex")).convert("RGB"), 512) for name in names
    )
    numerals = Image.open(texture(f"{MATERIALS}/taser_numerals_color_psd_a2513386.vtex")).convert("RGBA")
    orm = Image.merge("RGB", (ao.getchannel("R"), rough.getchannel("R"), rough.getchannel("G")))
    build = Builder()
    found, parents, roots = joints(doc)
    order = doc["skins"][0]["joints"]
    nodes = [{
        "name": f"{MODEL}.vmdl_c",
        "matrix": [0, 0, INCH, 0, INCH, 0, 0, 0, 0, INCH, 0, 0, 0, 0, 0, 1],
        "children": [order.index(j) + 1 for j in order if j in roots],
    }]
    world: dict[int, np.ndarray] = {}
    for joint in order:
        node, root = doc["nodes"][joint], joint in roots
        rotation = source_rotation(node.get("rotation", [0, 0, 0, 1]), root)
        position = source_position(node.get("translation", [0, 0, 0]), root)
        local = matrix(rotation, position)
        world[joint] = local if root else world[parents[joint]] @ local
        entry = {"name": node["name"], "translation": position, "rotation": rotation}
        if children := [order.index(c) + 1 for c in node.get("children", []) if c in found]:
            entry["children"] = children
        nodes.append(entry)
    primitives = []
    for source in doc["meshes"][0]["primitives"]:
        attributes = {}
        for name, index in source["attributes"].items():
            if name == "TEXCOORD_1":
                continue
            values, meta = accessor(doc, blob, index), doc["accessors"][index]
            if name == "POSITION":
                values = (values[:, [2, 0, 1]] / INCH).astype(np.float32)
            elif name in ("NORMAL", "TANGENT"):
                values[:, :3] = values[:, [2, 0, 1]]
            attributes[name] = build.add(values, meta["type"], meta, bounds=name == "POSITION")
        meta = doc["accessors"][source["indices"]]
        indices = build.add(accessor(doc, blob, source["indices"]), "SCALAR", meta)
        primitives.append({"attributes": attributes, "indices": indices, "material": source["material"]})
    binds = np.stack([np.linalg.inv(world[j]).T.reshape(16) for j in order]).astype(np.float32)
    bind = build.add(binds, "MAT4", {"componentType": 5126})
    nodes.append({"name": f"{MODEL}.vmdl_c.body_hd", "mesh": 0, "skin": 0})
    images = [
        {"name": f"weapon_pist_taser {name}", "bufferView": image_view(build, image), "mimeType": "image/webp"}
        for name, image in [("color", color), ("ORM", orm), ("normal", octahedral(normal)), ("numerals", numerals)]
    ]
    assert [m["name"].split("/")[-1].removesuffix(".vmat") for m in doc["materials"]] == [
        "weapon_pist_taser", "weapon_pist_taser_chargemeter",
    ]
    out = {
        "asset": {"version": "2.0", "generator": "scripts/import-zeus/import.py"},
        "extensionsUsed": ["EXT_texture_webp", "KHR_materials_unlit"],
        "extensionsRequired": ["EXT_texture_webp"],
        "bufferViews": build.views,
        "accessors": build.accessors,
        "samplers": [{"magFilter": 9729, "minFilter": 9987}, {"magFilter": 9728, "minFilter": 9728, "wrapS": 33071, "wrapT": 33071}],
        "images": images,
        "textures": [
            {"sampler": int(i == 3), "extensions": {"EXT_texture_webp": {"source": i}}} for i in range(4)
        ],
        "materials": [
            {
                "name": "weapon_pist_taser",
                "pbrMetallicRoughness": {
                    "baseColorTexture": {"index": 0},
                    "metallicRoughnessTexture": {"index": 1},
                },
                "normalTexture": {"index": 2},
                "occlusionTexture": {"index": 1},
            },
            {
                "name": "weapon_pist_taser_chargemeter",
                "alphaMode": "MASK",
                "alphaCutoff": 0.5,
                "pbrMetallicRoughness": {
                    "baseColorTexture": {"index": 3}, "metallicFactor": 0, "roughnessFactor": 1,
                },
                "extensions": {"KHR_materials_unlit": {}},
            },
        ],
        "meshes": [{"primitives": primitives}],
        "skins": [{"joints": list(range(1, len(order) + 1)), "inverseBindMatrices": bind}],
        "nodes": nodes,
        "scenes": [{"name": "weapon_pist_taser.vmdl_c", "nodes": [0, len(nodes) - 1]}],
        "scene": 0,
    }
    write_glb(VIEW / "taser-hd.glb", out, bytes(build.blob))


def clip(name: str):
    resource = f"animation/anims/viewmodel/pistol/pistol_taser/{name}_taser.vnmclip"
    doc, blob = read_glb(export(resource, "--gltf_export_format", "glb", suffix=".glb"))
    blob = bytearray(blob)
    found, _, roots = joints(doc)
    changed = set()
    for animation in doc["animations"]:
        for channel in animation["channels"]:
            node, path = channel["target"]["node"], channel["target"]["path"]
            index = animation["samplers"][channel["sampler"]]["output"]
            if index in changed or path == "scale":
                continue
            changed.add(index)
            entry = doc["accessors"][index]
            values = accessor(doc, blob, index)
            convert = source_position if path == "translation" else source_rotation
            values = np.array([convert(row, node in roots) for row in values], np.float32)
            offset = doc["bufferViews"][entry["bufferView"]].get("byteOffset", 0) + entry.get("byteOffset", 0)
            blob[offset : offset + values.nbytes] = values.tobytes()
            for bound, pick in (("min", values.min(0)), ("max", values.max(0))):
                if bound in entry:
                    entry[bound] = pick.tolist()
    for index, node in enumerate(doc["nodes"]):
        node.pop("mesh", None)
        node.pop("skin", None)
        if index in found:
            root = index in roots
            if "translation" in node:
                node["translation"] = source_position(node["translation"], root)
            if root:
                node["rotation"] = source_rotation(node.get("rotation", [0, 0, 0, 1]), root)
    for key in ("skins", "meshes", "materials"):
        doc.pop(key, None)
    times = {s["input"] for a in doc["animations"] for s in a["samplers"]}
    duration = max(doc["accessors"][i]["max"][0] for i in times)
    # draw_taser's one sound event
    events = [{"m_flStartTime": {"m_flValue": 0.1}, "m_name": "weapon_taser.draw"}] if name == "draw" else []
    doc["animations"][0].update(name=f"{resource}_c", extras={"events": events})
    write_glb(VIEW / f"taser/{name}.glb", doc, bytes(blob))
    return duration


# --- finishes


def variables(path: Path):
    """The loose variables of a decompiled composite material, by name."""
    out: dict[str, object] = {}
    for part in re.split(r"(?=m_strName = )", path.read_text()):
        name = re.match(r'm_strName = "([^"]*)"', part)
        kind = re.search(r'm_nVariableType = "LOOSE_VARIABLE_TYPE_(\w+)"', part)
        if not name or not kind:
            continue

        def field(key: str, default=None):
            found = re.search(rf"\b{key} = ([^\n]+)", part)
            return found[1].strip() if found else default

        kind = kind[1]
        if kind == "BOOLEAN":
            value: object = field("m_bValueBoolean") == "true"
        elif kind.startswith("INTEGER"):
            value = int(field("m_nValueIntX", "0"))
        elif kind.startswith("FLOAT"):
            value = [
                tuple(float(field(f"m_flValueFloat{axis}{end}", "0")) for end in ("", "_Min", "_Max"))
                for axis in "XYZW"[: int(kind[5:])]
            ]
        elif "COLOR" in kind:
            value = [((c / 255 + 0.055) / 1.055) ** 2.4 if c > 10 else c / 255 / 12.92
                     for c in json.loads(field("m_cValueColor4"))[:3]]
        elif "TEXTURE" in kind:
            runtime = re.search(r'm_strTextureRuntimeResourcePath = resource_name:"([^"]*)"', part)
            value = runtime[1] if runtime else None
        else:
            continue
        out[name[1]] = value
    return out


def store(data: bytes, name: str):
    path = SKINS / "textures" / name
    path.write_bytes(gzip.compress(data, 9, mtime=0))
    return f"/skins/textures/{name}"


def pixels(member: str):
    image = shrink(Image.open(texture(member)).convert("RGBA"), 1024)
    data = struct.pack("<II", *image.size) + image.tobytes()
    return store(data, f"{digest(data)[:16]}.rgba.gz")


def position(member: str, like: str):
    """A half-float KTX2 with the same header as an existing weapon's position map."""
    path = texture(member, ".exr")
    with OpenEXR.File(str(path)) as file:
        channels = file.channels()
        planes = [channels[c].pixels for c in "RGBA" if c in channels] or [
            channels[key].pixels[..., i] for key in ("RGBA", "RGB") if key in channels
            for i in range(channels[key].pixels.shape[-1])
        ]
    if len(planes) == 3:
        planes.append(np.ones_like(planes[0]))
    data = np.stack(planes, -1).astype(np.float16).tobytes()
    old = gzip.decompress((PUBLIC / like.lstrip("/")).read_bytes())
    width, height = struct.unpack_from("<II", old, 20)
    offset, length = struct.unpack_from("<QQ", old, 80)
    assert planes[0].shape == (height, width) and length == len(data), (planes[0].shape, width, height)
    assert np.isfinite(np.frombuffer(data, np.float16)).all()
    data = old[:offset] + data
    return store(data, f"{digest(data)[:16]}.ktx2.gz")


def substrate():
    text = export(f"{MATERIALS}/composite_inputs/weapon_pist_taser_composite_inputs.vmat", suffix=".vmat").read_text()
    scale, length = (float(re.search(rf'"{key}"\s+"([^"]+)"', text)[1]) for key in ("g_flUvScale1", "g_flWeaponLength1"))
    folder = f"{MATERIALS}/composite_inputs/weapon_pist_taser"
    members = {
        "g_tAmbientOcclusion": f"{folder}_cavity_psd_6295d1de.vtex",
        "g_tColor": f"{folder}_substrate_color_psd_90d0f2e2.vtex",
        "g_tMasks": f"{folder}_masks_psd_1707f106.vtex",
        "g_tSurface": f"{folder}_surface_tga_720d2489.vtex",
        "g_tMetalness": f"{MATERIALS}/taser_rough_tga_7140d135.vtex",
        "g_tPosition": f"{folder}_pos_pfm_42a8d8a9.vtex",
    }
    return scale, length, members


def finish(kit: str, scale: float, length: float, members: dict[str, str]):
    source, donor, twin = FINISHES[kit]
    own = variables(export(f"weapons/paints/{source}.vcompmat", suffix=".vcompmat"))
    same = variables(export(f"weapons/paints/{twin}.vcompmat", suffix=".vcompmat"))
    paint = json.loads((SKINS / f"paints/{donor}.json").read_text())
    (target,) = paint["targets"]
    assert set(same) <= set(own), set(same) - set(own)
    # the donor's own textures, by resource, so shared ones are not stored twice
    urls = {same[key]: url for key, url in target["passes"][0]["textures"].items() if isinstance(same.get(key), str)}

    def use(member: str):
        shared = member.startswith("materials/")
        if shared and member in urls:
            return urls[member]
        return pixels(member)

    def values(key: str, old):
        new = own.get(key)
        if key == "g_flUvScale1":
            return 1.0 if old == 1.0 else scale
        if key == "g_flWeaponLength1":
            return length
        if key == "g_flWearAmount" or new is None or isinstance(new, str):
            return old
        if isinstance(new, bool):
            return type(old)(new)
        if isinstance(new, int):
            return new
        numbers = [v[0] if isinstance(v, tuple) else v for v in new]
        if key == "g_vPaintDurability":
            numbers = [1 - v for v in numbers]
        return numbers if isinstance(old, list) else numbers[0]

    textures: dict[str, str] = {}
    for step in target["passes"]:
        for key in step["textures"]:
            if key not in textures:
                if key == "g_tMasks" and own.get("g_bOverrideDefaultMasks"):
                    textures[key] = use(own["g_tPaintByNumberMasks"])
                elif key == "g_tPosition":
                    textures[key] = position(members[key], step["textures"][key])
                elif isinstance(own.get(key), str):
                    textures[key] = use(own[key])
                elif key in members:
                    textures[key] = use(members[key])
                else:
                    textures[key] = step["textures"][key]
            step["textures"][key] = textures[key]
        step["variables"] = {key: values(key, old) for key, old in step["variables"].items()}
        # the pass variables carry the unscaled value even where the render does not use it
        for key in ("g_flUvScale1",):
            if key in step["variables"]:
                step["variables"][key] = scale
    direct = {"g_tNormal": "g_tNormal", "g_tAmbientOcclusion": "g_tFinalAmbientOcclusion"}
    target["direct_textures"] = {key: use(own[direct[key]]) for key in target["direct_textures"]}
    target["target_vmat"] = f"{MATERIALS}/weapon_pist_taser.vmat"
    params = target["render"]["params"]
    target["render"]["params"] = {key: values(key, old) for key, old in params.items()}
    for group in target["rng"]["roll_order"]:
        for roll in group["rolls"]:
            _, key, axis = roll["key"].split(".")
            _, roll["min"], roll["max"] = own[key]["xyzw".index(axis)]
    return paint, own["g_flWearAmount"][0][1:]


# --- tables


def keyvalues(text: str):
    tokens = re.finditer(r'"((?:\\.|[^"\\])*)"|([{}])|//[^\n]*', text)
    stack: list[list] = [[]]
    for token in tokens:
        if token[2] == "{":
            stack.append([])
        elif token[2] == "}":
            block = stack.pop()
            stack[-1].append(block)
        elif token[1] is not None:
            stack[-1].append(token[1])
    return stack[0]


def pairs(block: list):
    return zip(block[::2], block[1::2])


def merged(block: list, key: str):
    for name, value in pairs(block):
        if name == key:
            yield from pairs(value)


def catalog(kits: dict[str, tuple]):
    _, game = keyvalues(export_text("scripts/items/items_game.txt"))
    english = dict(re.findall(r'^\s*"([^"]+)"\s+"((?:\\.|[^"\\])*)"', localization(), re.M))
    english = {key.lower(): value.replace('\\"', '"').replace("\\n", "\n") for key, value in english.items()}

    def tag(key: str):
        return english[key.lstrip("#").lower()]

    rarities = dict(merged(game, "paint_kits_rarity"))
    paints = {}
    for number, kit in merged(game, "paint_kits"):
        fields = dict(pairs(kit))
        if fields.get("name") in FINISHES:
            paints[fields["name"]] = (int(number), fields)
    collections = {}
    for name, block in merged(game, "item_sets"):
        fields = dict(pairs(block))
        for item in fields.get("items", [])[::2]:
            found = re.fullmatch(r"\[(\w+)\]weapon_taser", item)
            if found and found[1] in FINISHES:
                collections[found[1]] = tag(fields["name"])
    file = SKINS / "catalog.json"
    entries = [entry for entry in json.loads(file.read_text()) if entry["weapon"] != ID]
    text_file = CLIENT / "weapon-inspect-text.json"
    text = json.loads(text_file.read_text())
    del text["weapons"][ID:]
    text["weapons"].append(tag("CSGO_Item_Desc_Taser"))
    for kit, wear in kits.items():
        number, fields = paints[kit]
        identity = f"{ITEM}_{number}"
        (SKINS / f"paints/{ITEM}_{kit}.json").rename(SKINS / f"paints/{identity}.json")
        thumb = Image.open(
            export(f"panorama/images/econ/default_generated/weapon_taser_{kit}_light_png.vtex", suffix=".png")
        ).convert("RGBA")
        thumb.thumbnail((256, 192), Image.Resampling.LANCZOS)
        thumb.save(SKINS / f"thumbs/{identity}.webp", quality=88, method=6)
        entries.append({
            "id": identity, "weapon": ID, "paint": number, "name": tag(fields["description_tag"]),
            "rarity": RARITY[rarities[kit]], "body": "hd", "image": f"/skins/thumbs/{identity}.webp",
        })
        text["paints"][str(number)] = tag(fields["description_string"])
        if collection := collections.get(kit):
            if collection not in text["collections"]:
                text["collections"].append(collection)
            text["finishCollections"][identity] = text["collections"].index(collection)
        print(identity, entries[-1]["name"], entries[-1]["rarity"], wear, collections.get(kit))
    file.write_text(json.dumps(entries, indent=2, ensure_ascii=False) + "\n")
    text_file.write_text(json.dumps(text, indent=2, ensure_ascii=False) + "\n")


def export_text(member: str):
    out = CACHE / "raw" / member
    if not out.exists():
        subprocess.run([CLI, "-i", VPK, "-f", member, "-o", CACHE / "raw"], check=True, capture_output=True, cwd=CACHE)
    inputs[member] = digest(out.read_bytes())
    return out.read_text(encoding="utf-8", errors="replace")


def localization():
    return export_text("resource/csgo_english.txt")


def rows(durations: dict[str, float]):
    """The Zeus's row of each weapon table, in the units those tables use."""
    text = export("scripts/weapons.vdata", suffix=".vdata").read_text()
    start = text.index("\n\tweapon_taser = ")
    block = text[start : re.compile(r"\n\t\}").search(text, start).end()]

    def number(key: str, default=0.0):
        found = re.search(rf"\b{key} = (\[[^\]]*\]|[^\n]+)", block)
        if not found:
            return [default, default]
        value = found[1].strip()
        numbers = [float(v) for v in re.findall(r"-?[\d.]+(?:e-?\d+)?", value)]
        return numbers if len(numbers) > 1 else numbers * 2

    one = lambda key: number(key)[0]
    whole = lambda key: int(one(key))
    speed, cycle, spread = number("m_flMaxSpeed"), number("m_flCycleTime"), number("m_flSpread")
    table = {
        "source": "CS2 1.42.0.2, depot 2347770 manifest 2937179926468589707, scripts/weapons.vdata weapon_taser",
        # mp_taser_recharge_time
        "recharge": 30,
        "stats": {
            "id": ID, "slug": "taser", "name": "Zeus x27", "team": "both", "price": whole("m_nPrice"),
            "killAward": whole("m_nKillAward"), "damage": whole("m_nDamage"), "mag": 1, "reserveCount": 0,
            "reserveAsClips": False, "head": one("m_flHeadshotMultiplier"), "armorRatio": one("m_flArmorRatio"),
            "power": one("m_flPenetration"), "range": one("m_flRange"), "modifier": one("m_flRangeModifier"),
            "auto": False, "pellets": 1, "delay": cycle, "maxSpeed": speed, "spread": spread, "reload": 0,
            "deploy": one("m_flDeployDuration") or 1, "burstCycle": 0, "burstSpacing": 0, "zoomTime0": 0,
            "zoomTime1": 0, "zoomTime2": 0, "zoomLevels": 0, "zoomFov1": 90, "zoomFov2": 90, "unzoomsAfterShot": False,
        },
        "accuracy": {
            "id": ID, "slug": "taser", "stand": number("m_flInaccuracyStand"), "crouch": number("m_flInaccuracyCrouch"),
            "move": number("m_flInaccuracyMove"), "fire": number("m_flInaccuracyFire"),
            "jump": number("m_flInaccuracyJump"), "land": number("m_flInaccuracyLand"),
            "ladder": number("m_flInaccuracyLadder"), "spread": spread, "maxSpeed": speed,
            "jumpInitial": one("m_flInaccuracyJumpInitial"), "jumpApex": one("m_flInaccuracyJumpApex"),
            "reload": one("m_flInaccuracyReload"),
        },
        "recoil": {
            "id": ID, "slug": "taser", "seed": whole("m_nRecoilSeed"), "angle": number("m_flRecoilAngle"),
            "angleVariance": number("m_flRecoilAngleVariance"), "magnitude": number("m_flRecoilMagnitude"),
            "magnitudeVariance": number("m_flRecoilMagnitudeVariance"), "cycleTime": cycle, "fullAuto": False,
            "recoveryStand": one("m_flRecoveryTimeStand"), "recoveryCrouch": one("m_flRecoveryTimeCrouch"),
            "recoveryStandFinal": one("m_flRecoveryTimeStandFinal"),
            "recoveryCrouchFinal": one("m_flRecoveryTimeCrouchFinal"),
            "recoveryTransitionStart": whole("m_nRecoveryTransitionStartBullet"),
            "recoveryTransitionEnd": whole("m_nRecoveryTransitionEndBullet"),
        },
        "actions": {
            name: {"duration": durations[name], "markers": {}, "loopDuration": 0} for name in ("draw", "shoot1")
        },
    }
    (SIMULATION / "zeus.json").write_text(json.dumps(table, indent=2) + "\n")
    return table


def poses():
    """Its third-person grip and actions, from the character animation pack already shipped."""
    doc, blob = read_glb(PUBLIC / "models/agents/inspects/animations/world/pistol/pistol_taser.glb")
    grip, hits, actions, extra = character(doc, blob, "taser")
    file = PUBLIC / "models/animations/grips/poses.json.gz"
    table = json.loads(gzip.decompress(file.read_bytes()))
    skeleton, _ = read_glb(VIEW / "taser-hd.glb")
    bones = {}
    base = None
    for node in skeleton["nodes"][1:-1]:
        # bind pose relative to the weapon bone, whose children come after it
        local = matrix(node["rotation"], node["translation"])
        parent = next((n["name"] for n in skeleton["nodes"][1:-1] if skeleton["nodes"].index(node) in n.get("children", [])), None)
        if parent is None:
            base, bones[node["name"]] = local, (np.eye(4), [0, 0, 0, 1])
        else:
            up, turn = bones[parent]
            bones[node["name"]] = (up @ local, multiply(turn, node["rotation"]))
    assert base is not None
    rest = {name: {"p": m[:3, 3].tolist(), "q": q, "s": 1} for name, (m, q) in bones.items()}
    table["t"][str(ID)] = {stance: {**pose, "weaponBones": rest} for stance, pose in grip.items()}
    file.write_bytes(gzip.compress(json.dumps(table, separators=(",", ":")).encode(), 9, mtime=0))

    file = SIMULATION / "player-hitboxes.json"
    boxes = json.loads(file.read_text())
    data = np.frombuffer(base64.b64decode(boxes["data"]), np.float32)
    if str(ID) in boxes["actions"]:
        first = min(t[part][0] for clip in boxes["actions"][str(ID)].values() for t in clip["tracks"] for part in ("times", "values"))
        data = data[:first]
    for clip_ in actions.values():
        for track in clip_["tracks"]:
            for part in ("times", "values"):
                track[part][0] += len(data)
    boxes["grips"][str(ID)] = hits
    boxes["actions"][str(ID)] = actions
    boxes["data"] = base64.b64encode(np.concatenate([data, extra]).astype(np.float32).tobytes()).decode()
    text = json.dumps(boxes, indent=2)
    # tracks and bones stay on one line, as the formatter keeps them
    text = re.sub(r"\{([^{}]*)\}", lambda found: "{ " + " ".join(found[1].split()) + " }"
                  if re.match(r'\s*"(p|name)": [^{}]*"(q|values)":', found[1]) else found[0], text)
    file.write_text(text + "\n")


def character(doc: dict, blob: bytes, token: str):
    clips = {a["name"]: a for a in doc["animations"]}
    nodes = doc["nodes"]
    parents = {c: i for i, node in enumerate(nodes) for c in node.get("children", [])}
    names = {}
    for index, node in enumerate(nodes):
        names.setdefault(node.get("name"), index)

    def sample(name: str):
        pose = {i: [n.get("translation", [0, 0, 0]), n.get("rotation", [0, 0, 0, 1])] for i, n in enumerate(nodes)}
        for channel in clips[name]["channels"]:
            path = channel["target"]["path"]
            if path != "scale":
                sampler = clips[name]["samplers"][channel["sampler"]]
                pose[channel["target"]["node"]][path == "rotation"] = accessor(doc, blob, sampler["output"])[0].tolist()
        return pose

    def world(pose, index):
        chain = [index]
        while chain[-1] in parents:
            chain.append(parents[chain[-1]])
        out = np.eye(4)
        for joint in reversed(chain):
            out = out @ matrix(pose[joint][1], pose[joint][0])
        return out

    grip, hits = {}, {}
    pelvis = names["pelvis"]
    skin = [i for i in range(len(nodes)) if (lambda j: any(p == pelvis for p in chainof(parents, j)))(i)]
    for stance, infix in (("stand", ""), ("crouch", "crouch_")):
        name = f"idle_{infix}{token}.vnmclip+non_additive"
        pose = sample(name)
        bones = {
            nodes[i]["name"]: {"p": [v / INCH for v in pose[i][0]], "q": list(pose[i][1])}
            for i in skin
            if not nodes[i]["name"].startswith("attach")
        }
        hand, wpn = world(pose, names["hand_R"]), world(pose, names["wpn"])
        turn = hand[:3, :3].T
        relative = np.eye(4)
        relative[:3, :3] = turn @ wpn[:3, :3] / INCH
        relative[:3, 3] = turn @ (wpn[:3, 3] - hand[:3, 3]) / INCH
        grip[stance] = {"clip": name, "bones": bones, "hand": "hand_R", "attachment": relative.T.reshape(16).tolist()}
        hits[stance] = {"clip": name, "bones": {bone: bones[bone] for bone in UPPER_BODY}}
    # every shipped crouch grip keeps the standing pelvis position
    grip["crouch"]["bones"]["pelvis"]["p"] = grip["stand"]["bones"]["pelvis"]["p"]
    extra: list[np.ndarray] = []
    size = 0
    actions = {}
    for key, name in (("draw_crouch", f"draw_crouch_{token}"), ("draw", f"draw_{token}"), ("shoot", f"shoot_{token}.vnmclip+non_additive")):
        animation = clips[name]
        tracks, duration = [], 0.0
        for bone in UPPER_BODY:
            for channel in animation["channels"]:
                if channel["target"] != {"node": names[bone], "path": "rotation"}:
                    continue
                sampler = animation["samplers"][channel["sampler"]]
                track = {"name": f"{bone}.quaternion"}
                for part, index in (("times", sampler["input"]), ("values", sampler["output"])):
                    values = accessor(doc, blob, index).reshape(-1)
                    track[part] = [size, len(values)]
                    extra.append(values)
                    size += len(values)
                    if part == "times":
                        duration = max(duration, float(values[-1]))
                tracks.append(track)
        actions[key] = {"name": name, "duration": round(duration, 6), "tracks": tracks}
    return grip, hits, actions, np.concatenate(extra)


def chainof(parents, index):
    while True:
        yield index
        if index not in parents:
            return
        index = parents[index]


def icons():
    svg = export("panorama/images/icons/equipment/taser.vsvg", suffix=".svg")
    (PUBLIC / "icons/buy/taser.svg").write_text(svg.read_text())
    png = bytes(resvg_py.svg_to_bytes(svg_string=svg.read_text(), height=32))
    (PUBLIC / "icons/taser.png").write_bytes(png)
    still = Image.open(export("panorama/images/econ/weapons/base_weapons/weapon_taser_png.vtex", suffix=".png")).convert("RGBA")
    still.thumbnail((512, 384), Image.Resampling.LANCZOS)
    still.save(SKINS / f"defaults/{ID}.webp", quality=90, method=6)


def kv3(text: str):
    tokens = re.findall(
        r'[a-z_]+:"(?:\\.|[^"\\])*"|"(?:\\.|[^"\\])*"|[{}\[\],=]|[^\s{}\[\],="]+',
        re.sub(r"<!--.*?-->", "", text, flags=re.S),
    )
    at = 0

    def value():
        nonlocal at
        token = tokens[at]
        at += 1
        if token in "{[":
            block: dict | list = {} if token == "{" else []
            while tokens[at] not in "}]":
                if isinstance(block, dict):
                    key = tokens[at]
                    at += 2
                    block[key] = value()
                else:
                    block.append(value())
                at += tokens[at] == ","
            at += 1
            return block
        if token in ("true", "false", "null"):
            return {"true": True, "false": False, "null": None}[token]
        if token.endswith('"'):
            return token[token.index('"') + 1 : -1]
        return float(token) if re.search(r"[.e]", token) else int(token)

    return value()


def operator(entry):
    """An operator in the shape of effects/muzzle/flashes.json: no m_ prefixes, literals unwrapped."""
    if isinstance(entry, list):
        return [operator(v) for v in entry]
    if not isinstance(entry, dict):
        return entry
    kind = entry.get("m_nType")
    if kind == "PF_TYPE_LITERAL":
        return entry.get("m_flLiteralValue", 0)
    if kind == "PVEC_TYPE_LITERAL":
        return entry["m_vLiteralValue"]
    keep = {"m_nType", "m_flRandomMin", "m_flRandomMax", "m_bHasRandomSignFlip"} if kind == "PF_TYPE_RANDOM_UNIFORM" else entry
    return {k.removeprefix("m_"): operator(v) for k, v in entry.items() if k in keep}


FX = "particles/weapons/cs_weapon_fx"


def effects():
    file = PUBLIC / "effects/muzzle/flashes.json"
    data = json.loads(file.read_text())

    def system(name: str, drop=()):
        source = kv3(export(f"{FX}/{name}.vpcf", suffix=".vpcf").read_text())
        parts = {
            part: [
                {k: v for k, v in operator(entry).items() if k not in drop}
                for entry in source.get(f"m_{key}", [])
                if entry["_class"] not in drop and not entry.get("m_bOnlyRenderInEffectsBloomPass")
            ]
            for part, key in (("emit", "Emitters"), ("init", "Initializers"), ("op", "Operators"), ("render", "Renderers"))
        }
        out = {"group": 0, "max": source["m_nMaxParticles"], "behavior": source["m_nBehaviorVersion"], "pre": [], **parts,
               "force": [], "children": [], "configs": {}}
        for key in ("flConstantRadius", "ConstantColor"):
            if f"m_{key}" in source:
                out[key] = source[f"m_{key}"]
        data["systems"][name] = out
        return out

    # the browser blends display colors, so three additive cards would sum to white; this makes them
    # sum to what they do in linear light
    system("weapon_taser_glow")["render"][0]["flOverbrightFactor"] = 0.3
    system("weapon_taser_sparks")
    # the flash's MOD2X sprite has no counterpart in the browser's particle runtime
    children = [{"name": f"weapon_taser_{part}", "delay": 0, "disabled": False} for part in ("glow", "sparks")]
    system("weapon_muzzle_flash_taser")["children"] = children
    # the tracer's own control points and range test are applied by the caller
    impact = system("weapon_taser_glow_impact", ("TransformInput", "flOpStrength", "C_INIT_DistanceToCPInit"))
    impact["emit"] = [{"_class": "C_OP_InstantaneousEmitter", "nParticlesToEmit": 3}]
    impact["op"] = [entry for entry in impact["op"] if entry["_class"] != "C_OP_RemapScalar"]

    glow = "materials/particle/particle_glow_04.vtex"
    crack = "materials/particle/ground/crack_growth_01.vtex"
    out = PUBLIC / "effects/muzzle"
    Image.open(export(glow, suffix=".png")).convert("RGBA").resize((128, 128), Image.Resampling.LANCZOS).save(
        out / "particle_glow_04.webp", quality=90, method=6
    )
    sheet = export(crack, suffix=".mks")
    atlas = Image.new("RGBA", (512, 512))
    for frame in range(16):
        cell = Image.open(sheet.with_name(f"crack_growth_01_seq0_{frame}.png")).convert("RGBA")
        atlas.paste(cell.resize((128, 128), Image.Resampling.LANCZOS), (frame % 4 * 128, frame // 4 * 128))
    atlas.save(out / "crack_growth_01.webp", quality=90, method=6)
    Image.open(export("materials/particle/flames/beam_flame.vtex", suffix=".png")).convert("RGBA").save(
        PUBLIC / "effects/taser-wire.webp", quality=90, method=6
    )
    data["textures"][glow] = {"file": "particle_glow_04.webp", "cols": 1, "rows": 1, "sequences": [[0, 1]], "clamp": [True]}
    data["textures"][crack] = {"file": "crack_growth_01.webp", "cols": 4, "rows": 4, "sequences": [[0, 16]], "clamp": [True]}

    def reference(name: str):
        return {"system": name, "config": None, "attachment": "muzzle_flash", "follow": True}

    data["weapons"]["taser"] = {
        "world": reference("weapon_muzzle_flash_taser"), "view": reference("weapon_taser_glow"),
    }
    data["attachments"]["taser"] = {
        "muzzle_flash": {"bone": "weapon_offset", "offset": [4.817113, -0.001182, -0.719068], "rotation": [0, 0, 0, 1]},
    }
    file.write_text(json.dumps(data, separators=(",", ":")) + "\n")

    # the agents' animation packs already hold the Zeus's clips
    file = PUBLIC / "models/agents/inspects/animations.json"
    agents = json.loads(file.read_text())
    agents["weapon_packs"]["31"] = [
        "weapon/taser", "weapon/pistol", "weapon/pistol01", "world/pistol/pistol_taser", "world/pistol/_default_pistol",
    ]
    file.write_text(json.dumps(agents, separators=(", ", ": "), ensure_ascii=False) + "\n")

    file = CLIENT / "tracers.json"
    tracers = json.loads(file.read_text())
    tracers["weapons"]["taser"] = {"system": "taser", "frequency": [1, 1]}
    file.write_text(json.dumps(tracers, indent=2) + "\n")


def pack_sounds():
    """Adds the clips to the pack the game loads its effects from; every other clip keeps its bytes."""
    audio = PUBLIC / "audio"
    pack = (audio / "startup.bin").read_bytes()
    start = 12 + struct.unpack("<I", pack[8:12])[0]
    clips = [
        (entry["url"], pack[start + entry["offset"] :][: entry["length"]])
        for entry in json.loads(pack[12:start])
        if not entry["url"].startswith("/audio/taser_")
    ]
    clips += [(f"/audio/{file.name}", file.read_bytes()) for file in sorted(audio.glob("taser_*.ogg"))]
    index, offset = [], 0
    for url, data in clips:
        index.append({"url": url, "offset": offset, "length": len(data), "sha256": hashlib.sha256(data).hexdigest()})
        offset += len(data)
    encoded = json.dumps(index, separators=(",", ":")).encode()
    pack = b"AUDP" + struct.pack("<II", 1, len(encoded)) + encoded + b"".join(data for _, data in clips)
    (audio / "startup.bin").write_bytes(pack)
    file = audio / "startup-source.json"
    source = json.loads(file.read_text())
    source |= {"bytes": len(pack), "sha256": hashlib.sha256(pack).hexdigest(), "clips": index}
    file.write_text(json.dumps(source, indent=2) + "\n")


def inspect_camera():
    # inspect.vts: secondaries fall back to cam_0
    file = CLIENT / "weapon-inspect-cameras.json"
    data = json.loads(file.read_text())
    data["weaponCameras"][56:] = ["0"]
    file.write_text(json.dumps(data, indent=2) + "\n")


def sounds():
    text = export("soundevents/game_sounds_weapons.vsndevts", suffix=".vsndevts").read_text()
    file = CLIENT / "sound-ranges.json"
    ranges = json.loads(file.read_text())
    for name, event in SOUNDS.items():
        wav = export(f"sounds/weapons/taser/{name}.vsnd", suffix=".wav")
        subprocess.run(
            ["ffmpeg", "-loglevel", "error", "-y", "-i", wav, "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact",
             "-ac", "1", "-ar", "48000", "-c:a", "libopus", "-b:a", "96k", PUBLIC / f"audio/{name}.ogg"],
            check=True,
        )
        start = text.index(f"\n\t{event} = ")
        block = text[start : text.index("\n\t}", start)]

        def field(key: str, default=0.0):
            found = re.search(rf"\b{key} = ([\d.]+)", block)
            return float(found[1]) if found else default

        curve = re.search(r"distance_volume_mapping_curve = \s*\[(.*?)\n\t\t\]", block, re.S)
        points = [
            [float(v) for v in re.findall(r"-?[\d.]+(?:e-?\d+)?", row)]
            for row in re.findall(r"\[([^\[\]]+)\]", curve[1])
        ] if curve else ranges["clips"]["p250_draw"]["curve"]
        assert all(len(point) == 6 for point in points), (event, points)
        ranges["clips"][name] = {
            "event": event, "volume": field("volume", 1.0), "occlusion": field("occlusion_intensity", 0.4), "curve": points,
        }
        print(name, ranges["clips"][name]["volume"], "curve" if curve else "no curve", points[-1][0])
    file.write_text(json.dumps(ranges, indent=2) + "\n")


def main():
    CACHE.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor() as pool:
        durations = dict(zip(names := ["idle", "draw", "shoot1", "lookat01"], pool.map(clip, names)))
    model()
    rows(durations)
    poses()
    icons()
    sounds()
    pack_sounds()
    effects()
    inspect_camera()
    scale, length, members = substrate()
    kits = {}
    for kit in FINISHES:
        paint, kits[kit] = finish(kit, scale, length, members)
        (SKINS / f"paints/{ITEM}_{kit}.json").write_text(json.dumps(paint, separators=(",", ":")) + "\n")
    catalog(kits)
    (VIEW / "taser/source.json").write_text(json.dumps({
        "generator": "uv run scripts/import-zeus/import.py",
        "source": "CS2 1.42.0.2, depot 2347770 manifest 2937179926468589707",
        "tool": "Source2Viewer-CLI 21.2",
        "durations": durations,
        "inputs": dict(sorted(inputs.items())),
        "sounds": [
            {"name": name, "event": event, "outputSha256": hashlib.sha256((PUBLIC / f"audio/{name}.ogg").read_bytes()).hexdigest()}
            for name, event in SOUNDS.items()
        ],
    }, indent=2) + "\n")


if __name__ == "__main__":
    main()
