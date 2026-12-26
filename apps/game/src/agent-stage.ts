import * as T from "three";
import type { Game } from "./game";
import type { Soldier } from "./soldier";
import { updateActorLighting } from "./actor-lighting";
import {
  sampleSourceProbe,
  sampleSourceProbeSun,
  sampleSourceProbeLocalShadows,
} from "./source-lighting";
import type { SceneDepthConsumer, SmokeRenderer } from "./smoke-renderer";

const noSmoke: SmokeRenderer[] = [];
const probe = new T.Vector3();

/** Light a posed agent from the map's probes, sampled `height` metres above its feet. */
export function lightStageAgent(game: Game, soldier: Soldier, height: number, dt: number) {
  probe.copy(soldier.group.position);
  probe.y += height;
  updateActorLighting(
    soldier.group,
    probe,
    game.dust?.sourceLighting ? sampleSourceProbe : undefined,
    dt,
    undefined,
    sampleSourceProbeSun,
    sampleSourceProbeLocalShadows,
  );
}

/** Draw posed agents in the loaded map with the native world passes and their own camera. */
export function createStageRenderer(game: Game, camera: T.PerspectiveCamera) {
  const { renderer } = game;
  const depth: SceneDepthConsumer = {
    setDepth(texture, viewport, inverseProjection) {
      game.world.nativeWater?.setDepth(texture, viewport, inverseProjection);
      game.world.nativeEffects?.setDepth(texture, viewport, inverseProjection);
    },
  };
  return () => {
    renderer.toneMapping = T.CustomToneMapping;
    renderer.clear();
    const ball = game.dust?.ball.mesh;
    const ballVisible = ball?.visible;
    try {
      if (ball) ball.visible = false;
      game.renderMapFrame(() => {
        const world = game.world;
        const water = world.nativeWater;
        const now = performance.now() / 1000;
        world.nativeEnvironment?.update(now);
        world.nativeEffects?.update(now);
        world.nativeCoverage?.update(now);
        const waterVisible = water?.needsDepth(camera) ?? false;
        if (waterVisible) water!.prepareFrame(camera, now, world.sun);
        const effectsVisible = world.nativeEffects?.needsDepth(camera) ?? false;
        depth.color = waterVisible ? water!.color : undefined;
        game.utility.smokeComposite.render(
          renderer,
          game.scene,
          camera,
          noSmoke,
          game.settings.effectsDetail === "low",
          waterVisible || effectsVisible ? depth : undefined,
          world.nativeCoverage?.renderDepth,
        );
      }, camera);
    } finally {
      if (ball) ball.visible = ballVisible!;
    }
  };
}

/** Compile every program the stage needs before it is shown. */
export async function compileStage(
  game: Game,
  root: T.Object3D,
  camera: T.PerspectiveCamera,
  includeHiddenBots: boolean,
  signal: AbortSignal,
) {
  const { renderer } = game;
  const roots = game.worldPreparationRoots(includeHiddenBots);
  // Keep one compile, without reparenting objects or introducing a timer per
  // small batch of already-warm materials. The real scene owns lights.
  const selection = new T.Group();
  selection.traverseVisible = (visit) => visit(selection);
  selection.traverse = (visit) => {
    visit(selection);
    for (const object of roots) object.traverse(visit);
  };
  const previousToneMapping = renderer.toneMapping;
  let coveragePreparation: Promise<unknown> | undefined;
  try {
    renderer.toneMapping = T.CustomToneMapping;
    root.visible = true;
    game.prepareMapFrame(() => {
      renderer.compile(selection, camera, game.scene);
      coveragePreparation = game.world.nativeCoverage?.prepare(camera);
    }, camera);
  } finally {
    root.visible = false;
    renderer.toneMapping = previousToneMapping;
  }
  await coveragePreparation;
  // Completion is abortable and includes every newly compiled variant, rather
  // than leaving compileAsync polling disposed preview materials after cancel.
  await game.finishPrograms(signal);
}
