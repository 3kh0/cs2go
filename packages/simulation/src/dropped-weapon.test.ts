import * as T from "three";
import { expect, test } from "vitest";
import { advanceDroppedWeapon, dropRelease } from "./dropped-weapon";
import { MapCollision } from "./map-collision";

test("a gun thrown while hugging a wall falls to the floor", () => {
  const floor = new T.Mesh(new T.BoxGeometry(20, 1, 20));
  floor.position.y = -0.5;
  const wall = new T.Mesh(new T.BoxGeometry(20, 6, 1));
  wall.position.set(0, 3, -1.1);
  for (const mesh of [floor, wall]) mesh.updateMatrixWorld(true);
  const collision = new MapCollision([floor, wall]);
  const forward = new T.Vector3(0, 0, -1);
  for (let z = -0.29; z < 0.1; z += 0.01) {
    const position = dropRelease(
      { x: 0, y: 0, z },
      1.6,
      0,
      forward,
      (from, to) => collision.visible(from, to),
      collision,
    );
    const velocity = forward.clone().multiplyScalar(5).setY(1.4);
    const state = { age: 0, sleeping: false, tossed: true };
    while (!state.sleeping && state.age < 5)
      advanceDroppedWeapon(position, velocity, { x: 0, z: 0 }, state, 1 / 128, collision);
    expect(state.sleeping).toBe(true);
    expect(position.y).toBeCloseTo(0.06);
  }
});
