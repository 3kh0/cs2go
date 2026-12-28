import * as T from "three";
import { assetUrl } from "./asset-url";

// a port of particles/ui/ui_item_present_bokeh.vpcf and its children, seen through the camera of
// maps/ui/acknowledge_item: units, rates and curves are native, x runs left, y to the camera, z up
const NODES = 24;
const STEP = 1 / 60;
const CAMERA_Y = 386;
const FRONT = 50;
const BURST = 12;
const RADAR_LIFE = 1.5;
const RADAR_RATE = 15;

type Point = readonly [number, number, number];
type Curve = readonly (readonly [number, number])[];
const NODE_HALO: Curve = [
  [0, 2],
  [0.6386, 2.2747],
  [1.4857, 3.8422],
  [1.7137, 3.5998],
  [3.0003, 2],
];
const NODE_PULL: Curve = [
  [0, -100],
  [10.8034, -57.984],
  [15, 100],
];
const NODE_RETURN: Curve = [
  [23.2285, 0],
  [25.6453, 0.0248],
  [27.7936, 0],
];
const FLARE_SEQUENCE: Curve = [
  [0, 0],
  [0.4601, 1.7695],
  [2, 3],
];
const RADAR_ALPHA: Curve = [
  [0, 0],
  [0.0426, 0.6302],
  [0.1514, 0.9696],
  [0.2744, 0.5494],
  [0.5913, 0],
];
const RADAR_GLOW: Curve = [
  [0, 0],
  [0.0359, 0.1616],
  [0.3882, 0],
  [0.4313, 4.8884],
  [0.532, 0.0808],
  [1, 0],
];
const RADAR_START: Curve = [
  [0, 0],
  [5.2037, 0.1535],
  [10, 1],
];
function sample(curve: Curve, x: number, linear = false) {
  if (x <= curve[0][0]) return curve[0][1];
  for (let at = 1; at < curve.length; at++) {
    const [x1, y1] = curve[at];
    if (x > x1) continue;
    const [x0, y0] = curve[at - 1];
    const part = linear ? (x - x0) / (x1 - x0) : T.MathUtils.smoothstep(x, x0, x1);
    return T.MathUtils.lerp(y0, y1, part);
  }
  return curve[curve.length - 1][1];
}
const between = (low: number, high: number) => low + Math.random() * (high - low);
/** C_OP_FadeAndKill with a fade in over the first quarter and out over the second half. */
const fade = (life: number) => Math.min(1, life / 0.25, (1 - life) / 0.5);

const textures = {
  flares: "flares",
  smoke: "beam_energy_01",
  cable: "beam_cable",
  taser: "beam_taser",
  beam: "beam_flashlight",
  node: "aircraft_hot",
  halo: "glow_simple_01",
  lens: "particle_anamorphic_lens",
  digital: "tile_digital",
  paper: "paper_seq0",
} as const;
type Layer = keyof typeof textures;

