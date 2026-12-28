import { afterEach, expect, test, vi } from "vitest";
import * as T from "three";
import { neutralInput, type PlayerState } from "@cs2go/protocol";
import { createMatch, createPlayer } from "@cs2go/simulation/match";
import { testMap } from "@cs2go/simulation/test-map";
import { FootstepStride } from "@cs2go/simulation/footsteps";
import { equippedKnives } from "./equipped-knives";
import { stubDom } from "./fixtures/stub-dom";
import { Game } from "./game";
import { MultiplayerMatch } from "./multiplayer-match";
import { INTERPOLATION_DELAY_MS, type MatchConnection } from "./multiplayer-connection";

const acquire = vi.hoisted(() => vi.fn());
vi.mock("./agent-roster", async (original) => ({
  ...(await original<typeof import("./agent-roster")>()),
  acquireAgentAppearance: acquire,
}));
vi.mock("./soldier", async (original) => ({
  ...(await original<typeof import("./soldier")>()),
  setSoldierWeapon() {},
  disposeSoldier() {},
  resetSoldier() {},
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function present(beforePlayers: PlayerState[], afterPlayers: PlayerState[], fraction = 0.5) {
  const group = new T.Group();
  group.position.set(-100, -100, -100);
  const bot = { health: 100, group, velocity: new T.Vector2(), rig: {}, anim: 0 };
  const history: MatchConnection["history"] = [beforePlayers, afterPlayers].map((players, i) => ({
    tick: i * 4,
    at: i * 100,
    players,
    playersById: new Map(players.map((player) => [player.id, player])),
  }));
  for (const entry of history)
    vi.spyOn(entry.players, "find").mockImplementation(() => {
      throw new Error("Per-peer snapshot scan");
    });
  const game = {
    utility: { update() {} },
    updateBombSelection() {},
    locked: false,
    yaw: 0,
    viewPitch: 0,
    position: new T.Vector3(),
    velocity: new T.Vector3(),
    ladderState: {},
    selected: 0,
    suppressors: [{}],
    aimPunch: { pitch: 0, yaw: 0, pitchVelocity: 0, yawVelocity: 0 },
    weaponAccuracy: [{ penalty: 0 }],
    weaponRecoil: [{ index: 0 }],
    playerAccuracyPose() {},
    world: {},
    updateAimCamera() {},
    notices: { tick() {} },
  };
  const match = Object.assign(Object.create(MultiplayerMatch.prototype), {
    game,
    request: neutralInput(),
    footstepStride: new FootstepStride(),
    peers: new Map([["peer", bot]]),
    connection: {
      history,
      local: createPlayer("local", "Local", "ct"),
      step: () => false,
      interpolationTarget: (now: number) => now - INTERPOLATION_DELAY_MS,
    },
  }) as MultiplayerMatch;
  vi.spyOn(performance, "now").mockReturnValue(INTERPOLATION_DELAY_MS + fraction * 100);
  match.simulate(1 / 128);
  return { bot, connection: match.connection };
}

test("remote peers retain exact delayed interpolation despite reordered snapshot players", () => {
  const a = { ...createPlayer("peer", "Peer", "t"), x: 2, y: 4, z: 6, spawn: 1 };
  const b = { ...a, x: 10, y: 16, z: -2 };
  const other = createPlayer("other", "Other", "t");
  const { bot, connection } = present([a, other], [other, b], 0.25);
  expect(bot.group.position.toArray()).toEqual([4, 7, 4]);
  expect(connection.renderTick).toBe(1);
  expect(a).toMatchObject({ x: 2, y: 4, z: 6 });
  expect(b).toMatchObject({ x: 10, y: 16, z: -2 });
});

test("a new spawn snaps to the new position instead of crossing the old life", () => {
  const a = { ...createPlayer("peer", "Peer", "t"), x: 2, y: 4, z: 6, spawn: 1 };
  const b = { ...a, x: 10, y: 16, z: -2, spawn: 2 };
  expect(present([a], [b]).bot.group.position.toArray()).toEqual([10, 16, -2]);
});

test.each([true, false])(
  "missing peer on either side does not reuse another entry (%s)",
  (left) => {
    const peer = createPlayer("peer", "Peer", "t");
    const other = createPlayer("other", "Other", "t");
    const { bot, connection } = present(left ? [peer] : [other], left ? [other] : [peer]);
    expect(bot.group.position.toArray()).toEqual([-100, -100, -100]);
    expect(connection.renderTick).toBeUndefined();
  },
);

function agentMatch(instance: object = Object.create(MultiplayerMatch.prototype)) {
  const local = createPlayer("local", "Local", "ct");
  const peer = { ...createPlayer("peer", "Peer", "t"), agent: "custom", spawn: 1 };
  const worn: string[] = [];
  const stub = (): unknown =>
    new Proxy(() => {}, {
      get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : key === "then" ? undefined : stub()),
      set: () => true,
      apply: () => stub(),
    });
  vi.stubGlobal("document", stub());
  const each = () => Array.from({ length: 57 }, () => ({}));
  const known: Record<PropertyKey, unknown> = {
    bots: [],
    dust: undefined,
    bomb: null,
    round: 1,
    magazines: [],
    weaponAccuracy: each(),
    weaponRecoil: each(),
    suppressors: each(),
    aimPunch: {},
    ladderState: {},
    gun: { userData: {} },
    makeBot: (_: number, team: string, appearance?: { agentId: string }) => {
      if (appearance) worn.push(appearance.agentId);
      return {
        team,
        group: new T.Group(),
        rig: { weapon: {}, weaponInstance: {} },
        ladderState: {},
        aimPunch: {},
        health: 100,
      };
    },
  };
  const game = new Proxy(known, { get: (target, key) => (key in target ? target[key] : stub()) });
  const match = Object.assign(instance, {
    game,
    connection: { local },
    drops: new Map(),
    grenadeDrops: new Map(),
    peers: new Map(),
    peerAgents: new Map(),
    peerSpawns: new Map(),
    reloadSounds: new Map(),
    footstepStride: new FootstepStride(),
  }) as unknown as { receive(message: unknown): void };
  const round = { ...createMatch("casual", testMap()).state, phase: "live" };
  const snapshot = async () => {
    match.receive({ type: "snapshot", tick: 1, players: [local, peer], events: [], round });
    await new Promise((resolve) => setTimeout(resolve));
  };
  return { local, peer, worn, snapshot, round, known, match };
}

test("a peer first seen dead wears their agent once they spawn", async () => {
  acquire.mockImplementation(async (id: string) => ({ agentId: id, release() {} }));
  const { peer, worn, snapshot } = agentMatch();
  peer.health = 0;
  await snapshot();
  expect(worn).toEqual([]);
  Object.assign(peer, { health: 100, spawn: 2 });
  await snapshot();
  await snapshot();
  expect(worn).toEqual(["custom"]);
});

test("a peer who dies while their agent loads gets it on the next spawn", async () => {
  const release = vi.fn();
  let finish!: () => void;
  acquire.mockImplementationOnce(
    (id: string) =>
      new Promise((resolve) => {
        finish = () => resolve({ agentId: id, release });
      }),
  );
  acquire.mockImplementation(async (id: string) => ({ agentId: id, release() {} }));
  const { peer, worn, snapshot } = agentMatch();
  await snapshot();
  peer.health = 0;
  await snapshot();
  finish();
  await snapshot();
  expect(release).toHaveBeenCalledOnce();
  expect(worn).toEqual([]);
  Object.assign(peer, { health: 100, spawn: 2 });
  await snapshot();
  expect(worn).toEqual(["custom"]);
});

class Socket {
  static OPEN = 1;
  static CLOSING = 2;
  readyState = 1;
  onclose?: (event: { code: number; reason: string }) => void;
  send() {}
  close(code: number, reason: string) {
    this.onclose?.({ code, reason });
  }
}
const joining = (menu = () => {}) =>
  ({
    dust: { navigation: { data: {} } },
    groundInventory: { drops: [] },
    menu,
  }) as unknown as Game;

test("a snapshot changes the held knife but never the saved choice", async () => {
  acquire.mockResolvedValue(undefined);
  const setItem = vi.fn();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem });
  const { local, known, match, snapshot } = agentMatch();
  Object.defineProperty(known, "knife", Object.getOwnPropertyDescriptor(Game.prototype, "knife")!);
  Object.assign(known, { team: "ct", network: match });
  const { ct } = equippedKnives;
  expect(known.knife).toBe(ct);
  local.knife = 6;
  expect(ct).not.toBe(6);
  await snapshot();
  expect(known.knife).toBe(6);
  expect(equippedKnives.ct).toBe(ct);
  expect(setItem).not.toHaveBeenCalled();
  known.network = undefined;
  expect(known.knife).toBe(ct);
});

