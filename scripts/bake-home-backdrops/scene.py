"""Blender side of bake.py: one menu scene's depth and the light at its agent."""

import json, math, os, re, sys
import bpy, mathutils

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import materials

root, source, m, W, out = sys.argv[sys.argv.index("--") + 1 :]
W = int(W)
st = json.load(open(f"{root}/apps/game/src/data/home-backdrops.json"))["maps"][m]
I = 0.0254
# watts per unit of Source brightness, matched to Nuke in CS2; only its lamps matter
LAMP_POWER = 300
bpy.ops.wm.read_factory_settings(use_empty=True)
folder = f"{source}/{m}/maps"
bpy.ops.import_scene.gltf(filepath=f"{folder}/de_{m}_vanity.glb")
materials.fix(folder, f"{source}/textures")
sc = bpy.context.scene
V = mathutils.Vector
f = lambda p: V((p[1], -p[0], p[2])) * I


def d(p, y):
    p, y = math.radians(p), math.radians(y)
    return f((math.cos(p) * math.cos(y), math.cos(p) * math.sin(y), -math.sin(p))).normalized()


cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
sc.collection.objects.link(cam)
sc.camera = cam
cam.location = f(st["camera"])
cam.rotation_euler = d(st["pitch"], st["yaw"]).to_track_quat("-Z", "Y").to_euler()
cam.data.sensor_fit = "VERTICAL"
cam.data.angle = 2 * math.atan(math.tan(math.radians(st["fov"] / 2)) * 1.3)
cam.data.clip_start = 0.1
cam.data.clip_end = 5000
FX = re.compile(
    r"chick|_backdrop_0|fog_card|egg_basic|^basket|trashdecal04a|steam_|dust_\d|clouds_0|dust_arch|sun_glow|tools_|^physics_(?!trash)"
)
for o in sc.objects:
    if o.type != "MESH":
        continue
    names = [s.material.name for s in o.material_slots if s.material]
    if names and all(FX.search(n) for n in names):
        o.hide_render = True
for blk in re.split(r"\n====\d+====\n", open(f"{source}/entities/{m}.txt").read()):
    e_ = dict(re.findall(r"^(\S+)\s+(.*)$", blk, re.M))
    c_ = e_.get("classname", "").strip('"')
    if c_ not in ("light_barn", "light_rect", "light_omni2") or "light_item" in e_.get(
        "targetname", ""
    ):
        continue
    A = lambda k: json.loads(e_[k])
    L = bpy.data.lights.new("l", "SPOT" if c_ == "light_barn" else "POINT")
    s = bpy.data.objects.new("l", L)
    sc.collection.objects.link(s)
    s.location = f(A("origin"))
    an = A("angles")
    s.rotation_euler = d(an[0], an[1]).to_track_quat("-Z", "Y").to_euler()
    L.energy = 2 ** float(e_["brightness"]) * LAMP_POWER
    L.color = [(c / 255) ** 2.2 for c in A("color")]
    L.shadow_soft_size = 0.15
    s.visible_glossy = False
    if L.type == "SPOT":
        L.spot_size = math.radians(165 if A("size_params")[2] > 0.05 else 80)
        L.spot_blend = 0.6
if st["sun"] and m != "nuke":
    for o in [o for o in sc.objects if o.type == "LIGHT" and o.data.type == "SUN"]:
        bpy.data.objects.remove(o)
    L = bpy.data.lights.new("sun", "SUN")
    s = bpy.data.objects.new("sun", L)
    sc.collection.objects.link(s)
    s.rotation_euler = d(st["sun"]["pitch"], st["sun"]["yaw"]).to_track_quat("-Z", "Y").to_euler()
    L.energy = st["sun"]["brightness"] * math.pi
    L.angle = math.radians(0.2)
    L.color = [(c / 255) ** 2.2 for c in st["sun"]["color"]]
SKY = dict(
    mirage=("skybox/sky_de_mirage_exr_71e5f2a1", 1, 0),
    nuke=("skybox/sky_de_nuke_exr_f04e84b2", 1.33, 181.667),
    vertigo=("skybox/sky_de_vertigo_exr_c70a3937", 1.5, 247.5),
    inferno=("de_inferno/skybox/inferno_sky_01_exr_773ad3d7_SkyTexture", 1.75, 25),
    cache=("de_cache/sky/de_cache_sky_001_exr_c98347d7", 3, 111),
    dust2=("skybox/sky_de_dust2_exr_908a35ba", 1, 0),
)
sp, br, yaw = SKY[m]
w = bpy.data.worlds.new("w")
sc.world = w
w.use_nodes = True
N = w.node_tree.nodes
K = w.node_tree.links
bg = next(n for n in N if n.type == "BACKGROUND")
im = bpy.data.images.load(f"{source}/files/materials/{sp}.exr")
e = N.new("ShaderNodeTexEnvironment")
e.image = im
tc = N.new("ShaderNodeTexCoord")
mp = N.new("ShaderNodeMapping")
mp.inputs["Rotation"].default_value[2] = -math.radians(yaw + 90)
K.new(tc.outputs["Generated"], mp.inputs[0])
K.new(mp.outputs[0], e.inputs[0])
K.new(e.outputs[0], bg.inputs[0])
bg.inputs[1].default_value = br * (0.5 if m == "nuke" else 1)
sc.render.engine = "CYCLES"
pr = bpy.context.preferences.addons["cycles"].preferences
pr.compute_device_type = "METAL"
pr.get_devices()
for x in pr.devices:
    x.use = x.type != "CPU"
c = sc.cycles
c.device = "GPU"
c.samples = 1
c.use_denoising = True
c.max_bounces = 6
c.transparent_max_bounces = 32
c.sample_clamp_indirect = 8
sc.render.resolution_x = W
sc.render.resolution_y = round(W / 2.4)
sc.view_settings.view_transform = "Standard"
vl = sc.view_layers[0]
vl.use_pass_z = True
sc.render.image_settings.media_type = (
    "MULTI_LAYER_IMAGE" if hasattr(sc.render.image_settings, "media_type") else None
)
sc.render.image_settings.file_format = "OPEN_EXR_MULTILAYER"
sc.render.image_settings.color_depth = "16"
sc.render.filepath = out + ".exr"
bpy.ops.render.render(write_still=True)
chest = f(st["agent"]) + V((0, 0, 1))
cam.location = chest
cam.data.type = "PANO"
cam.data.panorama_type = "EQUIRECTANGULAR"
cam.data.sensor_fit = "AUTO"
# panorama centre looks along source +x
cam.rotation_euler = d(0, 0).to_track_quat("-Z", "Y").to_euler()
cam.data.clip_start = 0.01
sc.render.resolution_x = 256
sc.render.resolution_y = 128
c.samples = 256
sc.render.filepath = out + "-pano.exr"
bpy.ops.render.render(write_still=True)
