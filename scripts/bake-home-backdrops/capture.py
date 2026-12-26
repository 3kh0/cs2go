"""Photographs CS2's menu scenes in overlapping tiles: python3 capture.py "<grab command>" [map ...]

CS2 must run with -insecure -netconport 29017. The grab command gets a tile name as its last
argument and saves CS2's 1920x1080 screen as <name>.png; apps/game/README.md has the details.
"""

import json
import math
import re
import select
import shlex
import socket
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
STAGES = json.loads((ROOT / "apps/game/src/data/home-backdrops.json").read_text())["maps"]
OVERSCAN, ASPECT = 1.3, 2.4  # home-backdrop-stage.ts


def basis(pitch, yaw):
    """Source forward, right and up."""
    p, y = math.radians(pitch), math.radians(yaw)
    return (
        (math.cos(p) * math.cos(y), math.cos(p) * math.sin(y), -math.sin(p)),
        (math.sin(y), -math.cos(y), 0.0),
        (math.sin(p) * math.cos(y), math.sin(p) * math.sin(y), math.cos(p)),
    )


def tiles(name):
    """A tile's half height as a tangent, and each tile's pitch and yaw."""
    stage = STAGES[name]
    tangent = math.tan(math.radians(stage["fov"] / 2)) * OVERSCAN
    half = tangent * 0.31
    step = (math.atan(tangent * ASPECT) - 0.8 * math.atan(half * 16 / 9)) / 2
    return half, [
        (
            stage["pitch"] + math.degrees(math.atan(tangent * row)),
            stage["yaw"] + math.degrees(column * step),
        )
        for row in (-0.76, -0.26, 0.24, 0.74)
        for column in (2, 1, 0, -1, -2)
    ]


def item_lights(name):
    """Spotlights the menu only uses to show off items."""
    text = (ROOT / f"artifacts/cs2/vanity/entities/{name}.txt").read_text()
    return sorted(set(re.findall(r'"\[PR#\](light_item\w*)"', text)))


class Console:
    def __init__(self):
        self.socket = socket.create_connection(("127.0.0.1", 29017), 5)

    def hear(self, wait=0.05):
        text = b""
        while select.select([self.socket], [], [], wait)[0]:
            chunk = self.socket.recv(65536)
            if not chunk:
                raise SystemExit("CS2 closed the console")
            text += chunk
        return text.decode("utf8", "replace")

    def say(self, *commands):
        for command in commands:
            self.socket.sendall(command.encode() + b"\n")
            time.sleep(0.03)

    def look(self, position, pitch, yaw):
        self.say("spec_goto " + " ".join(f"{v:.5f}" for v in (*position, pitch, yaw)))
        for _ in range(60):
            self.hear()
            self.say("getpos")
            time.sleep(0.12)
            found = re.findall(r"setpos (\S+) (\S+) (\S+);setang (\S+) (\S+)", self.hear())
            if not found:
                continue
            *at, p, y = map(float, found[-1])
            turn = abs((y - yaw + 180) % 360 - 180)
            if max(abs(a - b) for a, b in zip(at, position)) < 0.1 and turn + abs(p - pitch) < 0.03:
                return
        raise SystemExit("the camera did not arrive")


def capture(console, grab, name):
    half, angles = tiles(name)
    position = STAGES[name]["camera"]

    def shot(tile):
        subprocess.run([*grab, tile], check=True)
        time.sleep(0.8)

    console.say("r_drawpanorama 1", "host_timescale 1", f"map de_{name}_vanity")
    time.sleep(10)
    console.say("sv_cheats 1", "jointeam 1")
    time.sleep(1)
    console.say(
        "spec_mode 6",
        "cl_obs_interp_enable 0",
        "cl_drawhud 0",
        "r_drawviewmodel 0",
        "r_show_build_info 0",
        # the scene also holds photo filters for the pet camera
        "ent_fire post_processing_volume Disable",
        "ent_fire post_vanity Enable",
        "ent_fire cs_pet_placement Kill",
        "cl_ent_remove_all csgo_previewplayer",
        *(f"cl_ent_remove {light}" for light in item_lights(name)),
        f"fov_cs_debug {math.degrees(2 * math.atan(half * 4 / 3)):.4f}",
    )
    console.look(position, *angles[0])
    time.sleep(1)
    # plants must not sway between tiles
    console.say("r_drawpanorama 0", "host_timescale 0.02")
    time.sleep(0.6)
    # the first grab may have to bring CS2 to the front
    shot(f"{name}-warm")
    time.sleep(2.5)
    for i, (pitch, yaw) in enumerate(angles):
        console.look(position, pitch, yaw)
        time.sleep(0.5)
        shot(f"{name}-{i}")
    console.say("host_timescale 1", "r_drawpanorama 1")


if __name__ == "__main__":
    session = Console()
    for requested in sys.argv[2:] or list(STAGES):
        capture(session, shlex.split(sys.argv[1]), requested)
        print(requested, flush=True)
    session.say("cl_obs_interp_enable 1", "r_show_build_info 1", "cl_drawhud 1", "disconnect")
