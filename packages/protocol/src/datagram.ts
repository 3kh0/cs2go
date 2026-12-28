import { MAX_BATCH, neutralInput, validInput, type Input } from "./index";

/** QUIC guarantees 1200-byte packets; this leaves room for its own headers. */
export const MAX_DATAGRAM = 1100;
const HEADER = 10;
const MAX_FRAGMENTS = 8;
/** Inputs repeated in each datagram, so two lost in a row cost nothing. */
export const DATAGRAM_INPUTS = 6;

export type SnapshotFragment = {
  tick: number;
  /** Last input the server has received, which may still be queued. */
  received: number;
  index: number;
  count: number;
  data: Uint8Array;
};

/** Undefined when the payload is too large for datagrams and needs the WebSocket. */
export function splitSnapshot(tick: number, received: number, payload: Uint8Array) {
  const size = MAX_DATAGRAM - HEADER;
  const count = Math.max(1, Math.ceil(payload.length / size));
  if (count > MAX_FRAGMENTS) return;
  return Array.from({ length: count }, (_, index) => {
    const data = payload.subarray(index * size, (index + 1) * size);
    const bytes = new Uint8Array(HEADER + data.length);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, tick);
    view.setUint32(4, received);
    bytes[8] = index;
    bytes[9] = count;
    bytes.set(data, HEADER);
    return bytes;
  });
}

export function readFragment(bytes: Uint8Array): SnapshotFragment | null {
  if (bytes.length < HEADER) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const index = bytes[8],
    count = bytes[9];
  if (!count || count > MAX_FRAGMENTS || index >= count) return null;
  return {
    tick: view.getUint32(0),
    received: view.getUint32(4),
    index,
    count,
    data: bytes.subarray(HEADER),
  };
}

/** Joins fragments of the newest snapshot and drops anything older. */
export class FragmentAssembler {
  private tick = -1;
  private parts: (Uint8Array | undefined)[] = [];
  private missing = 0;
  add({ tick, index, count, data }: SnapshotFragment): Uint8Array | null {
    if (tick < this.tick) return null;
    if (tick > this.tick) {
      this.tick = tick;
      this.parts = Array.from({ length: count });
      this.missing = count;
    }
    if (count !== this.parts.length || this.parts[index]) return null;
    this.parts[index] = data;
    if (--this.missing) return null;
    if (count === 1) return data;
    const joined = new Uint8Array(this.parts.reduce((total, part) => total + part!.length, 0));
    let offset = 0;
    for (const part of this.parts) {
      joined.set(part!, offset);
      offset += part!.length;
    }
    return joined;
  }
}

/** Each input lists only what differs from the one before it. */
export function encodeInputDatagram(ack: number, inputs: Input[]): string {
  let previous = neutralInput();
  const changes = inputs.map((input) => {
    const next = { ...neutralInput(), ...input };
    const change = Object.fromEntries(
      Object.entries(next).filter(
        ([key, value]) => key !== "seq" && value !== previous[key as keyof Input],
      ),
    );
    previous = next;
    return change;
  });
  return JSON.stringify([ack, inputs[0]?.seq ?? 0, changes]);
}

export function decodeInputDatagram(raw: string): { ack: number; inputs: Input[] } | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(value)) return null;
  const [ack, seq, changes] = value as unknown[];
  if (
    !Number.isSafeInteger(ack) ||
    !Number.isSafeInteger(seq) ||
    !Array.isArray(changes) ||
    changes.length > MAX_BATCH
  )
    return null;
  let previous: unknown = neutralInput();
  const inputs: Input[] = [];
  for (const [index, change] of changes.entries()) {
    if (!change || typeof change !== "object" || Array.isArray(change)) return null;
    const next = { ...(previous as Input), ...(change as object), seq: (seq as number) + index };
    if (!validInput(next)) return null;
    inputs.push(next);
    previous = next;
  }
  return { ack: ack as number, inputs };
}