test("joining while a round runs does not play the player's death, dying later does", async () => {
  acquire.mockResolvedValue(undefined);
  stubDom();
  vi.stubGlobal("WebSocket", Socket);
  const joined = new MultiplayerMatch(joining(), "ws://host/ws", "123456", false, "casual");
  const { connection } = joined;
  const { local, known, snapshot } = agentMatch(joined);
  const play = vi.fn();
  Object.assign(known, {
    damage: 0,
    soundscape: { play, playMusic() {}, playBombPlant() {} },
  });
  local.health = 0;
  await snapshot();
  expect(play).not.toHaveBeenCalledWith("death");
  expect(known.damage).toBe(0);
  local.health = 100;
  await snapshot();
  local.health = 0;
  await snapshot();
  expect(play).toHaveBeenCalledWith("death");
  joined.connection = connection;
  joined.disconnect();
});

test("round results land in their own round after joining late or missing some", async () => {
  acquire.mockResolvedValue(undefined);
  const { known, round, snapshot } = agentMatch();
  const history: unknown[] = (known.roundHistory = []);
  const finish = async (number: number) => {
    Object.assign(round, {
      phase: "post",
      round: number,
      result: { winner: "ct", reason: "Time expired" },
    });
    await snapshot();
  };
  await finish(4);
  await finish(7);
  const won = { winner: "ct", reason: "Time expired" };
  expect(Array.from(history)).toEqual([
    ...Array(3).fill(undefined),
    won,
    undefined,
    undefined,
    won,
  ]);
});

