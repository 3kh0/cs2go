# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "openexr", "pillow"]
# ///
"""Pack the case-camera portion of a Source2Viewer vanity world as a self-contained GLB."""

import hashlib
import io
import json
import math
import re
import struct
import sys
import subprocess
import tempfile
from collections import defaultdict
from pathlib import Path

import numpy as np
import OpenEXR
from PIL import Image


def rotation(x, y, z, w):
    return np.array(
        [
            [1 - 2 * y * y - 2 * z * z, 2 * x * y - 2 * z * w, 2 * x * z + 2 * y * w],
            [2 * x * y + 2 * z * w, 1 - 2 * x * x - 2 * z * z, 2 * y * z - 2 * x * w],
            [2 * x * z - 2 * y * w, 2 * y * z + 2 * x * w, 1 - 2 * x * x - 2 * y * y],
        ]
    )


def clutter(text):
    for block in text.split("m_instancePositions =")[1:]:
        name = re.search(r'm_renderableModel = resource:".*/(.*?).vmdl"', block)[1]

        def values(key, end):
            field = block.split(key, 1)[-1].split(end, 1)[0]
            return np.fromstring(re.sub(r"[\[\],]", " ", field), sep=" ")

        positions = values("m_instancePositions =", "m_instanceScales").reshape(-1, 3)
        scales = values("m_instanceScales =", "m_instanceTintSrgb")
        orientations = values("m_InstanceOrientations32 =", "]")
        for pos, scale, bits in zip(positions, scales, orientations, strict=True):
            q = int(bits)
            x = (q & 2047) * 2 / 2047 - 1
            y = ((q >> 11) & 1023) * 2 / 1023 - 1
            z = ((q >> 21) & 1023) * 2 / 1023 - 1
            w = math.sqrt(max(0.000001, 1 - x * x - y * y - z * z)) * (
                -1 if q < 0 else 1
            )
            yield name, pos[[1, 2, 0]] * 0.0254, rotation(y, z, x, w) * scale


class Model:
    def __init__(self, path):
        self.root = path.parent
        self.doc = json.loads(path.read_bytes())
        self.buffers = [
            (self.root / b["uri"]).read_bytes() for b in self.doc["buffers"]
        ]

    def read(self, index):
        a = self.doc["accessors"][index]
        b = self.doc["bufferViews"][a["bufferView"]]
        dtype = {5126: "f4", 5125: "u4", 5123: "u2", 5121: "u1"}[a["componentType"]]
        width = 1 if a["type"] == "SCALAR" else int(a["type"][-1])
        return np.frombuffer(
            self.buffers[b["buffer"]],
            dtype,
            a["count"] * width,
            b.get("byteOffset", 0) + a.get("byteOffset", 0),
        ).reshape(-1, width)

    def primitives(self):
        for node in self.doc["nodes"]:
            if "mesh" not in node or "skin" in node:
                continue
            matrix = np.array(node.get("matrix", np.eye(4))).reshape(4, 4).T
            for part in self.doc["meshes"][node["mesh"]]["primitives"]:
                attr = part["attributes"]
                if "material" not in part or "TEXCOORD_0" not in attr:
                    continue
                mat = self.doc["materials"][part["material"]]
                vmat = mat.get("extras", {}).get("vmat", {})
                pbr = mat.get("pbrMetallicRoughness", {})
                if "baseColorTexture" not in pbr or vmat.get("ShaderName") in (
                    "csgo_effects.vfx",
                    "csgo_tools.vfx",
                ):
                    continue
                if any(
                    x in vmat.get("Name", "") for x in ("/tools/", "/dev/", "fog_card")
                ):
                    continue
                tex = self.doc["textures"][pbr["baseColorTexture"]["index"]]
                path = self.root / self.doc["images"][tex["source"]]["uri"]
                pos = self.read(attr["POSITION"]) @ matrix[:3, :3].T + matrix[:3, 3]
                yield part, mat, path, pos


def world(native, scene):
    root = Path(native) / "maps" / (native + "_vanity")
    origin = np.array(scene["item"])[[1, 2, 0]] * 0.0254
    yaw = math.radians(scene["camera"]["angles"][1])
    c, s = math.cos(yaw), math.sin(yaw)
    basis = np.array([[-c, 0, s], [0, 1, 0], [-s, 0, -c]])
    far = 65 if native in ("ar_baggage", "de_dust2", "de_mirage", "cs_italy") else 24
    groups = defaultdict(list)
    light = root / "lightmaps/irradiance.exr"
    irradiance = (
        next(iter(OpenEXR.File(str(light)).channels().values())).pixels[:, :, :3]
        if light.exists()
        else None
    )

    def add(model, shift, turn, detail=False):
        for part, mat, path, xyz in model.primitives():
            pos = (xyz @ turn.T + shift - origin) @ basis.T
            tri = model.read(part["indices"]).reshape(-1, 3)
            # Conservative union of the three frusta, including ultrawide.
            x, y, z = pos.T
            depth = 5.9 - z
            planes = (
                depth,
                0.7 * depth + x,
                0.7 * depth - x,
                1.3 + 0.24 * depth - y,
                y + 0.55 * depth - 0.65,
                z + far,
            )
            for plane in planes:
                tri = tri[(plane[tri] >= 0).any(axis=1)]
                if not len(tri):
                    break
            if not len(tri):
                continue
            idx, indices = np.unique(tri.flatten(), return_inverse=True)
            attr = part["attributes"]
            uv = model.read(attr["TEXCOORD_0"])[idx]
            pbr = mat["pbrMetallicRoughness"]
            tint = np.array(pbr.get("baseColorFactor", [1] * 4)[:3])
            color = np.ones((len(idx), 3))
            if not detail and irradiance is not None:
                for key in ("TEXCOORD_2", "TEXCOORD_1"):
                    if key not in attr:
                        continue
                    coords = model.read(attr[key])[idx]
                    if coords.min() < 0 or coords.max() > 1:
                        continue
                    u, v = (
                        (coords * (np.array(irradiance.shape[:2][::-1]) - 1))
                        .round()
                        .astype(int)
                        .T
                    )
                    color = np.clip(irradiance[v, u].astype(float) * 1.8, 0.15, 2.0)
                    break
            key = (path, mat.get("alphaMode", "OPAQUE"), detail)
            groups[key].append((pos[idx], uv, color * tint, indices))

    add(Model(root / "world.gltf"), np.zeros(3), np.eye(3))
    if native == "de_cache":
        models = {}
        for name, shift, turn in clutter(Path(native + "-node.txt").read_text()):
            if np.linalg.norm(shift - origin) > 9:
                continue
            if name not in models:
                models[name] = Model(root / "worldnodes" / (name + ".gltf"))
            add(models[name], shift, turn, True)
    return groups


