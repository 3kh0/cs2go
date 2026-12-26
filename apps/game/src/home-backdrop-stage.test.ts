import { MAP_IDS } from "@cs2go/protocol";
import * as T from "three";
import { expect, test } from "vitest";
import { backdropStage } from "./home-backdrop-stage";

test.each(MAP_IDS)("%s's menu camera frames an agent who faces it", (map) => {
  const stage = backdropStage(map);
  const camera = new T.PerspectiveCamera(
    T.MathUtils.radToDeg(2 * Math.atan(stage.tangent)),
    16 / 9,
  );
  camera.position.copy(stage.position);
  camera.quaternion.copy(stage.rotation);
  camera.updateMatrixWorld(true);
  const chest = stage.agent
    .clone()
    .setY(stage.agent.y + 1)
    .project(camera);
  expect(Math.abs(chest.x)).toBeLessThan(0.3);
  expect(Math.abs(chest.y)).toBeLessThan(0.6);
  const facing = new T.Vector3(Math.sin(stage.turn), 0, Math.cos(stage.turn));
  expect(facing.dot(stage.direction)).toBeLessThan(-0.7);
});
