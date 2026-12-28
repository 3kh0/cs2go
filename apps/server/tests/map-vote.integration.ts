// Votes for the next map: one per player, live counts, early close, random ties,
// and a player-made lobby that keeps its PIN while everyone loads the winner.
import assert from "node:assert/strict";
import { startServer } from "../src/server";
import { testMap } from "@cs2go/simulation/test-map";
import {
  PROTOCOL_VERSION,
  SnapshotDecoder,
  type MapId,
  type MapVote,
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
  rotationDelay: 60,
  voteResultDelay: 0.2,
  random: () => 0.99,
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
    pin: welcome.room,
    vote: () =>
      messages.findLast((m): m is { type: "map-vote" } & MapVote => m.type === "map-vote"),
    change: () => messages.find((message) => message.type === "map-change"),
    cast: (choice: string) => socket.send(JSON.stringify({ type: "vote", map: choice })),
  };
}
try {
  const a = await join("", "dust2", "ct");
  const b = await join(a.pin, "dust2", "t");
  const c = await join(a.pin, "dust2", "ct");
  const room = app.rooms.get(a.pin)!;
  a.cast("nuke");
  await Bun.sleep(50);
  assert.equal(a.vote(), undefined, "votes before the match ends are ignored");

  room.state.phase = "finished";
  await until(() => !!a.vote() && !!b.vote() && !!c.vote(), "vote opening");
  assert.deepEqual(a.vote()!.maps, ["dust2", "mirage", "nuke"]);
  assert.deepEqual(a.vote()!.votes, {});
  assert(a.vote()!.remaining > 55 && a.vote()!.remaining <= 60);

  a.cast("nuke");
  a.cast("mirage");
  await until(() => b.vote()!.votes.nuke === 1, "shared count");
  b.cast("cache");
  c.cast("mirage");
  await until(() => a.vote()!.votes.mirage === 1, "second count");
  assert.deepEqual(a.vote()!.votes, { nuke: 1, mirage: 1 }, "one vote each, loaded maps only");
  assert.equal(a.vote()!.choice, "nuke");
  assert.equal(b.vote()!.choice, undefined);
  assert.equal(a.vote()!.winner, undefined, "the vote waits for everyone");

  const late = await join(a.pin, "dust2", "t");
  await until(() => !!late.vote(), "late vote state");
  assert.deepEqual(late.vote()!.votes, { nuke: 1, mirage: 1 }, "a late player sees the counts");
  late.socket.close(1000);
  c.socket.close(1000);
  await until(() => a.vote()!.votes.mirage === undefined, "a leaver's vote is dropped");

  b.cast("nuke");
  await until(() => a.vote()!.winner === "nuke", "early close");
  assert.deepEqual(a.vote()!.votes, { nuke: 2 });
  assert(a.vote()!.remaining <= 0.2 + 1e-6);
  await until(() => !!a.change() && !!b.change(), "map change");
  assert.deepEqual(a.change(), { type: "map-change", map: "nuke", room: a.pin });
  assert.equal(app.rooms.get(a.pin), room, "the private lobby waits for its players");
  assert.equal(room.map.id, "nuke");

  const back = await join(a.pin, "nuke", "ct");
  const other = await join(a.pin, "nuke", "t");
  assert.equal(room.players.size, 2);
  assert.equal(back.vote(), undefined, "a new match starts without a vote");
  room.state.phase = "finished";
  await until(() => !!other.vote(), "second vote");
  back.cast("dust2");
  other.cast("mirage");
  await until(() => !!back.vote()!.winner, "tie");
  assert.equal(back.vote()!.winner, "mirage", "seeded random breaks the tie");
  await until(() => !!back.change(), "tie map change");
  assert.equal(room.map.id, "mirage");

  room.sinceRotation = 1000;
  await until(() => !app.rooms.has(a.pin), "abandoned lobby removal");
  console.log("Map vote counts, early close, ties and lobby return passed");
} finally {
  for (const socket of sockets) socket.close(1000);
  await app.stop();
}
