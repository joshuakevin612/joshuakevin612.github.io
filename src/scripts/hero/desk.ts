/** The desk: geometry and path-traced light made in Blender (scripts/desk), lit here as a blend of three bakes.
 *  Each bake holds the diffuse light of one source with all its bounces: the window (day), the lamp and the monitor.
 *  `light` weighs and tints them, so the room can turn from day to night at the cost of three texture reads and no live
 *  shadows. Live lights and the environment only add highlights, and the monitor's picture is mirrored in whatever
 *  is glossy by tracing one reflected ray to the screen. */
import * as THREE from 'three';
import { SCREEN } from './timeline';

type Atlas = 'room' | 'props' | 'keys';
type State = 'day' | 'lamp' | 'screen';
const STATES: State[] = ['day', 'lamp', 'screen'];
/** the light value a full 8-bit channel stands for; must match MAX in scripts/desk/pack.py */
const LIGHT_MAX: Record<State, number> = { day: 3.6, lamp: 6, screen: 2 };

export interface DeskLight { day: THREE.Color; lamp: THREE.Color; screen: THREE.Color; /** strength of the mirrored monitor picture */ mirror: number }
export interface Desk {
  group: THREE.Group;
  /** centre of the bulb, world units */
  bulb: THREE.Vector3;
  sunFrom: THREE.Vector3; sunTo: THREE.Vector3;
  textures: THREE.Texture[];
  setLight(l: DeskLight): void;
  /** light a material from the bakes; 'keys' reads the keyboard atlas from the instance's place on the board */
  bake(m: THREE.MeshStandardMaterial, atlas: Atlas, o?: BakeOpts): void;
}
interface BakeOpts { surface?: 'oak' | 'felt' | 'grain'; extra?: (sh: THREE.WebGLProgramParametersWithUniforms) => void; key?: string }

const loadImage = async (url: string) => {
  const im = new Image(); im.decoding = 'async'; im.src = url;
  await im.decode();
  return im;
};

/** keyboard case size in its own units, the span of the 'keys' atlas (CW, CD in desk.py) */
export const KB_CASE = { w: 15 * 1.905 + 1.5, d: 5 * 1.905 + 1.5 };
export const KB_POS = { x: 0, y: 0.57, z: 6, tilt: 0.055, scale: 1.15 };

