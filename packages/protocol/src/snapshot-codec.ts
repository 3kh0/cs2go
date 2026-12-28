import type { MatchEvent, ServerMessage } from "./index";

type Snapshot = Extract<ServerMessage, { type: "snapshot" }>;
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Patch = [0, Json] | [1, Record<string, Patch>] | [2];
function utf8Length(text: string) {
  let bytes = text.length;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) continue;
    if (code < 0x800) {
      bytes += 1;
      continue;
    }
    bytes += 2;
    const next = text.charCodeAt(i + 1);
    if (code >= 0xd800 && code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) i++;
  }
  return bytes;
}
const KEYFRAME_REFRESH = 64;
const PRECISION = 1e4;
// skin wear picks the finish's look and is shown to players in full
const EXACT_KEY = "wear";

/** Events by the tick that carried them, so a receiver can skip ones it already has. */
export type RecentEvents = [tick: number, events: MatchEvent[]][];
/** A change list against any snapshot the receiver confirmed, not only the previous one. */
export type DatagramDelta = { base: number; patch: Patch; recent: RecentEvents };
/** Snapshots kept as possible delta bases, half a second. */
const HISTORY = 32;

type Delta = { type: "snapshot-delta"; base: number; tick: number; patch: Patch };

const round = (value: number) =>
  Number.isInteger(value) ? value : Math.round(value * PRECISION) / PRECISION;

function wireValue(value: Json, key?: string): Json {
  if (typeof value === "number") return key === EXACT_KEY ? value : round(value);
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => wireValue(item));
  const copy: Record<string, Json> = {};
  for (const key of Object.keys(value))
    if (value[key] !== undefined) copy[key] = wireValue(value[key], key);
  return copy;
}

function difference(previous: Json, current: Json, key?: string): { next: Json; patch?: Patch } {
  if (typeof current === "number") current = wireValue(current, key);
  if (previous === current) return { next: previous };
  if (
    previous === null ||
    current === null ||
    typeof previous !== "object" ||
    typeof current !== "object" ||
    Array.isArray(previous) !== Array.isArray(current) ||
    (Array.isArray(current) && current.length !== (previous as Json[]).length)
  ) {
    const next = wireValue(current, key);
    return { next, patch: [0, next] };
  }
  let changes: Record<string, Patch> | undefined;
  const before = previous as Record<string, Json>,
    after = current as Record<string, Json>;
  let next: Record<string, Json> | undefined;
  for (const key of Object.keys(after)) {
    if (after[key] === undefined) continue;
    const owned = Object.hasOwn(before, key);
    if (owned && before[key] === after[key]) continue;
    let update: { next: Json; patch?: Patch };
    if (owned) update = difference(before[key], after[key], key);
    else {
      const value = wireValue(after[key], key);
      update = { next: value, patch: [0, value] };
    }
    if (update.patch) {
      next ??= (Array.isArray(previous) ? [...previous] : { ...before }) as Record<string, Json>;
      next[key] = update.next;
      (changes ??= {})[key] = update.patch;
    }
  }
  for (const key of Object.keys(before)) {
    if (!Object.hasOwn(after, key) || after[key] === undefined) {
      next ??= { ...before };
      delete next[key];
      (changes ??= {})[key] = [2];
    }
  }
  return next && changes ? { next, patch: [1, changes] } : { next: previous };
}

function apply(previous: Json, patch: Patch): Json {
  if (patch[0] === 0) return patch[1];
  if (patch[0] === 2) throw new Error("Invalid root deletion");
  if (!previous || typeof previous !== "object") throw new Error("Invalid delta baseline");
  const result = (Array.isArray(previous) ? [...previous] : { ...previous }) as Record<
    string,
    Json
  >;
  for (const [key, change] of Object.entries(patch[1])) {
    if (["__proto__", "constructor", "prototype"].includes(key))
      throw new Error("Invalid delta key");
    if (change[0] === 2) delete result[key];
    else result[key] = apply(result[key], change);
  }
  return result;
}

/** Ordered reliable WebSocket only. Share one encoder per room; send a full
 * snapshot to peers without its preceding baseline before sending deltas. */
