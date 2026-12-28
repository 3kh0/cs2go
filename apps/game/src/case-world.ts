import * as T from "three";
import { loadModel } from "./gltf";
import { inspectScene, type InspectScene } from "./inspect-scenery";

function dispose(world: T.Group) {
  const textures = new Set<T.Texture>();
  world.traverse((mesh) => {
    if (!(mesh instanceof T.Mesh)) return;
    mesh.geometry.dispose();
    const material = mesh.material as T.MeshBasicMaterial;
    if (material.map) textures.add(material.map);
    material.dispose();
  });
  for (const texture of textures) texture.dispose();
}

/** The case and the vanity map use the same camera. Only the map gets depth of field. */
export class CaseWorld {
  private world?: T.Group;
  private map?: InspectScene;
  private generation = 0;
  private wind = { value: 0 };
  private target = new T.WebGLRenderTarget(1, 1, {
    depthTexture: new T.DepthTexture(1, 1),
  });
  private size = new T.Vector2();
  private cameraMatrix = new T.Matrix4();
  private projection = new T.Matrix4();
  private dirty = true;
  private clearColor = new T.Color();
  private screen = new T.OrthographicCamera();
  private quad = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      uniforms: {
        image: { value: this.target.texture },
        depthMap: { value: this.target.depthTexture },
        size: { value: this.size },
        clip: { value: new T.Vector2() },
      },
      toneMapped: false,
      depthTest: false,
      depthWrite: false,
      vertexShader:
        "varying vec2 coord; void main(){ coord=uv; gl_Position=vec4(position.xy,0.,1.); }",
      fragmentShader: `
    varying vec2 coord;
    uniform sampler2D image, depthMap;
    uniform vec2 size, clip;
    void main(){
      float depth=texture2D(depthMap,coord).x;
      float distance=clip.x*clip.y/mix(clip.y,clip.x,depth);
      // cam_case: 280 to 420 Source inches.
      float blur=smoothstep(7.112,10.668,distance);
      vec3 rgb=texture2D(image,coord).rgb;
      if(blur>.02){
        vec2 radius=blur*.004*size.y/size;
        for(int i=0;i<12;i++){
          float angle=float(i)*2.4;
          vec2 offset=vec2(cos(angle),sin(angle))*sqrt((float(i)+.5)/12.);
          rgb+=texture2D(image,coord+radius*offset).rgb;
        }
        rgb/=13.;
      }
      gl_FragColor=vec4(rgb,1.);
      #include <colorspace_fragment>
    }`,
    }),
  );
  private camera: T.PerspectiveCamera;
  constructor(camera: T.PerspectiveCamera) {
    this.camera = camera;
    this.quad.material.uniforms.clip.value.set(camera.near, camera.far);
  }
  async load() {
    const map = inspectScene();
    const generation = ++this.generation;
    if (map === this.map) return;
    const { scene } = await loadModel(`/models/case-scenes/${map}.glb`);
    if (generation !== this.generation) {
      dispose(scene);
      return;
    }
    scene.traverse((mesh) => {
      if (!(mesh instanceof T.Mesh)) return;
      const material = mesh.material as T.MeshBasicMaterial;
      // The importer leaves three stops of headroom in normalized vertex colors.
      material.color.multiplyScalar(8);
      if (material.map) material.map.anisotropy = 4;
      if (material.name.startsWith("ch2_detail_foliage")) {
        material.onBeforeCompile = (shader) => {
          shader.uniforms.wind = this.wind;
          shader.vertexShader =
            "uniform float wind;\n" +
            shader.vertexShader.replace(
              "#include <begin_vertex>",
              `
                #include <begin_vertex>
                transformed.x += max(0., position.y) * .045 * sin(wind*1.7 + position.z + position.x*2.);
              `,
            );
        };
      }
    });
    if (this.world) dispose(this.world);
    this.dirty = true;
    this.world = scene;
    this.map = map;
  }
  hide() {
    ++this.generation;
    this.dirty = true;
    this.target.dispose();
  }
  render(renderer: T.WebGLRenderer) {
    if (!this.world) return;
    renderer.getDrawingBufferSize(this.size);
    this.camera.updateMatrix();
    if (
      this.dirty ||
      this.map === "cache" ||
      this.target.width !== this.size.x ||
      this.target.height !== this.size.y ||
      !this.cameraMatrix.equals(this.camera.matrix) ||
      !this.projection.equals(this.camera.projectionMatrix)
    ) {
      this.drawWorld(renderer, this.world);
      this.cameraMatrix.copy(this.camera.matrix);
      this.projection.copy(this.camera.projectionMatrix);
      this.dirty = false;
    }
    renderer.clear();
    renderer.render(this.quad, this.screen);
  }
  private drawWorld(renderer: T.WebGLRenderer, world: T.Group) {
    const previous = renderer.getRenderTarget();
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(this.clearColor);
    this.target.setSize(this.size.x, this.size.y);
    this.wind.value = performance.now() * 0.001;
    try {
      renderer.setRenderTarget(this.target);
      renderer.setClearColor(0xd7e4ed, 1);
      renderer.clear();
      renderer.render(world, this.camera);
    } finally {
      renderer.setRenderTarget(previous);
      renderer.setClearColor(this.clearColor, alpha);
    }
  }
}
