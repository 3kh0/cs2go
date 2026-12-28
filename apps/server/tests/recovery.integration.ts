// Lobbies under disruption: input backlogs, lost welcomes, halftime ballots,
// refused joins and players returning after a map change.
import assert from "node:assert/strict";
import { startServer } from "../src/server";
import { SPARE_INPUTS, takeInput } from "../src/input-queue";
import { testMap } from "@cs2go/simulation/test-map";
import { createPlayer } from "@cs2go/simulation/match";
import {
  neutralInput,
  PROTOCOL_VERSION,
  SnapshotDecoder,
  TICK_RATE,
  type Input,
  type MatchMode,
  type MatchVote,
  type ServerMessage,
} from "@cs2go/protocol";

function backlog(waiting: number) {
  const player = createPlayer("player", "Player", "ct");
  const connection = { queue: [] as Input[], last: neutralInput(), floor: 0, surplus: 0 };
  let seq = 0,
    tick = 0;
  const push = (input: Partial<Input> = {}) =>
    connection.queue.push({ ...neutralInput(), ...input, seq: ++seq });
  for (let i = 0; i < waiting; i++) push();
  const applied: Input[] = [];
  const step = (input: Partial<Input> = {}) => {
    push(input);
    applied.push(takeInput(connection, player, ++tick)!);
    assert.equal(player.ack, applied.at(-1)!.seq);
  };
  return { player, connection, applied, step };
}
{
  const { connection, step } = backlog(77);
  for (let i = 0; i < TICK_RATE * 3; i++) step();
  assert.equal(connection.queue.length, SPARE_INPUTS, "a lasting backlog is worked off");
}
{
  const { connection, applied, step } = backlog(77);
  const sent: Partial<Input>[] = [];
  const actions: Partial<Input>[] = [
    { jump: true },
    { reload: true },
    { buy: 3 },
    { select: 2 },
    { fire: true },
    {},
    { fire: true },
    { utility: "he" },
    { throwKind: "he" },
    { use: true },
    { interact: true },
    {},
  ];
  for (let i = 0; i < TICK_RATE * 4; i++) {
    const action = i % 20 < actions.length ? actions[i % 20] : {};
    sent.push(action);
    step(action);
  }
  for (let i = 0; i < 100; i++) step();
  const edges = (inputs: Partial<Input>[]) =>
    inputs
      .map((input) =>
        (
          [
            "jump",
            "reload",
            "buy",
            "select",
            "fire",
            "utility",
            "throwKind",
            "use",
            "interact",
          ] as const
        )
          .filter((key) => input[key] !== undefined && input[key] !== neutralInput()[key])
          .join(),
      )
      .filter((keys, i, all) => keys && keys !== all[i - 1]);
  assert.deepEqual(edges(applied), edges(sent), "no action or fire press is skipped");
  assert.equal(connection.queue.length, SPARE_INPUTS);
}
for (const busy of [{ cooldown: 1 }, { reloadTime: 1 }, { grounded: false }]) {
  const { player, connection, step } = backlog(77);
  Object.assign(player, busy);
  for (let i = 0; i < TICK_RATE * 3; i++) step();
  assert.equal(connection.queue.length, 77, "timed actions keep every tick");
}

