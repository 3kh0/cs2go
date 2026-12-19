import type { ServerMessage } from "./index";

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
const KEYFRAME_REFRESH = 32;

type Delta = { type: "snapshot-delta"; base: number; tick: number; patch: Patch };

function cloneJson(value: Json): Json {
  return value !== null && typeof value === "object" ? structuredClone(value) : value;
}

function difference(previous: Json, current: Json): { next: Json; patch?: Patch } {
  if (previous === current) return { next: previous };
  if (
    previous === null ||
    current === null ||
    typeof previous !== "object" ||
    typeof current !== "object" ||
    Array.isArray(previous) !== Array.isArray(current) ||
    (Array.isArray(current) && current.length !== (previous as Json[]).length)
  )
    return { next: cloneJson(current), patch: [0, current] };
  let changes: Record<string, Patch> | undefined;
  const before = previous as Record<string, Json>,
    after = current as Record<string, Json>;
  let next: Record<string, Json> | undefined;
  for (const key of Object.keys(after)) {
    if (after[key] === undefined) continue;
    const owned = Object.hasOwn(before, key);
    if (owned && before[key] === after[key]) continue;
    const update = owned
      ? difference(before[key], after[key])
      : { next: cloneJson(after[key]), patch: [0, after[key]] as Patch };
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
  /** The full keyframe JSON built by the last encode, when it built one. */
  full?: string;
  encode(snapshot: Snapshot): string {
    const current = snapshot as unknown as Json;
    if (!this.baseline) {
      const encoded = JSON.stringify(snapshot);
      this.baseline = JSON.parse(encoded) as Json;
      this.tick = snapshot.tick;
      this.full = encoded;
      this.keyframeLength = encoded.length;
      this.sinceKeyframe = 0;
      return encoded;
    }
    const { next, patch } = difference(this.baseline, current);
    const message: Delta = {
      type: "snapshot-delta",
      base: this.tick,
      tick: snapshot.tick,
      patch: patch ?? [1, {}],
    };
    const delta = JSON.stringify(message);
    this.full = undefined;
    let encoded = delta;
    // a delta under a sixth of a recent keyframe's length is smaller in UTF-8 bytes
    // unless the snapshot shrank more than 2x, so skip building the keyframe
    if (++this.sinceKeyframe >= KEYFRAME_REFRESH || delta.length * 6 > this.keyframeLength) {
      const full = JSON.stringify(snapshot);
      this.full = full;
      this.keyframeLength = full.length;
      this.sinceKeyframe = 0;
      // Spawns and major round transitions can make a patch larger than a keyframe.
      if (utf8Length(delta) >= utf8Length(full)) encoded = full;
    }
    this.baseline = next;
    this.tick = snapshot.tick;
    return encoded;
  }
}

export class SnapshotDecoder {
  private baseline?: Snapshot;
  reset() {
    this.baseline = undefined;
  }
  decode(message: ServerMessage | Delta): ServerMessage | null {
    if (message.type === "snapshot") {
      this.baseline = message;
      return message;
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
      return snapshot;
    } catch {
      return null;
    }
  }
}
