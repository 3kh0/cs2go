import type { MapCollisionSnapshot, MapCollisionSync } from "./map-collision";
import type { Wall } from "./physics";
import type { Ragdoll, RagdollWorld } from "./ragdoll";

export type RagdollRequest =
  | { type: "world"; id: number; collision?: MapCollisionSnapshot; walls: Wall[] }
  | { type: "sync"; id: number; state: MapCollisionSync }
  | { type: "forgetWorld"; id: number }
  | { type: "create"; id: number; world: number; team: "t" | "ct"; state: Float64Array }
  | { type: "remove"; id: number }
  | { type: "step"; id: number; dt: number };
export type RagdollResult = { id: number; state: Float64Array };

/** Steps ragdolls in a worker, one batched message per frame. Bones are posed
 * from the latest returned state, so a body trails its solver by about a frame.
 * Without workers (tests, old browsers, a worker error) solvers run inline. */
export class RagdollHost {
  private worker?: Worker;
  private failed = typeof Worker === "undefined";
  private nextId = 1;
  private readonly ids = new WeakMap<Ragdoll, number>();
  private readonly active = new Map<number, Ragdoll>();
  private readonly worlds = new WeakMap<object, { id: number; revision: number }>();
  private currentWorld?: { key: object; id: number; world: RagdollWorld };
  private queue: RagdollRequest[] = [];
  private readonly steps = new Map<number, number>();
  private scheduled = false;

  step(ragdoll: Ragdoll, dt: number, world: RagdollWorld) {
    if (this.failed || !this.start()) return ragdoll.step(dt, world);
    if (ragdoll.sleeping || dt <= 0) return;
    const worldId = this.world(world);
    let id = this.ids.get(ragdoll);
    if (id === undefined) {
      id = this.nextId++;
      this.ids.set(ragdoll, id);
      this.active.set(id, ragdoll);
      this.queue.push({
        type: "create",
        id,
        world: worldId,
        team: ragdoll.team,
        state: ragdoll.exportState(),
      });
    }
    this.steps.set(id, (this.steps.get(id) ?? 0) + dt);
    this.schedule();
  }
  remove(ragdoll: Ragdoll) {
    const id = this.ids.get(ragdoll);
    if (id === undefined || !this.active.delete(id)) return;
    this.queue.push({ type: "remove", id });
    this.schedule();
  }
  private start() {
    if (this.worker) return true;
    try {
      this.worker = new Worker(new URL("./ragdoll-worker.ts", import.meta.url), {
        type: "module",
      });
    } catch {
      this.failed = true;
      return false;
    }
    this.worker.onmessage = ({ data }: MessageEvent<RagdollResult[]>) => {
      for (const { id, state } of data) {
        const ragdoll = this.active.get(id);
        if (!ragdoll) continue;
        ragdoll.importState(state);
        if (ragdoll.sleeping) this.active.delete(id);
      }
    };
    // Continue inline from each body's latest returned state.
    this.worker.onerror = (event) => {
      event.preventDefault();
      console.error("Ragdoll worker failed; stepping ragdolls inline", event.message);
      this.failed = true;
      this.worker?.terminate();
    };
    return true;
  }
  private world(world: RagdollWorld) {
    const key = world.collision ?? world.walls;
    let entry = this.worlds.get(key);
    if (!entry) {
      entry = { id: this.nextId++, revision: world.collision?.revision ?? 0 };
      this.worlds.set(key, entry);
      if (this.currentWorld) this.queue.push({ type: "forgetWorld", id: this.currentWorld.id });
      this.queue.push({
        type: "world",
        id: entry.id,
        collision: world.collision?.snapshot(),
        walls: world.walls,
      });
    }
    this.currentWorld = { key, id: entry.id, world };
    return entry.id;
  }
  private schedule() {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => this.flush());
  }
  private flush() {
    this.scheduled = false;
    const current = this.currentWorld;
    if (current?.world.collision) {
      const entry = this.worlds.get(current.key)!;
      if (entry.revision !== current.world.collision.revision) {
        entry.revision = current.world.collision.revision;
        this.queue.push({ type: "sync", id: entry.id, state: current.world.collision.syncState() });
      }
    }
    for (const [id, dt] of this.steps) this.queue.push({ type: "step", id, dt });
    this.steps.clear();
    if (!this.queue.length) return;
    this.worker?.postMessage(this.queue);
    this.queue = [];
  }
}

export const ragdollHost = new RagdollHost();