/** Quads that share a texture, rebuilt every frame and added to the picture. */
class Quads {
  private positions: number[] = [];
  private uvs: number[] = [];
  private colors: number[] = [];
  readonly mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>;
  constructor(map: T.Texture, distortion?: T.Texture, soft = false) {
    this.mesh = new T.Mesh(
      new T.BufferGeometry(),
      new T.ShaderMaterial({
        uniforms: { map: { value: map }, distortion: { value: distortion ?? null } },
        defines: { ...(distortion && { DISTORTED: "" }), ...(soft && { SOFT: "" }) },
        vertexShader: `attribute vec3 light; varying vec2 vUv; varying vec3 vLight;
          void main(){ vUv = uv; vLight = light;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
        fragmentShader: `uniform sampler2D map, distortion; varying vec2 vUv; varying vec3 vLight;
          void main(){ vec2 at = vUv;
            #ifdef DISTORTED
              at += (texture2D(distortion, vUv / 1.5).rg - .5) * .03;
            #endif
            vec4 texel = texture2D(map, at);
            #ifdef SOFT
              // the smoke does not reach zero at the edges of its square
              texel.a *= smoothstep(.5, .15, length(vUv - .5));
            #endif
            gl_FragColor = vec4(texel.rgb * texel.a * vLight, 1.); }`,
        blending: T.CustomBlending,
        blendSrc: T.OneFactor,
        blendDst: T.OneFactor,
        side: T.DoubleSide,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.mesh.frustumCulled = false;
  }
  /** Corners in the order of a strip, with the color and strength of each end. */
  add(
    corners: readonly [Point, Point, Point, Point],
    uv: readonly [number, number, number, number, number, number, number, number],
    color: T.Color,
    start: number,
    end = start,
  ) {
    if (start <= 0 && end <= 0) return;
    for (const corner of [0, 1, 2, 2, 1, 3]) {
      const strength = corner < 2 ? start : end;
      this.positions.push(...corners[corner]);
      this.uvs.push(uv[corner * 2], uv[corner * 2 + 1]);
      this.colors.push(color.r * strength, color.g * strength, color.b * strength);
    }
  }
  sprite(
    [x, y, z]: Point,
    radius: number,
    roll: number,
    color: T.Color,
    strength: number,
    cell = -1,
  ) {
    const c = Math.cos(roll) * radius;
    const s = Math.sin(roll) * radius;
    // a cell is a quarter of the flare sheet
    const u = cell < 0 ? 0 : (cell % 2) / 2;
    const v = cell < 0 ? 0 : cell < 2 ? 0.5 : 0;
    const size = cell < 0 ? 1 : 0.5;
    this.add(
      [
        [x - c + s, y, z - s - c],
        [x + c + s, y, z + s - c],
        [x - c - s, y, z - s + c],
        [x + c - s, y, z + s + c],
      ],
      [u, v, u + size, v, u, v + size, u + size, v + size],
      color,
      strength,
    );
  }
  /** A flat strip that faces the camera. */
  beam(from: Point, to: Point, width: number, endWidth: number, color: T.Color, a: number, b = a) {
    // perpendicular to the strip as the camera sees it
    const depth = (point: Point) => CAMERA_Y - point[1];
    const dx = to[0] / depth(to) - from[0] / depth(from);
    const dz = to[2] / depth(to) - from[2] / depth(from);
    const length = Math.hypot(dx, dz) || 1;
    const nx = -dz / length;
    const nz = dx / length;
    this.add(
      [
        [from[0] - nx * width, from[1], from[2] - nz * width],
        [from[0] + nx * width, from[1], from[2] + nz * width],
        [to[0] - nx * endWidth, to[1], to[2] - nz * endWidth],
        [to[0] + nx * endWidth, to[1], to[2] + nz * endWidth],
      ],
      [0, 0, 1, 0, 0, 1, 1, 1],
      color,
      a,
      b,
    );
  }
  flush() {
    const { geometry } = this.mesh;
    // a buffer cannot grow, and the counts change all the time
    geometry.dispose();
    geometry.setAttribute("position", new T.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("uv", new T.Float32BufferAttribute(this.uvs, 2));
    geometry.setAttribute("light", new T.Float32BufferAttribute(this.colors, 3));
    this.mesh.visible = this.positions.length > 0;
    this.positions = [];
    this.uvs = [];
    this.colors = [];
  }
}

type Node = {
  at: [number, number, number];
  home: Point;
  speed: [number, number, number];
  radius: number;
  alpha: number;
};
type Sprite = { born: number; life: number; radius: number; roll: number; cell: number };
type Ray = { born: number; angle: number; alpha: number };
type Mote = { born: number; life: number; at: Point; speed: Point; radius: number; roll: number };

/** The light, constellation and radar behind an item in CS2's new item popup. */
export class NewItemBackdrop {
  private scene = new T.Scene();
  private camera = new T.PerspectiveCamera(35, 1, 4, 2000);
  private target = new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType,
    depthBuffer: false,
    samples: 4,
  });
  private layers?: Record<Layer, Quads>;
  private ground = new T.ShaderMaterial({
    uniforms: { color: { value: new T.Color() } },
    vertexShader: "void main(){ gl_Position = vec4(position.xy, 1., 1.); }",
    fragmentShader: "uniform vec3 color; void main(){ gl_FragColor = vec4(color, 1.); }",
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private output = new T.ShaderMaterial({
    uniforms: { map: { value: this.target.texture } },
    vertexShader:
      "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 1., 1.); }",
    fragmentShader: `uniform sampler2D map; varying vec2 vUv;
      void main(){
        gl_FragColor = vec4(min(texture2D(map, vUv).rgb, 1.), 1.);
        #include <colorspace_fragment>
        gl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 255.;
      }`,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private screen = new T.Scene();
  private reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

  private tint = new T.Color();
  private flareGain = 4;
  private age = 0;
  private stepped = 0;
  private nodes: Node[] = [];
  private burst: Sprite[] = [];
  private flares: Sprite[] = [];
  private smoke: Sprite[] = [];
  private rays: Ray[] = [];
  private motes: Mote[] = [];
  private emitted = { flares: 0, smoke: 0, rays: 0, motes: 0 };

  constructor() {
    const quad = (material: T.Material) => {
      const mesh = new T.Mesh(new T.PlaneGeometry(2, 2), material);
      mesh.frustumCulled = false;
      mesh.renderOrder = -1;
      return mesh;
    };
    this.scene.add(quad(this.ground));
    this.screen.add(quad(this.output));
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(0, CAMERA_Y, 0);
    this.camera.lookAt(0, 0, 0);
  }
  async load() {
    if (this.layers) return;
    const loader = new T.TextureLoader();
    const load = async (name: string, color = true) => {
      const texture = await loader.loadAsync(assetUrl(`/ui/new-item/${name}.webp`));
      texture.wrapS = texture.wrapT = T.RepeatWrapping;
      texture.anisotropy = 8;
      if (color) texture.colorSpace = T.SRGBColorSpace;
      return texture;
    };
    const names = Object.keys(textures) as Layer[];
    const [distortion, ...maps] = await Promise.all([
      load("tile_distortion_03", false),
      ...names.map((name) => load(textures[name])),
    ]);
    if (this.layers) return;
    this.layers = Object.fromEntries(
      names.map((name, at) => [
        name,
        new Quads(maps[at], name === "digital" ? distortion : undefined, name === "smoke"),
      ]),
    ) as Record<Layer, Quads>;
    this.scene.add(...Object.values(this.layers).map(({ mesh }) => mesh));
  }
  /** Begins again with the flash, in an item's color. */
  start(color: string) {
    this.tint.set(color);
    this.flareGain = sample(
      [
        [50, 4],
        [255, 8],
      ],
      parseInt(color.slice(1, 3), 16),
    );
    const { r, g, b } = this.tint;
    (this.ground.uniforms.color.value as T.Color).setRGB(r * 0.062, g * 0.062, b * 0.056);
    // the panel is already on its way in when the first light shows
    this.age = 0.1;
    this.stepped = 0;
    this.nodes = Array.from({ length: NODES }, () => {
      const angle = Math.random() * Math.PI * 2;
      const off = new T.Vector3().randomDirection().multiplyScalar(100 * Math.cbrt(Math.random()));
      const at: Point = [Math.cos(angle) * 150 + off.x, off.y, Math.sin(angle) * 150 + off.z];
      const speed = between(30, 60);
      return {
        at: [...at],
        home: at,
        speed: [Math.cos(angle) * speed, 0, Math.sin(angle) * speed],
        radius: between(1, 3),
        alpha: 0.05 + 0.45 * Math.random() ** 2.2,
      };
    });
    this.burst = this.reducedMotion.matches
      ? []
      : Array.from({ length: BURST }, (_, at) => ({
          born: at * STEP,
          life: 1,
          radius: between(50, 200),
          roll: Math.random() * Math.PI * 2,
          cell: 2,
        }));
    this.flares = [];
    this.smoke = [];
    this.rays = [];
    this.motes = [];
    this.emitted = { flares: 0, smoke: 0, rays: 0, motes: -10 };
    this.emit();
  }
  /** Continuous emitters; the motes were already running before the start. */
  private emit() {
    const { emitted, age } = this;
    for (; emitted.flares <= age; emitted.flares += 1 / 12)
      this.flares.push({
        born: emitted.flares,
        life: 1,
        radius: 50,
        roll: Math.random() * Math.PI * 2,
        cell: Math.floor(sample(FLARE_SEQUENCE, emitted.flares, true)),
      });
    for (; emitted.smoke <= age; emitted.smoke += 1 / 3)
      this.smoke.push({
        born: emitted.smoke,
        life: 4,
        radius: 256,
        roll: Math.random() * Math.PI * 2,
        cell: -1,
      });
    for (; emitted.rays <= age; emitted.rays += 1 / 8)
      this.rays.push({
        born: emitted.rays,
        angle: Math.random() * Math.PI * 2,
        alpha: between(0.1, 0.3),
      });
    for (; emitted.motes <= age; emitted.motes += 1 / 10)
      this.motes.push({
        born: emitted.motes,
        life: between(3, 7),
        at: [between(-200, 200), between(-150, 100), -100],
        speed: [between(-15, 15), between(-15, 15), between(12, 38)],
        radius: between(1, 2),
        roll: Math.random() * Math.PI * 2,
      });
    const alive = ({ born, life = 1 }: { born: number; life?: number }) => age - born < life;
    this.flares = this.flares.filter(alive);
    this.smoke = this.smoke.filter(alive);
    this.rays = this.rays.filter(alive);
    this.motes = this.motes.filter(alive);
    this.burst = this.burst.filter(alive);
  }
  private step() {
    const pull = sample(NODE_PULL, this.stepped);
    const home = sample(NODE_RETURN, this.stepped % 45);
    const turn = T.MathUtils.degToRad(15) * STEP;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    for (const { at, speed, home: start } of this.nodes) {
      const [x, y, z] = at;
      const distance = Math.hypot(x, y, z) || 1;
      const flat = Math.hypot(x, y) || 1;
      const t = this.stepped * 0.3;
      speed[0] += (-x / distance) * pull * STEP + (-y / flat) * 50 * STEP;
      speed[1] += (-y / distance) * pull * STEP + (x / flat) * 50 * STEP;
      speed[2] += (-z / distance) * pull * STEP;
      // stands in for the curl noise
      speed[0] += Math.sin(z * 0.02 + t) * 60 * STEP;
      speed[2] += Math.sin(x * 0.02 + t) * 60 * STEP;
      const slow = Math.min(1, 10 / Math.hypot(...speed));
      for (const axis of [0, 1, 2]) {
        speed[axis] *= slow;
        at[axis] += speed[axis] * STEP;
        at[axis] += (start[axis] - at[axis]) * home;
      }
      const [px, py] = at;
      at[0] = px * cos - py * sin;
      at[1] = px * sin + py * cos;
    }
  }
  advance(seconds: number) {
    if (this.reducedMotion.matches) {
      // far enough in for the light to have settled
      if (this.age) return;
      seconds = 2;
    }
    this.age += Math.min(seconds, 2);
    for (; this.stepped < this.age; this.stepped += STEP) this.step();
    this.emit();
  }

  private white = new T.Color(1, 1, 1);
  private mixed = new T.Color();
  /** Born white, turning into the item's color. */
  private cooling = (life: number) => this.mixed.copy(this.white).lerp(this.tint, life);
  private build(layers: Record<Layer, Quads>) {
    const { age, tint, nodes } = this;
    for (const { born, life, radius, roll } of this.smoke) {
      const t = (age - born) / life;
      const lit = Math.min(1, t / 0.5);
      layers.smoke.sprite([0, 0, 0], radius * t, roll, tint, fade(t) * lit * 0.6);
    }
    for (const { born, radius, roll, cell } of this.burst) {
      const t = age - born;
      if (t <= 0) continue;
      layers.flares.sprite([0, FRONT, 0], radius * t * 3, roll, this.cooling(t), fade(t) * 4, cell);
    }
    for (const { born, radius, roll, cell } of this.flares) {
      const t = age - born;
      const strength = fade(t) * this.flareGain;
      layers.flares.sprite([0, FRONT, 0], radius * t, roll, this.cooling(t), strength, cell);
    }
    for (const { born, angle, alpha } of this.rays) {
      const t = age - born;
      const reach = 10 + 100 * t;
      const tip: Point = [Math.cos(angle) * reach, FRONT, Math.sin(angle) * reach];
      const strength = alpha * fade(t) * 4;
      layers.beam.beam(tip, [0, FRONT, 0], 2.5, 0, tint, strength, 0);
    }
    const halo = sample(NODE_HALO, age % 3.0003);
    for (const [index, { at, radius, alpha }] of nodes.entries()) {
      layers.node.sprite(at, radius, 0, tint, alpha * 8);
      layers.halo.sprite(at, radius * halo * 0.7, 0, tint, alpha * 0.8);
      layers.taser.beam(at, [0, 0, 0], radius, radius, tint, alpha * 0.5 * 3 * 0.8, 0);
      const next = nodes[index + 1];
      if (next)
        layers.cable.beam(at, next.at, radius / 4, next.radius / 4, tint, alpha, next.alpha);
    }
    for (const { born, life, at, speed, radius, roll } of this.motes) {
      const t = age - born;
      const part = t / life;
      const strength = Math.min(1, part / 0.25, (1 - part) / 0.25);
      layers.paper.sprite(
        [at[0] + speed[0] * t, at[1] + speed[1] * t, at[2] + speed[2] * t + 2.5 * t * t],
        radius / 2,
        roll + t * 0.25,
        tint,
        strength,
      );
    }
    this.buildRadar(layers);
  }
  /** A ribbon of 60 segments a turn, 15 new ones a second; each lives for 1.5 seconds. */
  private buildRadar(layers: Record<Layer, Quads>) {
    const { age, tint } = this;
    const newest = Math.floor(age * RADAR_RATE);
    const oldest = Math.max(0, Math.ceil((age - RADAR_LIFE) * RADAR_RATE));
    const segment = (index: number) => {
      const angle = T.MathUtils.degToRad(225 - index * 6);
      const born = index / RADAR_RATE;
      const life = (age - born) / RADAR_LIFE;
      const point = (radius: number): Point => [
        -Math.cos(angle) * radius,
        0,
        Math.sin(angle) * radius,
      ];
      return {
        point,
        life,
        along: (index * Math.PI * 160) / 60 / 300,
        time: ((born + 0.05 * (age - born)) * 350) / 230,
        alpha: sample(RADAR_START, index) * sample(RADAR_ALPHA, life),
        glow: sample(RADAR_GLOW, life),
      };
    };
    // a scale of 0.3 shrinks the texture
    const across = 1 / 0.3;
    const drift = age * 0.25;
    const scroll = (age * -50) / 300;
    for (let index = oldest; index < newest; index++) {
      const a = segment(index);
      const b = segment(index + 1);
      const strip = [a.point(20), a.point(140), b.point(20), b.point(140)] as const;
      layers.digital.add(
        strip,
        [0, a.time, across, a.time, 0, b.time, across, b.time],
        tint,
        a.alpha * 0.9 * (0.5 + a.glow),
        b.alpha * 0.9 * (0.5 + b.glow),
      );
      layers.lens.add(
        strip,
        [a.along, -drift, a.along, 1 - drift, b.along, -drift, b.along, 1 - drift],
        tint,
        a.alpha * 0.71,
        b.alpha * 0.71,
      );
    }
    // the third rope widens fifty times, which leaves a thin line right through the middle
    const spacing = 300 / ((Math.PI * 160) / 60) / 2;
    const first = (0.5 - scroll) * spacing;
    for (
      let at = first + Math.ceil((oldest - first) / spacing) * spacing;
      at < newest;
      at += spacing
    ) {
      const { point, life, alpha } = segment(at);
      const reach = Math.min(300, 60 * T.MathUtils.lerp(1, 50, life));
      for (const end of [80 - reach, 80 + reach])
        layers.taser.beam(point(80), point(end), 2, 2, tint, alpha * 0.68, 0);
    }
  }
  render(renderer: T.WebGLRenderer, aspect: number) {
    if (this.layers) {
      this.build(this.layers);
      for (const layer of Object.values(this.layers)) layer.flush();
    }
    const { target, camera } = this;
    const { z, w } = renderer.getCurrentViewport(new T.Vector4());
    if (target.width !== z || target.height !== w) target.setSize(z, w);
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.render(this.scene, camera);
    renderer.setRenderTarget(before);
    renderer.render(this.screen, camera);
  }
}
