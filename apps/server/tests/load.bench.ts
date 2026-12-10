// Load benchmark for the single-thread tick budget (issue: one core runs every
// room). Part A drives the real server end to end and reads the same `onTick`
// budget and status log production has. Part B runs the per-room loop body
// directly for a worst case the deployment shape cannot reach through sockets
// (bots only fill the persistent lobbies), so the budget claim is measured
// rather than assumed. Run: bun tests/load.bench.ts [seconds per part]
import {
  PROTOCOL_VERSION,
  SNAPSHOT_RATE,
  TICK_RATE,
  neutralInput,
  SnapshotEncoder,
  type Input,
  type ServerMessage,
} from "@cs2go/protocol";
import {
  createMatch,
  createPlayer,
  joinMatch,
  stepMatch,
  type Match,
} from "@cs2go/simulation/match";
import { rulesFor } from "@cs2go/simulation/economy";
import { BotNavigation, balanceBots, botInput, type BotRoster } from "../src/bots";
import { loadServerMap } from "../src/map";
import { startServer } from "../src/server";

const STEP = 1000 / TICK_RATE;
const seconds = Math.max(2, Number(process.argv[2] ?? 15));
const map = await loadServerMap(undefined, "dust2");
const navigation = new BotNavigation(map.nav!);
const random = Math.random;
const percent = (ms: number) => `${Math.round((ms / STEP) * 100)}%`;

function summary(samples: number[]) {
  const ordered = [...samples].sort((a, b) => a - b);
  const mean = samples.reduce((total, value) => total + value, 0) / (samples.length || 1);
  return `${mean.toFixed(3)} ms mean, ${ordered[Math.floor(ordered.length * 0.99)].toFixed(3)} p99, ${ordered.at(-1)!.toFixed(3)} max`;
}

// Part A: the deployed shape — persistent bot lobbies plus live sockets.
{
  const samples: number[] = [];
  let ticks = 0;
  const app = startServer({
    map,
    port: 0,
    hostname: "127.0.0.1",
    origins: ["http://localhost:5173"],
    persistentModes: ["casual", "competitive", "deathmatch"],
    botFill: { casual: 10, competitive: 10, deathmatch: 8 },
    onTick: (milliseconds) => {
      ticks++;
      samples.push(milliseconds);
    },
  });
  const origin = `http://127.0.0.1:${app.server.port}`;
  const sockets: WebSocket[] = [];
  const timers: ReturnType<typeof setInterval>[] = [];
  // Join the persistent bot lobbies the deployment tops up for each mode.
  const lobbies = (await (
    await fetch(origin + "/lobbies", {
      headers: { Origin: "http://localhost:5173" },
    })
  ).json()) as { lobbies: { room: string; mode: "casual" | "competitive" | "deathmatch" }[] };
  for (const lobby of lobbies.lobbies) {
    // One live client per room; bots only top up rooms with a person present.
    const socket = new WebSocket(origin.replace("http:", "ws:") + "/ws", {
      headers: { Origin: "http://localhost:5173" },
    });
    sockets.push(socket);
    const welcome = new Promise<void>((resolve, reject) => {
      socket.onmessage = (event) => {
        const message = JSON.parse(String(event.data)) as { type: string };
        if (message.type === "welcome") resolve();
        else if (message.type === "error") reject(new Error("lobby join rejected"));
      };
      socket.onclose = () => reject(new Error("lobby socket closed"));
    });
    await new Promise((resolve) => (socket.onopen = resolve));
    socket.onclose = () => {};
    socket.send(
      JSON.stringify({
        type: "join",
        version: PROTOCOL_VERSION,
        room: lobby.room,
        create: false,
        name: "load",
        mode: lobby.mode,
        team: "ct",
      }),
    );
    await welcome;
    // Exercise the input queue path at a client-like cadence.
    let seq = 0;
    timers.push(
      setInterval(() => {
        const input = { ...neutralInput(++seq), yaw: random(), pitch: 0 };
        socket.send(JSON.stringify({ type: "compact-inputs", inputs: [input] }));
      }, 16),
    );
  }
  let bots = 0,
    players = 0;
  for (const room of app.rooms.values()) {
    bots += room.bots.size;
    players += room.players.size;
  }
  await Bun.sleep(seconds * 1000);
  for (const timer of timers) clearInterval(timer);
  for (const socket of sockets) socket.close();
  await app.stop();
  console.log(
    `[A] live server, ${app.rooms.size} rooms, ${players} players (${bots} bots), ` +
      `${sockets.length} sockets over ${seconds} s`,
  );
  console.log(
    `    ${Math.round(ticks / seconds)} ticks/s, tick budget ${STEP.toFixed(2)} ms: ` +
      `${summary(samples)} per all-room step (${percent(samples.reduce((t, v) => t + v, 0) / (samples.length || 1))} of budget)`,
  );
}

// Part B: every room the server can hold, all full of bots.
function benchRoom(fill: number) {
  const match = createMatch("casual", map);
  const human = createPlayer("human", "human", "ct");
  joinMatch(match, human);
  const bots: BotRoster = new Map();
  balanceBots(match, bots, fill, rulesFor("casual").teamSize, random);
  return { match, bots, encoder: new SnapshotEncoder() };
}
function benchTick(
  room: { match: Match; bots: BotRoster; encoder: SnapshotEncoder },
  humanId: string,
) {
  // The per-room body of server.ts's timer, without socket fan-out.
  const inputs = new Map<string, Input>();
  inputs.set(humanId, neutralInput());
  for (const [id, brain] of room.bots) {
    const bot = room.match.players.get(id);
    if (bot) inputs.set(id, botInput(room.match, bot, brain, navigation, random));
  }
  const events = stepMatch(room.match, inputs);
  if (room.match.tick % (TICK_RATE / SNAPSHOT_RATE) === 0) {
    const message: ServerMessage = {
      type: "snapshot",
      tick: room.match.tick,
      players: [...room.match.players.values()],
      events,
      round: room.match.state,
    };
    room.encoder.encode(message); // Delta encodes a full keyframe internally.
  }
}
for (const fill of [10, 20]) {
  const rooms = Array.from({ length: 16 }, () => benchRoom(fill));
  for (const room of rooms) for (let tick = 0; tick < TICK_RATE; tick++) benchTick(room, "human"); // warm up JIT and caches
  const ticks = Math.round(seconds * TICK_RATE);
  const started = performance.now();
  for (let tick = 0; tick < ticks; tick++) for (const room of rooms) benchTick(room, "human");
  const perTick = (performance.now() - started) / ticks;
  console.log(
    `[B] 16 rooms full (${fill} players, ${fill - 1} bots each): ` +
      `${perTick.toFixed(3)} ms per all-room step (${percent(perTick)} of the ${STEP.toFixed(2)} ms budget)`,
  );
}