def pack(groups, gains):
    data = bytearray()
    parts, images, textures, materials, views, accessors = [], [], [], [], [], []

    def view(blob):
        views.append(dict(buffer=0, byteOffset=len(data), byteLength=len(blob)))
        data.extend(blob)
        data.extend(bytes(-len(data) % 4))
        return len(views) - 1

    def accessor(array, kind, position=False):
        a = dict(
            bufferView=view(array.tobytes()),
            componentType=5126 if array.dtype.kind == "f" else 5125,
            count=len(array),
            type=kind,
        )
        if position:
            a.update(min=array.min(0).tolist(), max=array.max(0).tolist())
        accessors.append(a)
        return len(accessors) - 1

    loaded = {}
    for (path, mode, detail), meshes in groups.items():
        if path.stem not in gains:
            continue
        pos, uv, color, indices = zip(*meshes)
        xyz = np.concatenate(pos).astype("f4")
        if path not in loaded:
            image = Image.open(path)
            size = 1024 if np.min(abs(xyz[:, 2])) < 3 or detail else 512
            image.thumbnail((size, size), Image.Resampling.LANCZOS)
            if mode == "OPAQUE":
                image = image.convert("RGB")
            blob = io.BytesIO()
            image.save(blob, "WEBP", quality=88)
            images.append(dict(bufferView=view(blob.getvalue()), mimeType="image/webp"))
            loaded[path] = len(textures)
            textures.append(
                dict(extensions={"EXT_texture_webp": dict(source=len(images) - 1)})
            )
        materials.append(
            dict(
                name=path.stem,
                alphaMode=mode,
                doubleSided=True,
                alphaCutoff=0.4,
                extensions={"KHR_materials_unlit": {}},
                pbrMetallicRoughness=dict(baseColorTexture=dict(index=loaded[path])),
            )
        )
        offsets = np.cumsum([0] + [len(x) for x in pos[:-1]])
        faces = np.concatenate([a + b for a, b in zip(indices, offsets)]).astype("u4")
        attributes = dict(
            POSITION=accessor(xyz, "VEC3", True),
            TEXCOORD_0=accessor(np.concatenate(uv).astype("f4"), "VEC2"),
            COLOR_0=accessor(
                np.clip(
                    np.concatenate(color).astype("f4") * gains[path.stem] / 8, 0, 1
                ).astype("f4"),
                "VEC3",
            ),
        )
        parts.append(
            dict(
                attributes=attributes,
                indices=accessor(faces, "SCALAR"),
                material=len(materials) - 1,
            )
        )
        print(
            path.stem,
            mode,
            len(faces) // 3,
            xyz.min(0).round(1),
            xyz.max(0).round(1),
            flush=True,
        )
    doc = dict(
        asset=dict(version="2.0"),
        scene=0,
        scenes=[dict(nodes=[0])],
        nodes=[dict(mesh=0)],
        meshes=[dict(primitives=parts)],
        images=images,
        textures=textures,
        materials=materials,
        extensionsUsed=["EXT_texture_webp", "KHR_materials_unlit"],
        extensionsRequired=["EXT_texture_webp"],
        buffers=[dict(byteLength=len(data))],
        bufferViews=views,
        accessors=accessors,
    )
    header = json.dumps(doc, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    raw = (
        struct.pack(
            "<4sIII4s", b"glTF", 2, 28 + len(header) + len(data), len(header), b"JSON"
        )
        + header
        + struct.pack("<I4s", len(data), b"BIN\0")
        + data
    )
    return raw


def main(natives):
    models = Path(__file__).resolve().parents[2] / "packages/assets/public/models"
    scenes = json.loads((models / "inspection-lighting/scenes.json").read_bytes())
    folder = models / "case-scenes"
    manifest = folder / "source.json"
    source = json.loads(manifest.read_bytes())
    for native in natives:
        name = native.split("_", 1)[-1]
        scene = scenes[name]["profiles"]["case"]
        record = source["maps"][name]
        if record["input"] != f"maps/{native}_vanity.vpk":
            raise ValueError(native)
        target = folder / (name + ".glb")
        with tempfile.TemporaryDirectory(dir=".") as scratch:
            intermediate = Path(scratch) / "world.glb"
            intermediate.write_bytes(pack(world(native, scene), record["materials"]))
            subprocess.run(
                [
                    "gltfpack",
                    "-i",
                    str(intermediate),
                    "-o",
                    str(target),
                    "-cc",
                    "-km",
                    "-noq",
                ],
                check=True,
            )
        record["sha256"] = hashlib.sha256(target.read_bytes()).hexdigest()
    manifest.write_text(
        json.dumps(source, indent=2) + "\n", encoding="utf8", newline="\n"
    )


if __name__ == "__main__":
    main(sys.argv[1:])
