import type { MapId } from "@cs2go/protocol";
import * as T from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { assetFetch, assetUrl } from "./asset-url";
import { fetchGzipped } from "./gltf";
import { BACKDROP_ASPECT, BACKDROP_OVERSCAN, backdropStage } from "./home-backdrop-stage";

const directory = "/ui/home/backdrops/";
const DISTANCE = 200;
type Bake = {
  maps: Record<MapId, { irradiance: number[][]; exposure: number }>;
};
let bakes: Promise<Bake> | undefined;
const loadBakes = () =>
  (bakes ??= assetFetch(directory + "source.json")
    .then((response) => {
      if (!response.ok) throw new Error("Menu backdrops unavailable");
      return response.json() as Promise<Bake>;
    })
    .catch((error) => {
      bakes = undefined;
      throw error;
    }));

export type HomeBackdrop = Awaited<ReturnType<typeof loadHomeBackdrop>>;

/** A baked menu scene, moved so its agent spot matches the one already on stage. */
export async function loadHomeBackdrop(
  renderer: T.WebGLRenderer,
  map: MapId,
  agent: T.Vector3,
  turn: number,
) {
  const stage = backdropStage(map);
  const [bake, image, light] = await Promise.all([
    loadBakes().then((data) => data.maps[map]),
    new T.TextureLoader().loadAsync(assetUrl(`${directory}${map}.webp`)),
    fetchGzipped(`${directory}${map}.hdr.gz`),
  ]);
  const spin = turn - stage.turn;
  const rotation = new T.Quaternion().setFromAxisAngle(T.Object3D.DEFAULT_UP, spin);
  const position = stage.position.clone().sub(stage.agent).applyQuaternion(rotation).add(agent);
  const direction = stage.direction.clone().applyQuaternion(rotation);
  const orientation = rotation.clone().multiply(stage.rotation);

  image.colorSpace = T.SRGBColorSpace;
  image.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const height = 2 * DISTANCE * stage.tangent * BACKDROP_OVERSCAN;
  const plate = new T.Mesh(
    new T.PlaneGeometry(height * BACKDROP_ASPECT, height),
    new T.MeshBasicMaterial({
      map: image,
      toneMapped: false,
      depthTest: false,
      depthWrite: false,
      fog: false,
    }),
  );
  plate.name = `home-backdrop-${map}`;
  plate.renderOrder = -1;
  plate.position.copy(position).addScaledVector(direction, DISTANCE);
  plate.quaternion.copy(orientation);

  const parsed = new HDRLoader().parse(light);
  // Turning the panorama keeps reflections aligned with the turned stage
  const width = parsed.width!,
    rows = parsed.height!;
  const shift = Math.round((((-spin / (2 * Math.PI)) % 1) + 1) * width) % width;
  const source = parsed.data as Uint16Array;
  const pixels = new Uint16Array(source.length);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < width; x++) {
      const from = (y * width + ((x - shift + width) % width)) * 4;
      pixels.set(source.subarray(from, from + 4), (y * width + x) * 4);
    }
  const panorama = new T.DataTexture(pixels, width, rows, T.RGBAFormat, T.HalfFloatType);
  panorama.flipY = true;
  panorama.mapping = T.EquirectangularReflectionMapping;
  panorama.colorSpace = T.LinearSRGBColorSpace;
  panorama.minFilter = panorama.magFilter = T.LinearFilter;
  panorama.needsUpdate = true;
  const generator = new T.PMREMGenerator(renderer);
  const reflection = generator.fromEquirectangular(panorama);
  generator.dispose();
  panorama.dispose();

  // shaded ground keeps the light from above, minus the sun
  const shadow = new T.Color(...(bake.irradiance[2] as [number, number, number]));
  shadow.multiplyScalar(0.16 / Math.max(shadow.r, shadow.g, shadow.b));

  const local = new T.Vector3();
  const inverse = rotation.clone().invert();
  return {
    map,
    plate,
    position,
    direction,
    orientation,
    tangent: stage.tangent,
    sun: {
      ...stage.sun,
      intensity: stage.sun.intensity * bake.exposure,
      direction: stage.sun.direction.clone().applyQuaternion(rotation),
    },
    shadow,
    reflection: reflection.texture,
    sample(_: unknown, normal: { x: number; y: number; z: number }, out: T.Color) {
      local.set(normal.x, normal.y, normal.z).applyQuaternion(inverse);
      out.setRGB(0, 0, 0);
      for (const [axis, value] of [local.x, local.y, local.z].entries()) {
        const [r, g, b] = bake.irradiance[axis * 2 + (value < 0 ? 1 : 0)];
        const weight = value * value;
        out.r += r * weight;
        out.g += g * weight;
        out.b += b * weight;
      }
      return true;
    },
    dispose() {
      plate.removeFromParent();
      plate.geometry.dispose();
      plate.material.dispose();
      image.dispose();
      reflection.dispose();
    },
  };
}
