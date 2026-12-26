import * as T from "three";
import { registerActorLighting } from "./actor-lighting";
import {
  acquireAgentAnimation,
  agentClipForModel,
  ensureAgentAnimationBones,
} from "./agent-animations";
import { acquireAgentAppearance } from "./agent-roster";
import { compileStage, createStageRenderer, lightStageAgent } from "./agent-stage";
import { ORBIT_CENTER, placeOnStage, STAGE_FOV, stageCamera, stageSpot } from "./end-match-stage";
import type { Game } from "./game";
import { createSoldier, disposeSoldier, type AgentTeam, type Soldier } from "./soldier";

export type LineupPlayer = { team: AgentTeam; agentId: string; won: boolean };
const performers = {
  ct: ["ava", "goggles", "mae", "ricksaw", "rouchard", "wet_sox"],
  t: ["crasswater", "darryl", "doctor", "muhlik", "vypa"],
};

export async function prepareEndMatchLineup(
  game: Game,
  players: LineupPlayer[],
  signal: AbortSignal,
) {
  const root = new T.Group();
  root.name = "End of match agents";
  root.visible = false;
  const camera = new T.PerspectiveCamera(STAGE_FOV, 1, 0.05, 254);
  const draw = createStageRenderer(game, camera);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const agents: { soldier: Soldier; update: (dt: number) => void }[] = [];
  const cleanup: (() => void)[] = [];
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    if (game.teamPreview === render) game.teamPreview = undefined;
    cleanup.forEach((release) => release());
    root.removeFromParent();
    root.clear();
  };
  let time = reduced ? ORBIT_CENTER : 0;
  let width = 0,
    height = 0;
  const moveCamera = () => {
    if (width !== game.renderSize.x || height !== game.renderSize.y) {
      width = game.renderSize.x;
      height = game.renderSize.y;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }
    const view = placeOnStage(game.mapId, stageCamera(time));
    camera.position.copy(view.position);
    camera.rotation.y = view.turn - Math.PI / 2;
    camera.updateMatrixWorld();
  };
  function render(dt: number) {
    if (!reduced) time += dt;
    moveCamera();
    // online snapshots keep moving the players who are still connected
    for (const bot of game.bots) bot.group.visible = false;
    game.bombMesh.visible = false;
    for (const { soldier, update } of agents) {
      update(reduced ? 0 : dt);
      lightStageAgent(game, soldier, 1, dt);
    }
    game.renderer.setViewport(0, 0, width, height);
    game.renderer.setScissorTest(false);
    draw();
  }
  try {
    const used = { ct: 0, t: 0 };
    const results = await Promise.allSettled(
      players.map(async (player, index) => {
        const names = performers[player.team];
        const name = `${player.won ? "celebrate" : "defeat"}_${names[used[player.team]++ % names.length]}`;
        const animation = await acquireAgentAnimation(`taunt/${name}::${name}_start`);
        cleanup.push(animation.release);
        const appearance = await acquireAgentAppearance(player.agentId);
        if (closed || signal.aborted) {
          appearance?.release();
          return;
        }
        const soldier = createSoldier(-1, player.team, appearance, false);
        cleanup.push(() => disposeSoldier(soldier));
        soldier.weapon.visible = false;
        soldier.mixer.stopAllAction();
        ensureAgentAnimationBones(soldier.model, animation.pack.scene);
        const clips = [
          animation.clip,
          ...animation.pack.definitions
            .filter((clip) => clip.name !== animation.clip.name)
            .map((clip) => animation.pack.clips.get(clip.name)!),
        ].map((clip) => agentClipForModel(clip, soldier.model));
        let current: T.AnimationAction | undefined;
        let next = 0;
        const play = () => {
          const action = soldier.mixer.clipAction(clips[next]).reset();
          next = next + 1 < clips.length ? next + 1 : 1;
          action.setLoop(T.LoopOnce, 1);
          action.clampWhenFinished = true;
          action.play();
          if (current && current !== action) action.crossFadeFrom(current, 0.3, false);
          current = action;
        };
        play();
        soldier.mixer.addEventListener("finished", play);
        soldier.mixer.update(0);
        soldier.group.visible = true;
        registerActorLighting(soldier.group, true);
        root.add(soldier.group);
        agents[index] = { soldier, update: (dt) => void soldier.mixer.update(dt) };
      }),
    );
    signal.throwIfAborted();
    for (const result of results) if (result.status === "rejected") throw result.reason;
    game.scene.add(root);
    moveCamera();
    agents.forEach(({ soldier }, index) => {
      const spot = placeOnStage(game.mapId, stageSpot(index, agents.length));
      soldier.group.position.copy(spot.position);
      soldier.group.rotation.y = spot.turn + Math.PI / 2;
    });
    for (const { soldier } of agents) lightStageAgent(game, soldier, 1, 0);
    await compileStage(game, root, camera, false, signal);
    signal.throwIfAborted();
  } catch (error) {
    close();
    throw error;
  }
  return {
    close,
    show() {
      if (closed) return;
      root.visible = true;
      game.teamPreview = render;
    },
  };
}
