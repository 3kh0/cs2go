# CS2GO match server

Authoritative Bun WebSocket server for online casual, competitive and deathmatch rooms. Each room runs the shared `@cs2go/simulation` rules at 128 Hz and sends snapshots at 64 Hz. A snapshot carries only the values that changed since the previous one, rounded to four decimals (skin wear stays exact) and compressed per socket; a client gets a full snapshot when it joins or misses one.

```sh
bun run dev     # watch mode on PORT (default 3001)
bun run test    # integration suites, including persistent rooms and bots
```

## Deployment

GitHub Actions builds and smoke-tests the root `Dockerfile`, then publishes `ghcr.io/3kh0/cs2go/server:latest` and `sha-<commit>`. Once publication succeeds, independent matrix jobs request deployment of the na1 and na2 Docker Image applications through `https://deploy.3kh0.net`. Each application pulls the image without cloning the repository. Both currently use the `latest` tag.

Configure these GitHub Actions repository secrets:

- `COOLIFY_NA1_SERVER_WEBHOOK`: `https://deploy.3kh0.net/api/v1/deploy?uuid=dhrxnxtczsl4eanitbxwxl4x&force=false`.
- `COOLIFY_TOKEN`: Deploy permission scoped to the frontend and na1 match server in their Coolify team. The frontend workflow shares this token.
- `COOLIFY_NA2_SERVER_WEBHOOK`: `https://deploy.3kh0.net/api/v1/deploy?uuid=lexbcfu3cuxx6j47dshpikiz&force=false`.
- `COOLIFY_NA2_TOKEN`: Deploy permission scoped to the na2 match server in its separate Coolify team.

A failure requesting one server deployment does not cancel the other. A successful webhook means the deployment was queued; confirm rollout in Coolify. Redeploying a match server interrupts its active rooms. For rollback, select a known-good `sha-<commit>` tag and redeploy, then restore `latest` for automatic releases.

## Runtime configuration

| Variable               | Default                                       | Purpose                                                                                    |
| ---------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `PORT`                 | `3001`                                        | HTTP/WebSocket port.                                                                       |
| `ALLOWED_ORIGINS`      | `http://localhost:5173,http://127.0.0.1:5173` | Exact browser origins allowed to connect. Custom servers must list the game's origin here. |
| `MAP_ID`, `MAPS`       | `dust2`, all ready maps                       | Default map and the maps this server loads.                                                |
| `PERSISTENT_MODES`     | `casual,deathmatch`                           | Modes that always have one public bot lobby. Set it to an empty value to disable them.     |
| `BOT_FILL_CASUAL`      | `10`                                          | Total players (people plus bots) a casual bot lobby is topped up to.                       |
| `BOT_FILL_COMPETITIVE` | `10`                                          | Same for a persistent competitive room, if enabled.                                        |
| `BOT_FILL_DEATHMATCH`  | `8`                                           | Same for the deathmatch bot lobby.                                                         |
| `DATAGRAM_HOST`        | unset                                         | Public address for the optional UDP path below. Unset keeps everything on the WebSocket.   |
| `DATAGRAM_PORT`        | `4433`                                        | UDP port to listen on and advertise.                                                       |

## Datagrams

With `DATAGRAM_HOST` set, `welcome` offers each client a WebTransport session. Snapshots and inputs then travel as QUIC datagrams, so a lost packet no longer holds up the ones behind it. Joining, chat, votes and everything else stay on the WebSocket, which also takes over whenever UDP is blocked, goes quiet for half a second or cannot carry a snapshot.

- A snapshot datagram lists changes since the last snapshot that client confirmed, with every event since then. It is deflated against `snapshot-dictionary.ts` in `packages/protocol` and split when it exceeds one packet.
- An input datagram repeats the last six inputs. The client resends over the WebSocket if the server is still missing some.
- The server makes its own certificate at startup and every nine days. Clients trust it by the hash in `welcome`, so no domain or certificate authority is involved. Renewal closes open sessions, and those players stay on the WebSocket until they next join.
- A session opens only with the single-use token from `welcome`.

`DATAGRAM_HOST` must be the server's own IP address or an unproxied hostname, because Cloudflare's proxy does not forward WebTransport. Setting it therefore reveals that address to every player. The UDP port has to be published from the container and open in the firewall. `/healthz` reports `datagrams: true` once the listener is up.

QUIC comes from `@fails-components/webtransport`. Its native library is not part of the npm package: run `bun run install:quic` once for local use, including `tests/datagrams.integration.ts`. The script checks the download's SHA-256, and the Dockerfile runs it too. Update its hashes together with the package version.

