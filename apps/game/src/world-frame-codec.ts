import * as T from "three";

/** Off-thread world frames cross threads as one opaque 8-bit RGBA ImageBitmap,
 * twice the frame width. The left half carries exposed linear HDR color through
 * an invertible Reinhard/gamma curve; the right half carries linear view depth
 * as 24-bit fixed point over the worker camera's far plane. Alpha stays opaque
 * so no premultiplication step can alter the encoded channels. */
export const worldFrameEncodeGlsl = /* glsl */ `
vec3 worldFrameEncodeColor(vec3 linear, float scale) {
  vec3 exposed = max(linear, vec3(0.0)) * scale;
  return pow(exposed / (1.0 + exposed), vec3(1.0 / 2.2));
}
vec3 worldFrameEncodeDepth(float depth) {
  float v = floor(clamp(depth, 0.0, 1.0) * 16777215.0 + 0.5);
  float r = floor(v / 65536.0);
  v -= r * 65536.0;
  float g = floor(v / 256.0);
  return vec3(r, g, v - g * 256.0) / 255.0;
}`;

export const worldFrameDecodeGlsl = /* glsl */ `
vec3 worldFrameDecodeColor(vec3 encoded, float scale) {
  vec3 y = min(pow(encoded, vec3(2.2)), vec3(0.9999));
  return y / (1.0 - y) / scale;
}
float worldFrameDecodeDepth(vec3 encoded) {
  vec3 b = floor(encoded * 255.0 + 0.5);
  return (b.r * 65536.0 + b.g * 256.0 + b.b) / 16777215.0;
}`;

/** Camera pose and lens, in the order the worker applies them. */
export type WorldFrameCamera = [
  px: number,
  py: number,
  pz: number,
  qx: number,
  qy: number,
  qz: number,
  qw: number,
  fov: number,
  aspect: number,
  near: number,
  far: number,
  zoom: number,
];

export function writeWorldFrameCamera(camera: T.PerspectiveCamera): WorldFrameCamera {
  const p = camera.position,
    q = camera.quaternion;
  return [
    p.x,
    p.y,
    p.z,
    q.x,
    q.y,
    q.z,
    q.w,
    camera.fov,
    camera.aspect,
    camera.near,
    camera.far,
    camera.zoom,
  ];
}

export function applyWorldFrameCamera(camera: T.PerspectiveCamera, pose: WorldFrameCamera) {
  camera.position.set(pose[0], pose[1], pose[2]);
  camera.quaternion.set(pose[3], pose[4], pose[5], pose[6]);
  camera.fov = pose[7];
  camera.aspect = pose[8];
  camera.near = pose[9];
  camera.far = pose[10];
  camera.zoom = pose[11];
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}

/** HDR scale so an 8-bit encoding spends its precision near display white. */
export function worldFrameScale(toneExposure: number, exposure: number, exposureBias: number) {
  return Math.max(1e-6, toneExposure * exposure * 2 ** exposureBias * 2.8);
}