const allowed = "http://localhost:5173";
const spare = (id: "dust2" | "mirage") => ({
  ...testMap(),
  id,
  triggers: { zones: [], sites: [] },
});
const app = startServer({
  map: spare("dust2"),
  maps: { mirage: spare("mirage") },
  port: 0,
  hostname: "127.0.0.1",
  origins: [allowed],
  voteResultDelay: 0.1,
  persistentModes: ["competitive"],
  botFill: { competitive: 10 },
  random: () => 0,
});
const sockets: WebSocket[] = [];
async function until(predicate: () => boolean, label: string) {
  const deadline = performance.now() + 5000;
  while (!predicate()) {
    if (performance.now() > deadline) throw new Error(`${label} timed out`);
    await Bun.sleep(10);
  }
}
async function join(
  room: string,
  team: "ct" | "t",
  { mode = "casual" as MatchMode, map = "dust2", resume = undefined as string | undefined } = {},
) {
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
  const send = (message: object) => socket.send(JSON.stringify(message));
  send({
    type: "join",
    version: PROTOCOL_VERSION,
    room,
    create: !room,
    resume,
    name: team,
    mode,
    map,
    team,
  });
  await until(
    () => messages.some(({ type }) => ["welcome", "error", "map-change"].includes(type)),
    "answer",
  );
  const welcome = messages.find((message) => message.type === "welcome");
  return {
    socket,
    send,
    messages,
    id: welcome?.id ?? "",
    pin: welcome?.room ?? "",
    resume: welcome?.resume,
    error: () => messages.find((message) => message.type === "error")?.message,
    change: () => messages.find((message) => message.type === "map-change"),
    vote: () =>
      messages.findLast((m): m is { type: "match-vote" } & MatchVote => m.type === "match-vote"),
  };
}
try {
  {
    const [code, room] = [...app.rooms][0];
    for (let i = 0; i < 5; i++) await join(code, "ct", { mode: "competitive" });
    assert.equal(room.bots.size, 5);
    const refused = await join(code, "ct", { mode: "competitive" });
    assert.equal(refused.error(), "Team is full");
    assert.equal(room.bots.size, 5, "a refused join leaves the other side's bots alone");
  }
  {
    const a = await join("", "ct", { mode: "competitive" });
    const b = await join(a.pin, "ct", { mode: "competitive" });
    const c = await join(a.pin, "ct", { mode: "competitive" });
    const x = await join(a.pin, "t", { mode: "competitive" });
    const y = await join(a.pin, "t", { mode: "competitive" });
    const room = app.rooms.get(a.pin)!;
    await until(() => room.state.phase === "freeze", "round start");
    Object.assign(room.state, { phase: "halftime", round: 12, pause: 0.2 });
    a.send({ type: "call-vote", issue: { kind: "kick", player: b.id } });
    await until(() => !!c.vote(), "kick vote");
    await until(() => room.state.round === 13, "halftime");
    assert.equal(room.players.get(a.id)!.team, "t");
    x.send({ type: "cast-vote", yes: true });
    y.send({ type: "cast-vote", yes: true });
    await Bun.sleep(100);
    assert.equal(x.vote(), undefined, "the enemy side never gets the ballot");
    assert.equal(room.ballot?.result, undefined);
    c.send({ type: "cast-vote", yes: true });
    await until(() => !room.players.has(b.id), "the original side still decides");
  }
  {
    const a = await join("", "ct");
    a.socket.close(4000, "Snapshot timeout");
    await until(() => a.socket.readyState === WebSocket.CLOSED, "interruption");
    const lost = await join(a.pin, "ct", { resume: a.resume });
    lost.socket.close(4000, "Snapshot timeout");
    await until(() => lost.socket.readyState === WebSocket.CLOSED, "second interruption");
    const back = await join(a.pin, "ct", { resume: a.resume });
    assert.equal(back.id, a.id, "the old token works while the new one is unconfirmed");
    const takeover = await join(a.pin, "ct", { resume: a.resume });
    assert.equal(takeover.id, a.id);
    takeover.send({ type: "inputs", inputs: [neutralInput(1)] });
    const room = app.rooms.get(a.pin)!;
    await until(() => room.players.get(a.id)!.ack === 1, "input after recovery");
    const stale = await join(a.pin, "ct", { resume: a.resume });
    assert.equal(stale.error(), "Session expired; rejoin from Play");
    assert.equal(room.players.size, 1);
  }
  {
    const a = await join("", "ct");
    const b = await join(a.pin, "t");
    a.send({ type: "call-vote", issue: { kind: "map", map: "mirage" } });
    await until(() => !!b.vote(), "map vote");
    b.send({ type: "cast-vote", yes: true });
    await until(() => b.messages.some(({ type }) => type === "map-change"), "map change");
    const first = await join(a.pin, "ct", { map: "mirage" });
    const room = app.rooms.get(a.pin)!;
    first.socket.close();
    await until(() => !room.players.size, "first player leaving");
    const second = await join(a.pin, "t", { map: "mirage" });
    assert.equal(second.error(), undefined);
    assert.equal(second.pin, a.pin, "the PIN survives while others still load");
    room.sinceRotation = 1000;
    second.socket.close();
    await until(() => !app.rooms.has(a.pin), "cleanup once the return window is over");
  }
  {
    const a = await join("", "ct");
    const b = await join(a.pin, "t");
    const room = app.rooms.get(a.pin)!;
    a.send({ type: "chat", channel: "all", text: "\u0085" });
    b.send({ type: "chat", channel: "all", text: "rate\t3-1" });
    await until(() => a.messages.some(({ type }) => type === "chat"), "chat with a tab");
    assert.equal(a.messages.find((message) => message.type === "chat")!.text, "rate 3-1");
    assert.equal(a.error() ?? b.error(), undefined, "control characters do not disconnect");

    const wrong = await join(a.pin, "ct", { map: "mirage" });
    assert(wrong.error()?.includes("different map"), "the lobby never left its map");

    a.socket.close(4000, "Snapshot timeout");
    await until(() => a.socket.readyState === WebSocket.CLOSED, "interruption");
    room.ballot = {
      issue: { kind: "map", map: "mirage" },
      caller: "t",
      target: "Mirage",
      choices: new Map(),
      remaining: 0,
      result: "passed",
    };
    await until(() => !!b.change(), "map change");
    const expected = { type: "map-change", map: "mirage", room: a.pin };
    const resumed = await join(a.pin, "ct", { resume: a.resume });
    assert.deepEqual(resumed.change(), expected, "a reconnecting player follows the lobby");
    const loading = await join(a.pin, "ct");
    assert.deepEqual(loading.change(), expected, "so does one still loading the old map");
    const sameMap = await join(a.pin, "ct", { map: "mirage", resume: a.resume });
    assert.deepEqual(sameMap.change(), expected, "an old session reloads after a rotation");
    assert.equal((await join(a.pin, "ct", { map: "mirage" })).error(), undefined);
  }
  console.log("Backlog, resume, halftime ballot, refused join and map return recovery passed");
} finally {
  for (const socket of sockets) socket.close();
  await app.stop();
}