export class SnapshotEncoder {
  private baseline?: Json;
  private tick = -1;
  private keyframeLength = 0;
  private sinceKeyframe = 0;
  private keyframe?: string;
  private history: { tick: number; state: Json; events: MatchEvent[] }[] = [];
  /** Keyframe JSON for the last encoded tick, rounded like the deltas that follow it. */
  get full() {
    return (this.keyframe ??= JSON.stringify(this.baseline));
  }
  encode(snapshot: Snapshot): string {
    const encoded = this.advance(snapshot);
    const state = this.baseline as Record<string, Json>;
    this.history.push({
      tick: snapshot.tick,
      state: { ...state, events: null },
      events: state.events as unknown as MatchEvent[],
    });
    if (this.history.length > HISTORY) this.history.shift();
    return encoded;
  }
  private recent(base: number): RecentEvents {
    return this.history
      .filter((entry) => entry.tick > base && entry.events.length)
      .map((entry) => [entry.tick, entry.events]);
  }
  /** Changes since a confirmed tick, or undefined when that tick is no longer kept. */
  since(base: number): DatagramDelta | undefined {
    const from = this.history.find((entry) => entry.tick === base);
    if (!from) return;
    const { patch } = difference(from.state, this.history.at(-1)!.state);
    return { base, patch: patch ?? [1, {}], recent: this.recent(base) };
  }
  /** A keyframe that also repeats events the receiver has not confirmed. */
  fullSince(base: number): string {
    return JSON.stringify({ ...(this.baseline as object), recent: this.recent(base) });
  }
  private advance(snapshot: Snapshot): string {
    const current = snapshot as unknown as Json;
    if (!this.baseline) {
      this.baseline = wireValue(current);
      this.tick = snapshot.tick;
      this.keyframeLength = this.full.length;
      return this.full;
    }
    const { next, patch } = difference(this.baseline, current);
    const message: Delta = {
      type: "snapshot-delta",
      base: this.tick,
      tick: snapshot.tick,
      patch: patch ?? [1, {}],
    };
    const delta = JSON.stringify(message);
    this.baseline = next;
    this.tick = snapshot.tick;
    this.keyframe = undefined;
    // a delta under a sixth of a recent keyframe's length is smaller in UTF-8 bytes
    // unless the snapshot shrank more than 2x, so skip building the keyframe
    if (++this.sinceKeyframe >= KEYFRAME_REFRESH || delta.length * 6 > this.keyframeLength) {
      this.keyframeLength = this.full.length;
      this.sinceKeyframe = 0;
      // Spawns and major round transitions can make a patch larger than a keyframe.
      if (utf8Length(delta) >= utf8Length(this.full)) return this.full;
    }
    return delta;
  }
}

export class SnapshotDecoder {
  private baseline?: Snapshot;
  private history = new Map<number, Snapshot>();
  /** Latest tick decoded from either transport. */
  newest = -1;
  reset() {
    this.baseline = undefined;
    this.history.clear();
    this.newest = -1;
  }
  decode(message: ServerMessage | Delta): ServerMessage | null {
    if (message.type === "snapshot") {
      const { recent, ...rest } = message;
      const snapshot = recent ? { ...rest, events: this.unseen(recent) } : message;
      this.baseline = snapshot;
      this.remember(snapshot);
      return snapshot;
    }
    if (message.type !== "snapshot-delta") return message;
    if (!this.baseline || message.base !== this.baseline.tick || message.tick <= message.base)
      return null;
    try {
      const snapshot = apply(
        this.baseline as unknown as Json,
        message.patch,
      ) as unknown as Snapshot;
      if (snapshot.tick !== message.tick || snapshot.type !== "snapshot") return null;
      this.baseline = snapshot;
      this.remember(snapshot);
      return snapshot;
    } catch {
      return null;
    }
  }
  /** Datagrams can be lost or late: null means skip this one. */
  decodeDatagram(tick: number, delta: DatagramDelta): Snapshot | null {
    const base = this.history.get(delta.base);
    if (!base || tick <= this.newest) return null;
    try {
      const snapshot = {
        ...(apply(base as unknown as Json, delta.patch) as unknown as Snapshot),
        events: this.unseen(delta.recent),
      };
      if (snapshot.tick !== tick) return null;
      this.remember(snapshot);
      return snapshot;
    } catch {
      return null;
    }
  }
  private unseen(recent: RecentEvents) {
    return recent.flatMap(([tick, events]) => (tick > this.newest ? events : []));
  }
  private remember(snapshot: Snapshot) {
    this.newest = Math.max(this.newest, snapshot.tick);
    this.history.set(snapshot.tick, snapshot);
    if (this.history.size > HISTORY) this.history.delete(this.history.keys().next().value!);
  }
}
