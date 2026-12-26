"""Photographs CS2's inspect scenes: uv run --with numpy --with openexr --with pillow capture.py "<grab command>" [map[:shot] ...]

Works like bake-home-backdrops/capture.py: CS2 runs with -insecure -netconport 29017, and the grab
command gets a name as its last argument and saves CS2's 1920x1080 screen as <name>.png.
"""

import math
import shlex
import subprocess
import sys
import time
from pathlib import Path

sys.path += [str(Path(__file__).resolve().parents[1] / "bake-home-backdrops"), str(Path(__file__).parent)]
from bake import ASPECT, MAPS, entities, stills  # noqa: E402
from capture_console import Console  # noqa: E402


def capture(console, grab, name, only=""):
    native = MAPS[name]
    lights = {x["targetname"] for x in entities(native) if x.get("targetname", "").startswith("light_item")}
    console.say("r_drawpanorama 1", "host_timescale 1", f"map {native}_vanity")
    time.sleep(9)
    console.say("sv_cheats 1", "jointeam 1")
    time.sleep(1)
    console.say(
        "spec_mode 6",
        "cl_obs_interp_enable 0",
        "cl_drawhud 0",
        "r_drawviewmodel 0",
        "r_show_build_info 0",
        "ent_fire post_processing_volume Disable",
        "ent_fire post_vanity Enable",
        "ent_fire cs_pet_placement Kill",
        "cl_ent_remove_all csgo_previewplayer",
        *(f"cl_ent_remove {light}" for light in sorted(lights)),
        "r_drawpanorama 0",
    )
    for shot, camera in stills(native).items():
        if only and shot != only:
            continue
        near, far = camera["focus"] or (1e5, 1e6)
        console.say(
            "r_dof_override 1",
            "r_dof_override_near_blurry -100",
            "r_dof_override_near_crisp 0",
            f"r_dof_override_far_crisp {near}",
            f"r_dof_override_far_blurry {far}",
        )
        console.look(camera["origin"], *camera["angles"][:2])
        # CS2's depth of field blurs by pixels, so its own lens gets its own shot
        for suffix, widen in (("", 1), ("-wide", ASPECT * 9 / 16)):
            half = math.tan(math.radians(camera["fov"] / 2)) * widen
            console.say(f"fov_cs_debug {math.degrees(2 * math.atan(half * 4 / 3)):.4f}")
            time.sleep(0.8)
            subprocess.run([*grab, f"{name}-{shot}{suffix}"], check=True)
    console.say("r_dof_override 0", "r_drawpanorama 1")


if __name__ == "__main__":
    session = Console()
    for requested in sys.argv[2:] or MAPS:
        name, _, shot = requested.partition(":")
        capture(session, shlex.split(sys.argv[1]), name, shot)
        print(requested, flush=True)
    session.say("fov_cs_debug 0", "cl_obs_interp_enable 1", "r_show_build_info 1", "cl_drawhud 1", "disconnect")
