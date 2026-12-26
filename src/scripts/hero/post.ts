/** The camera: the scene is drawn in HDR with multisampling, then bloom, filmic tone mapping, a lens vignette and fine
 *  grain (which also hides banding in the dark walls). Not used in lite mode. */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

const LENS = {
  name: 'Lens',
  uniforms: {
    tDiffuse: { value: null }, toneMappingExposure: { value: 1 }, uFloor: { value: new THREE.Color() },
    uVignette: { value: 0 }, uGrainAmt: { value: 0.03 }, uSeed: { value: 0 }, uAspect: { value: 1.78 },
  },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: /* glsl */`
    #include <common>
    #include <tonemapping_pars_fragment>
    uniform sampler2D tDiffuse; uniform vec3 uFloor; uniform float uVignette, uGrainAmt, uSeed, uAspect; varying vec2 vUv;
    float h21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      vec2 d = (vUv - 0.5) * vec2(min(uAspect, 1.9), 1.0);
      c *= mix(1.0, smoothstep(1.25, 0.25, length(d)), uVignette);
      c = sRGBTransferOETF(vec4(ACESFilmicToneMapping(c), 1.0)).rgb;
      float g = h21(gl_FragCoord.xy + uSeed) + h21(gl_FragCoord.yx * 1.31 + uSeed + 17.0) - 1.0;
      c += g * uGrainAmt * (0.35 + 0.65 * smoothstep(0.0, 0.35, dot(c, vec3(0.333)))) * smoothstep(0.0, 0.02, dot(c, vec3(0.333)));
      gl_FragColor = vec4(uFloor + max(c, 0.0) * (1.0 - uFloor), 1.0);       // black is exactly the page's black
    }`,
};

export interface Post {
  render(time: number, o: { exposure: number; bloom: number; vignette: number }): void;
  resize(w: number, h: number, pr: number): void;
  dispose(): void;
}
export function createPost(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, floor: number[]): Post {
  const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
  const comp = new EffectComposer(renderer, rt);
  const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.3, 0.7, 1.0);
  const lens = new ShaderPass(new THREE.ShaderMaterial({ ...LENS, uniforms: THREE.UniformsUtils.clone(LENS.uniforms), toneMapped: false }), 'tDiffuse');
  (lens.uniforms.uFloor.value as THREE.Color).setRGB(floor[0], floor[1], floor[2]);   // display values, added after encoding
  comp.addPass(new RenderPass(scene, camera)); comp.addPass(bloom); comp.addPass(lens);
  return {
    render(time, o) {
      lens.uniforms.toneMappingExposure.value = o.exposure; lens.uniforms.uVignette.value = o.vignette;
      lens.uniforms.uSeed.value = (Math.floor(time * 24) % 64) * 7.13;
      bloom.strength = o.bloom;
      comp.render();
    },
    resize(w, h, pr) { comp.setPixelRatio(pr); comp.setSize(w, h); lens.uniforms.uAspect.value = w / h; },
    dispose() { comp.passes.forEach((p) => p.dispose()); comp.dispose(); },
  };
}
