"""The CS2 console over -netconport, and a camera that waits until it has arrived."""

import re
import select
import socket
import time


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