export async function loadDesk(o: { base: string; lite: boolean; aniso: number; screenMap: THREE.Texture; onFile?: () => void }): Promise<Desk> {
  const url = (f: string) => `${o.base}hero/${f}`;
  const textures: THREE.Texture[] = [];
  const tex = async (file: string, kind: 'colour' | 'data' | 'light') => {
    const t = new THREE.Texture(await loadImage(url(file)));
    if (kind === 'colour') t.colorSpace = THREE.SRGBColorSpace;
    if (kind !== 'light') { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = o.aniso; }
    else t.anisotropy = Math.min(4, o.aniso);
    t.needsUpdate = true; textures.push(t); o.onFile?.();
    return t;
  };
  const s = o.lite ? '_s' : '';
  const atlases: Atlas[] = ['room', 'props', 'keys'];
  const geo = fetch(url('desk.bin')).then((r) => { if (!r.ok) throw new Error('desk.bin ' + r.status); return r.arrayBuffer(); });
  const [buf, oak, oakNR, felt, plaster, grain, ...lights] = await Promise.all([
    geo, tex('oak_diff.webp', 'colour'), tex('oak_nr.webp', 'data'), tex('felt.webp', 'data'), tex('plaster.webp', 'data'), tex('grain.webp', 'data'),
    ...atlases.flatMap((a) => STATES.map((st) => tex(`${a}_${st}${s}.webp`, 'light'))),
  ]);
  oak.wrapS = oak.wrapT = oakNR.wrapS = oakNR.wrapT = THREE.MirroredRepeatWrapping;

  // shared by every baked material
  const U = {
    uDay: { value: new THREE.Color(1, 1, 1) }, uLamp: { value: new THREE.Color(0, 0, 0) }, uScr: { value: new THREE.Color(0, 0, 0) },
    uMirror: { value: 0 }, uScreenMap: { value: o.screenMap }, uGrain: { value: grain },
  };

  function bake(m: THREE.MeshStandardMaterial, atlas: Atlas, opts: BakeOpts = {}) {
    const i = atlases.indexOf(atlas) * 3;
    const own = { uB0: { value: lights[i] }, uB1: { value: lights[i + 1] }, uB2: { value: lights[i + 2] } };
    const inst = atlas === 'keys', surf = opts.surface ?? '';
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U, own);
      opts.extra?.(sh);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\n${inst ? '' : 'attribute vec2 aLm;'}\nvarying vec2 vLm; varying vec3 vWp; varying vec2 vGr;`)
        .replace('#include <project_vertex>', `#include <project_vertex>
          vec4 dp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            dp = instanceMatrix * dp;
          #endif
          vLm = ${inst ? `vec2(dp.x / ${KB_CASE.w.toFixed(4)} + 0.5, 0.5 - dp.z / ${KB_CASE.d.toFixed(4)})` : 'aLm'};
          vGr = ${inst ? 'dp.xz * 0.42' : '(position.xz + position.y) * 0.3'};
          vWp = (modelMatrix * dp).xyz;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D uB0, uB1, uB2, uScreenMap, uGrain; uniform vec3 uDay, uLamp, uScr; uniform float uMirror;
          varying vec2 vLm; varying vec3 vWp; varying vec2 vGr;`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          ${surf === 'oak' ? 'roughnessFactor *= texture2D(normalMap, vNormalMapUv).b * 2.0;' : ''}
          ${surf === 'felt' ? 'diffuseColor.rgb *= texture2D(normalMap, vNormalMapUv).b * 1.6;' : ''}
          ${surf === 'grain' ? 'vec3 gr = texture2D(uGrain, vGr).xyz; roughnessFactor *= 0.9 + 0.2 * gr.z;' : ''}`)
        .replace('#include <normal_fragment_maps>', `
          ${THREE.ShaderChunk.normal_fragment_maps.replace('mapN.xy *= normalScale;', 'mapN.z = sqrt(max(0.05, 1.0 - dot(mapN.xy, mapN.xy))); mapN.xy *= normalScale;')}
          ${surf === 'grain' ? 'normal = normalize(normal + vec3(gr.xy * 2.0 - 1.0, 0.0) * 0.07);' : ''}`)
        .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
          vec3 b0 = texture2D(uB0, vLm).rgb, b1 = texture2D(uB1, vLm).rgb, b2 = texture2D(uB2, vLm).rgb;
          vec3 baked = b0 * b0 * ${LIGHT_MAX.day.toFixed(1)} * uDay + b1 * b1 * ${LIGHT_MAX.lamp.toFixed(1)} * uLamp + b2 * b2 * ${LIGHT_MAX.screen.toFixed(1)} * uScr;
          float bakedL = dot(baked, vec3(0.3, 0.59, 0.11));
          float occ = bakedL / (bakedL + 0.12);          // no highlights where no light arrives
          irradiance = baked * PI; iblIrradiance = vec3(0.0); radiance *= mix(0.25, 1.0, occ);`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          reflectedLight.directDiffuse = vec3(0.0); reflectedLight.directSpecular *= occ;
          if (uMirror > 0.001) {
            vec3 wN = inverseTransformDirection(normal, viewMatrix), wV = normalize(vWp - cameraPosition), wR = reflect(wV, wN);
            float gap = vWp.z - ${SCREEN.z.toFixed(1)};
            if (wR.z < -0.02 && gap > 0.05) {
              float t = gap / -wR.z; vec3 hit = vWp + wR * t;
              vec2 suv = (hit.xy - vec2(${SCREEN.x.toFixed(1)}, ${SCREEN.y.toFixed(1)})) / vec2(${SCREEN.w.toFixed(1)}, ${SCREEN.h.toFixed(1)});
              float blur = clamp(roughnessFactor * roughnessFactor * t * 0.075, 0.012, 0.9);   // cone width in screen widths
              vec2 edge = smoothstep(vec2(0.5 + blur), vec2(0.5 - blur), abs(suv));
              vec3 pic = textureLod(uScreenMap, clamp(suv + 0.5, 0.0, 1.0), log2(1.0 + blur * 900.0)).rgb;
              float cosT = clamp(-dot(wV, wN), 0.0, 1.0), F = mix(0.04, 1.0, pow(1.0 - cosT, 5.0)) * (1.0 - 0.72 * roughnessFactor);
              reflectedLight.indirectSpecular += pic * edge.x * edge.y * F * uMirror * mix(vec3(1.0), diffuseColor.rgb, metalnessFactor);
            }
          }`);
    };
    m.customProgramCacheKey = () => `baked|${inst}|${surf}|${opts.key ?? ''}`;
  }

  // ---------------------------------------------------------------- materials by the names used in desk.py
  const art = artwork(); textures.push(art);
  const rep = (t: THREE.Texture, x: number, y: number) => { const c = t.clone(); c.repeat.set(x, y); c.needsUpdate = true; textures.push(c); return c; };
  const V = (n: number) => new THREE.Vector2(n, n);
  type Def = [THREE.MeshPhysicalMaterialParameters, BakeOpts?];
  const cm = 1 / 188, cmY = 1 / 88;
  const DEF: Record<string, () => Def> = {
    'oak|room': () => [{ map: oak, normalMap: oakNR, normalScale: V(0.7), roughness: 0.5 }, { surface: 'oak' }],
    'oak|props': () => [{ map: rep(oak, cm, cmY), normalMap: rep(oakNR, cm, cmY), normalScale: V(0.6), roughness: 0.5 }, { surface: 'oak' }],
    'felt|room': () => [{ color: 0x3A3B42, normalMap: rep(felt, 1 / 13, 1 / 13), normalScale: V(0.9), roughness: 1 }, { surface: 'felt' }],
    'wall|room': () => [{ color: 0xDCD5C8, normalMap: rep(plaster, 1 / 90, 1 / 90), normalScale: V(0.22), roughness: 0.95 }],
    'wall|props': () => [{ color: 0xDCD5C8, roughness: 0.8 }],
    'floor|room': () => [{ color: 0x8A7A6C, map: rep(oak, cm / 1.4, cmY / 1.4), normalMap: rep(oakNR, cm / 1.4, cmY / 1.4), normalScale: V(0.5), roughness: 0.55 }, { surface: 'oak' }],
    steel: () => [{ color: 0x26272A, roughness: 0.5, metalness: 0.4 }, { surface: 'grain' }],
    graphite: () => [{ color: 0x232428, roughness: 0.46, metalness: 0.25 }, { surface: 'grain' }],
    glass: () => [{ color: 0x050506, roughness: 0.16 }],
    ceramic: () => [{ color: 0xE4DED2, roughness: 0.24 }],
    coffee: () => [{ color: 0x1C0F08, roughness: 0.08 }],
    paper: () => [{ color: 0xE9E3D6, roughness: 0.95 }],
    cover: () => [{ color: 0x23252A, roughness: 0.62 }, { surface: 'grain' }],
    brass: () => [{ color: 0xC49A54, roughness: 0.3, metalness: 0.9 }, { surface: 'grain' }],
    enamel: () => [{ color: 0x232529, roughness: 0.3 }],
    enamelIn: () => [{ color: 0xF3EDE0, roughness: 0.5, side: THREE.DoubleSide }],
    leaf: () => [{ color: 0x4A6B3C, roughness: 0.42, side: THREE.DoubleSide }],
    soil: () => [{ color: 0x2A1E16, roughness: 1 }, { surface: 'grain' }],
    pot: () => [{ color: 0xC9BFAE, roughness: 0.75 }, { surface: 'grain' }],
    clothA: () => [{ color: 0x8C8374, roughness: 0.85 }, { surface: 'grain' }],
    clothB: () => [{ color: 0xD9D2C3, roughness: 0.85 }, { surface: 'grain' }],
    clothC: () => [{ color: 0x3A4048, roughness: 0.85 }, { surface: 'grain' }],
    rubber: () => [{ color: 0x17171A, roughness: 0.55 }, { surface: 'grain' }],
    accent: () => [{ color: 0xFF4A1C, roughness: 0.5 }, { surface: 'grain' }],
    plate: () => [{ color: 0x141518, roughness: 0.8 }],
    art: () => [{ map: art, roughness: 0.9 }],
  };

  // ---------------------------------------------------------------- geometry
  const dv = new DataView(buf), hl = dv.getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl))) as { meshes: { mat: string; atlas: Atlas; v: number; i: number; o: number }[]; bulb: number[]; sun: number[][] };
  const group = new THREE.Group();
  for (const h of head.meshes) {
    let at = 4 + hl + h.o;
    const take = <T,>(C: new (b: ArrayBuffer, o: number, n: number) => T, bytes: number, n: number) => { const a = new C(buf, at, n); at += bytes * n; return a; };
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(take(Float32Array, 4, h.v * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(take(Int8Array, 1, h.v * 4), 4, true));
    g.setAttribute('uv', new THREE.BufferAttribute(take(Float32Array, 4, h.v * 2), 2));
    g.setAttribute('aLm', new THREE.BufferAttribute(take(Uint16Array, 2, h.v * 2), 2, true));
    g.setIndex(new THREE.BufferAttribute(h.v < 65536 ? take(Uint16Array, 2, h.i) : take(Uint32Array, 4, h.i), 1));
    const def = (DEF[`${h.mat}|${h.atlas}`] ?? DEF[h.mat] ?? DEF.paper)();
    const m = new THREE.MeshStandardMaterial(def[0]);
    if (h.atlas === 'keys') g.setAttribute('aLm', g.getAttribute('aLm'));
    bake(m, h.atlas, def[1]);
    const mesh = new THREE.Mesh(g, m); mesh.name = h.mat;
    group.add(mesh);
  }

  return {
    group, textures, bake,
    bulb: new THREE.Vector3(...head.bulb), sunFrom: new THREE.Vector3(...head.sun[0]), sunTo: new THREE.Vector3(...head.sun[1]),
    setLight(l) { U.uDay.value.copy(l.day); U.uLamp.value.copy(l.lamp); U.uScr.value.copy(l.screen); U.uMirror.value = l.mirror; },
  };
}

/** the framed print: a plain composition in the site's colours */
function artwork() {
  const c = document.createElement('canvas'); c.width = 768; c.height = 1024;
  const x = c.getContext('2d')!;
  x.fillStyle = '#EFE9DD'; x.fillRect(0, 0, 768, 1024);
  x.fillStyle = '#FF4A1C'; x.beginPath(); x.arc(384, 400, 190, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#1B1B1D'; x.fillRect(120, 560, 528, 18); x.fillRect(120, 604, 528, 34); x.fillRect(120, 664, 528, 58); x.fillRect(120, 750, 528, 92);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
