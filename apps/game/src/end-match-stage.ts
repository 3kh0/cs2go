import type { MapId } from "@cs2go/protocol";
import { SOURCE_UNIT } from "@cs2go/simulation/physics";
import * as T from "three";
import data from "./data/end-match-stage.json";

const { lineup, camera } = data;
const vector = (values: number[]) => new T.Vector3().fromArray(values);
const segments = camera.nodes.slice(1).map((node, index) => {
  const from = camera.nodes[index];
  const [start, end] = [vector(from.position), vector(node.position)];
  const curve = new T.CubicBezierCurve3(
    start,
    start.clone().add(vector(from.out!)),
    end.clone().add(vector(node.in!)),
    end,
  );
  // each node eases across its whole segment to the next node's speed
  return {
    curve,
    from,
    to: node,
    seconds: (2 * curve.getLength()) / (from.speed + node.speed),
  };
});
export const ORBIT_CENTER = segments[0].seconds;

/** Position and yaw in Source units and degrees, relative to the map's end_of_match entity. */
export function stageCamera(seconds: number) {
  let time = Math.max(0, seconds);
  for (const segment of segments) {
    const { curve, from, to } = segment;
    if (time >= segment.seconds && to !== camera.nodes.at(-1)) {
      time -= segment.seconds;
      continue;
    }
    time = Math.min(time, segment.seconds);
    const distance =
      from.speed * time + ((to.speed - from.speed) * time ** 2) / segment.seconds / 2;
    const along = Math.min(1, distance / curve.getLength());
    return { position: curve.getPointAt(along), yaw: T.MathUtils.lerp(from.yaw, to.yaw, along) };
  }
  throw new Error("Match end camera path is empty");
}
export function stageSpot(index: number, count: number) {
  const along = (index + 1) / (count + 1);
  return {
    position: vector(lineup.start.position).lerp(vector(lineup.end.position), along),
    yaw: T.MathUtils.lerp(lineup.start.yaw, lineup.end.yaw, along),
  };
}
/** Source places the stage with Z up; the game world is in metres with Y up. */
export function placeOnStage(map: MapId, spot: { position: T.Vector3; yaw: number }) {
  const { origin, yaw } = data.maps[map];
  const { x, y, z } = spot.position
    .clone()
    .applyAxisAngle(new T.Vector3(0, 0, 1), T.MathUtils.degToRad(yaw))
    .add(vector(origin));
  return {
    position: new T.Vector3(x, z, -y).multiplyScalar(SOURCE_UNIT),
    /** Turn about +Y from facing +X. */
    turn: T.MathUtils.degToRad(yaw + spot.yaw),
  };
}
/** Source field of view is horizontal on a 4:3 screen and widens with the aspect ratio. */
export const STAGE_FOV = T.MathUtils.radToDeg(
  2 * Math.atan(Math.tan(T.MathUtils.degToRad(camera.fov / 2)) * 0.75),
);
