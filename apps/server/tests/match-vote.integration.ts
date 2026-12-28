// Votes called during a match: who may call and answer them, how they resolve,
// and what passing a kick or a map change does to the lobby.
import assert from "node:assert/strict";
import { startServer } from "../src/server";
import { testMap } from "@cs2go/simulation/test-map";
import {
  PROTOCOL_VERSION,
  SnapshotDecoder,
  type MapId,
  type MatchVote,
  type VoteIssue,
  type ServerMessage,
} from "@cs2go/protocol";

const allowed = "http://localhost:5173";
const spare = (id: MapId) => ({ ...testMap(), id, triggers: { zones: [], sites: [] } });
const app = startServer({
  map: spare("dust2"),
  maps: { mirage: spare("mirage"), nuke: spare("nuke") },
  port: 0,
  hostname: "127.0.0.1",
  origins: [allowed],
  voteResultDelay: 0.2,
  voteDuration: 0.6,
  voteCooldown: 0.8,
});
const sockets: WebSocket[] = [];
async function until(predicate: () => boolean, label: string) {
  const deadline = performance.now() + 5000;
  while (!predicate()) {
    if (performance.now() > deadline) throw new Error(`${label} timed out`);
    await Bun.sleep(10);
  }
}
async function join(room: string, map: MapId, team: "ct" | "t") {
  const socket = new WebSocket(`ws://127.0.0.1:${app.server.port}/ws`, {
    headers: { Origin: allowed },
  });
  sockets.push(socket);
  const messages: ServerMessage[] = [];
  const decoder = new SnapshotDecoder();
  socket.onmessage = (event) => {
    const message = decoder.decode(JSON.parse(String(event.data)));
    if (message) messages.push(message);
  };
  await until(() => socket.readyState === WebSocket.OPEN, "socket");
  socket.send(
    JSON.stringify({
      type: "join",
      version: PROTOCOL_VERSION,
      room,
      create: !room,
      name: team,
      mode: "casual",
      map,
      team,
    }),
  );
  await until(() => messages.some((message) => message.type === "welcome"), "welcome");
  const welcome = messages.find((message) => message.type === "welcome")!;
  return {
    socket,
    id: welcome.id,
    pin: welcome.room,
    vote: () =>
      messages.findLast((m): m is { type: "match-vote" } & MatchVote => m.type === "match-vote"),
    status: () => messages.findLast((message) => message.type === "vote-status")?.message,
    error: () => messages.find((message) => message.type === "error")?.message,
    change: () => messages.find((message) => message.type === "map-change"),
    call: (issue: VoteIssue) => socket.send(JSON.stringify({ type: "call-vote", issue })),
    cast: (yes: boolean) => socket.send(JSON.stringify({ type: "cast-vote", yes })),
  };
}
try {
  const a = await join("", "dust2", "ct");
  const b = await join(a.pin, "dust2", "ct");
  const c = await join(a.pin, "dust2", "ct");
  const d = await join(a.pin, "dust2", "t");
  const room = app.rooms.get(a.pin)!;

  a.call({ kind: "kick", player: d.id });
  await until(() => a.status() === "That player cannot be kicked.", "other team refusal");
  a.call({ kind: "map", map: "dust2" });
  await until(() => a.status() === "This map is already being played.", "current map refusal");
  a.call({ kind: "map", map: "cache" });
  await until(() => a.status() === "That map does not exist.", "unloaded map refusal");

  a.call({ kind: "map", map: "nuke" });
  await until(() => d.vote()?.target === "Nuke", "map vote opening");
  assert.equal(a.vote()!.choice, true, "the caller votes yes");
  assert.equal(d.vote()!.choice, undefined);
  b.call({ kind: "map", map: "mirage" });
  await until(() => b.status() === "A vote is already in progress!", "second vote refusal");
  await until(() => a.vote()!.result === "failed", "expiry");
  assert.equal(a.vote()!.reason, "Not enough players voted.");
  assert.equal(a.change(), undefined);
  a.call({ kind: "map", map: "nuke" });
  await until(() => !!a.status()?.startsWith("You called a vote recently"), "cooldown");

  b.call({ kind: "kick", player: c.id });
  await until(() => a.vote()!.issue.kind === "kick", "kick vote opening");
  assert.equal(d.vote()!.issue.kind, "map", "the other team is not asked");
  d.cast(true);
  c.cast(false);
  c.cast(true);
  await until(() => b.vote()!.no === 1, "no vote");
  assert.equal(b.vote()!.yes, 1, "one vote each, own team only");
  a.cast(true);
  await until(() => b.vote()!.result === "passed", "kick passing");
  await until(() => c.error() === "You were kicked by a vote.", "kick");
  await until(() => !room.players.has(c.id), "kicked player leaving");
  assert.equal(room.players.size, 3);

  await Bun.sleep(850);
  a.call({ kind: "map", map: "nuke" });
  await until(() => !!d.vote() && d.vote()!.issue.kind === "map" && !d.vote()!.result, "revote");
  d.cast(true);
  b.cast(true);
  await until(() => !!a.change() && !!b.change() && !!d.change(), "map change");
  assert.equal(room.map.id, "nuke");
  assert.equal(room.ballot, undefined);
  assert.equal((await join(a.pin, "nuke", "ct")).pin, a.pin, "the lobby keeps its PIN");
  console.log("Match vote refusals, quorum, cooldown, kick and map change passed");
} finally {
  for (const socket of sockets) socket.close(1000);
  await app.stop();
}