test("a kick opens the play page with its reason and a normal leave does not", () => {
  const { element } = stubDom();
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", Socket);
  const start = () => {
    const page = element("menu").dataset;
    const game = joining(() => (page.page = "home"));
    const match = new MultiplayerMatch(game, "ws://host/ws", "123456", false, "casual");
    game.network = match;
    return { game, match, page };
  };
  const left = start();
  left.match.disconnect();
  left.game.menu();
  expect(left.page.page).toBe("home");
  const kicked = start();
  kicked.match.connection.socket.close(1008, "You were kicked by a vote.");
  expect(kicked.page.page).toBe("play");
  expect(element("match-status").textContent).toBe("You were kicked by a vote.");
  expect(kicked.game.network).toBeUndefined();
  vi.useRealTimers();
});

test("each team's gun and equipped knife finishes are sent, without the rest", async () => {
  const { teamSkins } = await import("./skins");
  const chosen = { ...equippedKnives };
  Object.assign(equippedKnives, { ct: 6, t: 6 });
  teamSkins["ct:6"] = { id: "doppler", wear: 0.1, seed: 1 };
  teamSkins["t:6"] = { id: "fade", wear: 0.2, seed: 2 };
  teamSkins["t:0"] = teamSkins["t:5"] = { id: "ruby", wear: 0.2, seed: 2 };
  const match = Object.assign(Object.create(MultiplayerMatch.prototype), {
    game: { groundInventory: { loadouts: { ct: [], t: [] } } },
    profileConfiguration: () => ({ name: "Player", avatar: null }),
  });
  const configuration = match.configuration();
  expect(configuration.skins).toEqual({
    ct: { 0: teamSkins["t:0"], 6: teamSkins["ct:6"] },
    t: { 0: teamSkins["t:0"], 6: teamSkins["t:6"] },
  });
  Object.assign(equippedKnives, chosen);
  delete teamSkins["ct:6"];
  for (const slot of ["t:0", "t:5", "t:6"]) delete teamSkins[slot];
});
