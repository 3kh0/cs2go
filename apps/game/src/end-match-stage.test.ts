import { MAP_IDS } from "@cs2go/protocol";
import * as T from "three";
import { expect, test } from "vitest";
import { ORBIT_CENTER, placeOnStage, STAGE_FOV, stageCamera, stageSpot } from "./end-match-stage";

test("the camera drifts from one side of the lineup to the other and stops", () => {
  expect(stageCamera(0).position.toArray()).toEqual([-47.4, -280.7, 32]);
  const middle = stageCamera(ORBIT_CENTER);
  expect(middle.position.x).toBeCloseTo(32, 3);
  expect(middle.yaw).toBeCloseTo(90, 3);
  const end = stageCamera(1000);
  expect(end.position.x).toBeCloseTo(111.4, 3);
  expect(end.yaw).toBe(110);
  const speed = (time: number) =>
    stageCamera(time + 0.05).position.distanceTo(stageCamera(time - 0.05).position) / 0.1;
  expect(speed(0.1)).toBeCloseTo(15, 0);
  expect(speed(ORBIT_CENTER)).toBeCloseTo(7.5, 0);
});

test("every map stands full-height agents above the cards", () => {
  for (const map of MAP_IDS) {
    const view = placeOnStage(map, stageCamera(ORBIT_CENTER));
    const camera = new T.PerspectiveCamera(STAGE_FOV, 16 / 9, 0.05, 254);
    camera.position.copy(view.position);
    camera.rotation.y = view.turn - Math.PI / 2;
    camera.updateMatrixWorld();
    for (let index = 0; index < 5; index++) {
      const spot = placeOnStage(map, stageSpot(index, 5));
      const feet = spot.position.clone().project(camera);
      const head = spot.position.clone().setY(spot.position.y + 72 * 0.0254);
      const row = (point: T.Vector3) => (1 - point.y) * 540;
      expect(row(feet)).toBeGreaterThan(700);
      expect(row(feet)).toBeLessThan(760);
      expect(row(head.project(camera))).toBeGreaterThan(280);
      // cards sit on a fixed 1440-unit span
      expect(Math.abs(feet.x * 960 - (240 * (index + 1) - 720))).toBeLessThan(45);
    }
  }
});
