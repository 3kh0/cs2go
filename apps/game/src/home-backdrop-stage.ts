import * as T from "three";
import type { MapId } from "@cs2go/protocol";
import data from "./data/home-backdrops.json";

const INCH = 0.0254;
/** The baked image covers more than CS2's view, for ultrawide screens and tall agents. */
export const BACKDROP_OVERSCAN = 1.3;
export const BACKDROP_ASPECT = 2.4;

const point = ([x, y, z]: number[]) => new T.Vector3(x * INCH, z * INCH, -y * INCH);

/** Unit vector toward a Source light_environment. */
export function towardSun(pitch: number, yaw: number) {
  const p = T.MathUtils.degToRad(pitch),
    y = T.MathUtils.degToRad(yaw);
  return new T.Vector3(-Math.cos(p) * Math.cos(y), Math.sin(p), Math.cos(p) * Math.sin(y));
}

export function backdropStage(map: MapId) {
  const stage = data.maps[map];
  const position = point(stage.camera);
  const pitch = T.MathUtils.degToRad(stage.pitch),
    yaw = T.MathUtils.degToRad(stage.yaw);
  const direction = new T.Vector3(
    Math.cos(pitch) * Math.cos(yaw),
    -Math.sin(pitch),
    -Math.cos(pitch) * Math.sin(yaw),
  );
  const rotation = new T.Quaternion().setFromRotationMatrix(
    new T.Matrix4().lookAt(position, position.clone().add(direction), T.Object3D.DEFAULT_UP),
  );
  const sun = {
    direction: towardSun(stage.sun.pitch, stage.sun.yaw),
    color: new T.Color().setRGB(
      ...(stage.sun.color.map((value) => value / 255) as [number, number, number]),
      T.SRGBColorSpace,
    ),
    // Source's direct diffuse leaves out Lambert's 1/pi
    intensity: stage.sun.brightness * Math.PI,
  };
  return {
    sun,
    position,
    direction,
    rotation,
    tangent: Math.tan(T.MathUtils.degToRad(stage.fov / 2)),
    focus: stage.focus.map((inches) => inches * INCH) as [number, number],
    agent: point(stage.agent),
    // agents face local +Z
    turn: T.MathUtils.degToRad(90 + stage.turn),
  };
}
