import { expect, test } from "vitest";
import {
  decodeInputDatagram,
  encodeInputDatagram,
  FragmentAssembler,
  MAX_DATAGRAM,
  neutralInput,
  readFragment,
  SnapshotDecoder,
  SnapshotEncoder,
  splitSnapshot,
  type ServerMessage,
} from "./index";

type Snapshot = Extract<ServerMessage, { type: "snapshot" }>;
const snapshot = (tick: number, x: number) =>
  ({
    type: "snapshot",
    tick,
    players: [{ id: "a", x, health: 100 }],
    events: [{ kind: "plant", actor: `event-${tick}` }],
    round: { effects: [] },
  }) as unknown as Snapshot;

test("lost snapshots are skipped, later ones still decode, and every event arrives once", () => {
  const encoder = new SnapshotEncoder(),
    decoder = new SnapshotDecoder();
  const events: string[] = [];
  const take = (message: ServerMessage | null) => {
    if (message?.type !== "snapshot") return false;
    for (const event of message.events) events.push((event as { actor: string }).actor);
    return true;
  };
  take(decoder.decode(JSON.parse(encoder.encode(snapshot(2, 0)))));
  let ack = 2;
  let held: { tick: number; delta: ReturnType<SnapshotEncoder["since"]> } | undefined;
  for (let tick = 4; tick <= 60; tick += 2) {
    encoder.encode(snapshot(tick, tick / 3));
    const delta = JSON.parse(JSON.stringify(encoder.since(ack)));
    if (tick % 6 === 0) {
      held = { tick, delta };
      continue;
    }
    const decoded = decoder.decodeDatagram(tick, delta);
    expect(decoded!.players[0].x).toBeCloseTo(tick / 3, 4);
    expect(take(decoded)).toBe(true);
    // a snapshot that arrives after a newer one is ignored
    if (held) expect(decoder.decodeDatagram(held.tick, held.delta!)).toBeNull();
    if (tick % 8 === 0) ack = tick;
  }
  encoder.encode(snapshot(62, 5));
  take(decoder.decode(JSON.parse(encoder.fullSince(ack))));
  expect(events).toEqual(Array.from({ length: 31 }, (_, i) => `event-${i * 2 + 2}`));
  encoder.encode(snapshot(64, 5));
  expect(decoder.decodeDatagram(64, encoder.since(62)!)!.players[0].x).toBe(5);
});

test("a base the server no longer keeps cannot be used", () => {
  const encoder = new SnapshotEncoder();
  for (let tick = 2; tick <= 100; tick += 2) encoder.encode(snapshot(tick, tick));
  expect(encoder.since(2)).toBeUndefined();
  expect(encoder.since(98)).toBeDefined();
  expect(encoder.since(97)).toBeUndefined();
});

test("snapshots split into packets rejoin in any order, and oversized ones are refused", () => {
  const payload = Uint8Array.from({ length: 2500 }, (_, i) => i % 251);
  const parts = splitSnapshot(10, 77, payload)!;
  expect(parts).toHaveLength(3);
  expect(Math.max(...parts.map((part) => part.length))).toBeLessThanOrEqual(MAX_DATAGRAM);
  const assembler = new FragmentAssembler();
  const [first, second, third] = parts.map((part) => readFragment(part)!);
  expect(third).toMatchObject({ tick: 10, received: 77, index: 2, count: 3 });
  expect(assembler.add(third)).toBeNull();
  expect(assembler.add(first)).toBeNull();
  expect(assembler.add(first)).toBeNull();
  expect(assembler.add(second)).toEqual(payload);
  const newer = readFragment(splitSnapshot(12, 78, payload.subarray(0, 5))![0])!;
  expect(assembler.add(newer)).toEqual(payload.subarray(0, 5));
  expect(assembler.add(first)).toBeNull();
  expect(splitSnapshot(14, 0, new Uint8Array(20_000))).toBeUndefined();
  expect(readFragment(new Uint8Array(4))).toBeNull();
});

test("input datagrams keep every input and reject invalid ones", () => {
  const inputs = [
    { ...neutralInput(5), forward: 1, yaw: 0.5, buy: 9 },
    { ...neutralInput(6), forward: 1, yaw: 0.5 },
    { ...neutralInput(7), forward: 1, yaw: 0.6, fire: true, viewTick: 12.5 },
  ];
  expect(decodeInputDatagram(encodeInputDatagram(40, inputs))).toEqual({ ack: 40, inputs });
  for (const bad of [
    "",
    "{}",
    "[1,1,[null]]",
    '[1,1,[{"forward":4}]]',
    '["a",1,[]]',
    `[1,1,${JSON.stringify(Array(9).fill({}))}]`,
  ])
    expect(decodeInputDatagram(bad)).toBeNull();
});
