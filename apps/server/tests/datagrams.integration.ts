// Real QUIC through a proxy that drops, delays and finally blocks UDP packets.
import assert from "node:assert/strict";
import { createSocket, type RemoteInfo, type Socket } from "node:dgram";
import { inflateRawSync } from "node:zlib";
import {
  encodeInputDatagram,
  encodeInputs,
  FragmentAssembler,
  neutralInput,
  PROTOCOL_VERSION,
  readFragment,
  SNAPSHOT_DICTIONARY,
  SnapshotDecoder,
  type DatagramDelta,
  type DatagramOffer,
  type Input,
  type ServerMessage,
} from "@cs2go/protocol";
import { testMap } from "@cs2go/simulation/test-map";
import { startServer } from "../src/server";

// @ts-expect-error its types resolve only under the "node" export condition
const quic = await import("@fails-components/webtransport");
await quic.quicheLoaded;
const WebTransport = quic.WebTransport as new (
  url: string,
  options: object,
) => {
  ready: Promise<void>;
  closed: Promise<unknown>;
  close(): void;
  datagrams: {
    readable: ReadableStream<Uint8Array>;
    createWritable(): WritableStream<Uint8Array>;
  };
};
const origin = "http://localhost:5173";
const QUIC_PORT = 4533,
  PROXY_PORT = 4534;
const logs: string[] = [];
const app = startServer({
  map: testMap(),
  port: 0,
  hostname: "127.0.0.1",
  origins: [origin],
  datagrams: { host: "127.0.0.1", port: QUIC_PORT, bind: "127.0.0.1" },
  log: (message) => logs.push(message),
});
await app.datagramsReady;
const health = (await (await fetch(`http://127.0.0.1:${app.server.port}/healthz`)).json()) as {
  datagrams: boolean;
};
assert.equal(health.datagrams, true, logs.join("\n"));

let loss = 0,
  dropReplies = false;
let seed = 11;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const upstreams = new Map<string, Socket>();
const proxy = createSocket("udp4");
const relay = (send: () => void) => {
  if (random() >= loss) setTimeout(send, 5 + random() * 10);
};
proxy.on("message", (data: Buffer, from: RemoteInfo) => {
  const key = `${from.address}:${from.port}`;
  let upstream = upstreams.get(key);
  if (!upstream) {
    upstream = createSocket("udp4");
    upstream.on("message", (reply: Buffer) =>
      relay(() => {
        if (!dropReplies) proxy.send(reply, from.port, from.address);
      }),
    );
    upstreams.set(key, upstream);
  }
  relay(() => upstream.send(data, QUIC_PORT, "127.0.0.1"));
});
await new Promise<void>((resolve) => proxy.bind(PROXY_PORT, "127.0.0.1", resolve));

async function until(predicate: () => boolean, label: string) {
  const deadline = performance.now() + 5000;
  while (!predicate()) {
    if (performance.now() > deadline) throw new Error(`${label} timed out\n${logs.join("\n")}`);
    await Bun.sleep(10);
  }
}
const socket = new WebSocket(`ws://127.0.0.1:${app.server.port}/ws`, {
  headers: { Origin: origin },
});
const decoder = new SnapshotDecoder();
const counts = { websocket: 0, datagram: 0 };
const ticks: number[] = [];
let offer: DatagramOffer | undefined;
let id = "",
  room = "",
  ack = 0,
  closed = "";
function take(message: ServerMessage | null, via: keyof typeof counts) {
  if (message?.type === "error") throw new Error(message.message);
  if (message?.type === "welcome") ({ datagrams: offer, id, room } = message);
  if (message?.type !== "snapshot") return;
  counts[via]++;
  ticks.push(message.tick);
  ack = message.players.find((player) => player.id === id)?.ack ?? ack;
}
socket.onmessage = (event) => take(decoder.decode(JSON.parse(String(event.data))), "websocket");
socket.onclose = (event) => (closed = event.reason || String(event.code));
await new Promise((resolve) => (socket.onopen = resolve));
socket.send(
  JSON.stringify({
    type: "join",
    version: PROTOCOL_VERSION,
    room: "",
    create: true,
    name: "Datagram",
    mode: "casual",
    team: "ct",
  }),
);
await until(() => !!offer && counts.websocket > 2, "welcome and first snapshots");
assert.match(offer!.url, /^https:\/\/127\.0\.0\.1:4533\/datagrams\?token=[0-9a-f]{32}$/);