## Bot lobbies (persistent rooms)

- Created at startup on a random loaded map, listed publicly even when empty, and never deleted.
- Bots join only while at least one person is in the room. A person joining a full team takes a bot's seat; bots leave when the last person does, and the room resets on the same map.
- A client that joins with a stale map gets `map-change` and is redirected to the current one.

## Map vote

- Every online room, persistent or player-made, takes votes for the next map for 28 seconds after a match finishes. Clients send `vote`, one per player, and the server answers with `map-vote`: the counts, the time left and, once decided, the winner.
- The vote closes early when every person has voted. The most votes win, a tie is broken at random, and with no votes the room moves to a different random map.
- The winner shows for 2 seconds. The room then switches map, keeps its PIN, and sends `map-change`. Clients reload that map and rejoin on the same side; anyone reconnecting or still loading the old map gets `map-change` when they arrive. A player-made room is deleted if nobody returns within 2 minutes.

## Votes during a match

- `call-vote` starts a yes/no vote to change the map or kick a player, the two issues CS2's `context_menu_vote.vjs` offers outside matchmaking. Its competitive-only tactical timeout is not supported. The server sends `match-vote` with the counts to everyone who can answer, and `vote-status` with the reason when a call is refused.
- Everyone votes on a map. A kick is for the target's own team, except in deathmatch, where everyone votes. Bots neither vote nor can be kicked.
- The caller votes yes. A vote passes once more than half of the voters said yes. After 15 seconds it passes only if more than half answered and yes leads. A player can call one vote every 2 minutes, and one runs at a time. These numbers were chosen for this project, not read from CS2.
- A passed vote shows for 2 seconds. A map change then works like the map vote above. A kicked player is disconnected but not banned: the server has no player accounts, so they can rejoin with the PIN.

## Online deathmatch

- Free-for-all: CT/T only selects the character model. Ten-minute match; the most points wins (kill points use the native price table in `@cs2go/simulation/deathmatch`).
- Respawn after 2 s at a NAV-derived spawn chosen away from, and out of sight of, living players. The pool is built from `<map>-nav.json` at startup.
- 10 s spawn protection, ended by moving or attacking, which is also the buy window. Weapons are free and replace the slot's weapon, armor is granted, reserve ammo is unlimited, and nothing drops on death. Chosen guns persist across respawns.
- Not online yet: the offline bonus-weapon windows, healthshots and assist points.

## Load and tick budget

One `setInterval` advances every room in the process on a single JavaScript thread, so all rooms share the 7.8 ms budget of a 128 Hz tick. Rooms are isolated in state but not in CPU: a slow room delays every other room, and the process uses one core. `bun run bench` (`tests/load.bench.ts`) measures whether that budget holds. It drives the real server end to end with a live socket in each persistent lobby and reports the per-tick cost through the same `onTick` budget production could observe, then runs every room the server can hold straight through the per-room loop body as a stress bound.

Measured on a 12-core desktop (Bun 1.4.5, dust2): the deployed shape (three persistent lobbies at `BOT_FILL_*` defaults plus live input traffic) sustains 128 ticks/s using about a quarter of the tick budget, and even all 16 rooms full of 10 simulated players stay around 60–70%. Only 16 rooms full of 20 bots each exceed the single-thread budget — a state the public server cannot reach, because bots only top up the persistent lobbies (at most one per enabled mode) and `MAX_PLAYERS` plus the connection cap bound human rooms.

The status log already reports `ticks/s` and `peak catch-up` every 30 s, so drift is visible in production without extra tooling. If that number falls below 128 on the deployment hosts, the escalation path is one Bun `Worker` per room (sockets and routing stay on the main thread; rooms already own their players, bots, state and snapshot encoder), not more processes or machines.

## Bots

`src/bots.ts` produces ordinary inputs, so bots follow the same movement, weapon, economy and objective rules as people. They route with A\* over native NAV areas and portals, acquire visible enemies at 16 Hz, turn toward them and fire in bursts. Each bot takes an unused `botprofile.db` personality for the mode's `bot_difficulty` (see `packages/simulation/README.md`), which sets its name, reaction time, attack delay, aim focus and weapon preferences. They buy the first affordable preferred primary unless they hold less than `bot_eco_limit`, carry and plant the bomb on a chosen site, and defuse. This is simple original behaviour, not a reconstruction of Valve's bot AI: bots do not use utility, coordinate, or handle every ladder or jump route, and stuck bots pick a new route.
