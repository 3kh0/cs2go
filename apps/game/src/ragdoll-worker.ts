/// <reference lib="webworker" />
// Steps ragdoll solvers off the main thread. The host owns bones and applies
// returned solver state; this thread owns only solvers and a collision copy.
import { MapCollision } from "./map-collision";
import { Ragdoll, type RagdollWorld } from "./ragdoll";
import type { RagdollRequest, RagdollResult } from "./ragdoll-host";

const worlds = new Map<number, RagdollWorld>();
const ragdolls = new Map<number, { ragdoll: Ragdoll; world: number }>();

self.onmessage = ({ data }: MessageEvent<RagdollRequest[]>) => {
  const results: RagdollResult[] = [];
  const transfer: ArrayBuffer[] = [];
  for (const request of data) {
    switch (request.type) {
      case "world":
        worlds.set(request.id, {
          collision: request.collision ? MapCollision.restore(request.collision) : undefined,
          walls: request.walls,
        });
        break;
      case "sync":
        worlds.get(request.id)?.collision?.applySyncState(request.state);
        break;
      case "forgetWorld":
        worlds.delete(request.id);
        break;
      case "create": {
        const ragdoll = Ragdoll.detached(request.team);
        ragdoll.importState(request.state);
        ragdolls.set(request.id, { ragdoll, world: request.world });
        break;
      }
      case "remove":
        ragdolls.delete(request.id);
        break;
      case "step": {
        const entry = ragdolls.get(request.id);
        const world = entry && worlds.get(entry.world);
        if (!entry || !world) break;
        entry.ragdoll.step(request.dt, world);
        const state = entry.ragdoll.exportState();
        results.push({ id: request.id, state });
        transfer.push(state.buffer);
        if (entry.ragdoll.sleeping) ragdolls.delete(request.id);
        break;
      }
    }
  }
  if (results.length) self.postMessage(results, transfer);
};