const connect = (url: string) =>
  new WebTransport(url, {
    serverCertificateHashes: [
      { algorithm: "sha-256", value: Buffer.from(offer!.certificate, "hex") },
    ],
  });
const session = connect(offer!.url.replace(String(QUIC_PORT), String(PROXY_PORT)));
session.closed.catch(() => {});
await session.ready;
const writer = session.datagrams.createWritable().getWriter();
const assembler = new FragmentAssembler();
const dictionary = Buffer.from(SNAPSHOT_DICTIONARY);
let received = 0;
void (async () => {
  const reader = session.datagrams.readable.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    const fragment = readFragment(value)!;
    received = Math.max(received, fragment.received);
    const payload = assembler.add(fragment);
    if (!payload) continue;
    const text = inflateRawSync(payload, { dictionary }).toString();
    take(decoder.decodeDatagram(fragment.tick, JSON.parse(text) as DatagramDelta), "datagram");
  }
})().catch(() => {});

const inputs: Input[] = [];
let repairedAt = 0;
const pump = setInterval(() => {
  for (let i = 0; i < 2; i++) inputs.push(neutralInput(inputs.length + 1));
  received = Math.max(received, ack);
  if (inputs.length - received > 30 && performance.now() - repairedAt > 200) {
    repairedAt = performance.now();
    for (let i = received; i < inputs.length; i += 8)
      socket.send(encodeInputs(inputs.slice(i, i + 8)));
  }
  void writer
    .write(Buffer.from(encodeInputDatagram(decoder.newest, inputs.slice(-6))))
    .catch(() => {});
}, 16);

const measure = async (milliseconds: number) => {
  const before = { ...counts },
    start = ack;
  await Bun.sleep(milliseconds);
  return {
    websocket: counts.websocket - before.websocket,
    datagram: counts.datagram - before.datagram,
    inputs: ack - start,
  };
};
await until(() => counts.datagram > 5, "datagram snapshots");
await Bun.sleep(300);
const clean = await measure(1000);
assert.equal(clean.websocket, 0, "snapshots leave the WebSocket once datagrams are confirmed");
assert.ok(clean.datagram > 45, `clean link delivered ${clean.datagram}`);
assert.ok(clean.inputs > 90, `clean link applied ${clean.inputs} inputs`);

loss = 0.1;
const lossy = await measure(2000);
assert.ok(lossy.datagram > 75, `10% loss delivered ${lossy.datagram} of about 128`);
assert.ok(lossy.inputs > 180, `10% loss applied ${lossy.inputs} inputs`);

loss = 1;
await Bun.sleep(700);
const blocked = await measure(1000);
assert.equal(blocked.datagram, 0);
assert.ok(blocked.websocket > 45, `the WebSocket covers blocked UDP, got ${blocked.websocket}`);
assert.ok(blocked.inputs > 60, `inputs continue over the WebSocket, got ${blocked.inputs}`);

loss = 0;
await until(() => counts.datagram > clean.datagram + lossy.datagram + 60, "datagrams resume");
dropReplies = true;
await until(() => logs.some((line) => line.includes("stopped receiving datagrams")), "giving up");
assert.deepEqual(
  ticks,
  [...ticks].sort((a, b) => a - b),
  "snapshots never go backwards",
);
assert.equal(new Set(ticks).size, ticks.length, "no snapshot is applied twice");

await Bun.sleep(100);
for (const url of [offer!.url, offer!.url.replace(/token=.*/, "token=wrong")]) {
  const intruder = connect(url);
  intruder.closed.catch(() => {});
  await assert.rejects(
    Promise.race([
      intruder.ready,
      Bun.sleep(1500).then(() => Promise.reject(new Error("refused"))),
    ]),
    "a used or unknown token opens nothing",
  );
}
assert.equal(closed, "", "the match connection survived");
assert.ok(app.rooms.has(room));
clearInterval(pump);
socket.close(1000);
proxy.close();
for (const upstream of upstreams.values()) upstream.close();
await app.stop();
console.log(
  `Datagram integration passed: clean ${JSON.stringify(clean)}, 10% loss ${JSON.stringify(lossy)}, blocked ${JSON.stringify(blocked)}.`,
);
process.exit(0);
