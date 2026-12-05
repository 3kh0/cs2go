import * as T from "three";
import type { ScopeLens } from "./scope-overlay";

const vertexShader = "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}";

/** Blurs the finished frame outside the scope lens while the AUG or SG 553 is scoped. */
export class IronsightBlur {
  private size = new T.Vector2();
  private source?: T.FramebufferTexture;
  private targets = [0, 1, 2].map(() => new T.WebGLRenderTarget(1, 1, { depthBuffer: false }));
  private camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private blur = new T.ShaderMaterial({
    uniforms: { image: { value: null }, direction: { value: new T.Vector2() } },
    vertexShader,
    fragmentShader: `uniform sampler2D image; uniform vec2 direction; varying vec2 vUv;
      void main(){ vec3 color=vec3(0.); float weight=0.;
        for(int i=-6;i<=6;i++){ float w=exp(-float(i*i)/18.); color+=texture2D(image,vUv+direction*float(i)).rgb*w; weight+=w; }
        gl_FragColor=vec4(color/weight,1.); }`,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  private composite = new T.ShaderMaterial({
    uniforms: { image: { value: null }, lens: { value: new T.Vector3() }, amount: { value: 0 } },
    vertexShader,
    fragmentShader: `uniform sampler2D image; uniform vec3 lens; uniform float amount; varying vec2 vUv;
      void main(){ float edge=smoothstep(lens.z,lens.z*1.08,distance(gl_FragCoord.xy,lens.xy));
        gl_FragColor=vec4(texture2D(image,vUv).rgb,edge*amount); }`,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    transparent: true,
  });
  private geometry = new T.PlaneGeometry(2, 2);
  private quad = new T.Mesh<T.PlaneGeometry, T.ShaderMaterial>(this.geometry, this.blur);
  private scene = new T.Scene().add(this.quad);

  render(renderer: T.WebGLRenderer, amount: number, lens: ScopeLens) {
    const { x: width, y: height } = renderer.getDrawingBufferSize(this.size);
    if (this.source?.image.width !== width || this.source.image.height !== height) {
      this.source?.dispose();
      this.source = new T.FramebufferTexture(width, height);
      this.source.minFilter = this.source.magFilter = T.LinearFilter;
      this.targets[0].setSize(Math.ceil(width / 2), Math.ceil(height / 2));
      for (const target of this.targets.slice(1))
        target.setSize(Math.ceil(width / 4), Math.ceil(height / 4));
    }
    const previous = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      renderer.setRenderTarget(null);
      renderer.copyFramebufferToTexture(this.source);
      // sigma of about 8 px at 1080p once fully scoped, blurred at quarter resolution
      const spread = (8 * amount * height) / 3 / 1080;
      this.quad.material = this.blur;
      this.pass(renderer, this.source, 0, 0, this.targets[0]);
      this.pass(renderer, this.targets[0].texture, spread / width, 0, this.targets[1]);
      this.pass(renderer, this.targets[1].texture, 0, spread / height, this.targets[2]);
      this.quad.material = this.composite;
      this.composite.uniforms.image.value = this.targets[2].texture;
      this.composite.uniforms.lens.value.set(
        ((lens.x + 1) / 2) * width,
        ((lens.y + 1) / 2) * height,
        (lens.radius * height) / 2,
      );
      this.composite.uniforms.amount.value = amount;
      renderer.setRenderTarget(null);
      renderer.render(this.scene, this.camera);
    } finally {
      renderer.setRenderTarget(previous);
      renderer.autoClear = autoClear;
    }
  }
  private pass(
    renderer: T.WebGLRenderer,
    image: T.Texture,
    x: number,
    y: number,
    target: T.WebGLRenderTarget,
  ) {
    this.blur.uniforms.image.value = image;
    this.blur.uniforms.direction.value.set(x, y);
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
  }
  dispose() {
    this.source?.dispose();
    for (const target of this.targets) target.dispose();
    this.blur.dispose();
    this.composite.dispose();
    this.geometry.dispose();
  }
}
