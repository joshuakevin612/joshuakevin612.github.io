/** The real-time hero: one Three.js scene that tells the whole story as a pure function of hero progress x: 0..1 is the
 *  story (p in timeline.ts), 1..1+OUT the way out, while the next section scrolls up over it.
 *  The desk and its login screen, the dive through the glass, the JK keycap, its burst into particles and the keycap
 *  rain that spells JK all live in one scene; the room is hidden (visible=false) once the camera is through the screen.
 *  Nothing is added or removed after ready() and no light or shadow flag changes, so no shader ever compiles mid-scroll.
 *  render() allocates nothing. */
import * as THREE from 'three';
import { MeshSurfaceSampler } from 'three/addons/math/MeshSurfaceSampler.js';
import {
  KEY_EVENTS, NIGHT_A, NIGHT_B, SCREEN, CROSS, SCREEN_BLACK_A, SCREEN_BLACK_B, BRAND, HERO_KEY_Y, BURST_A, BURST_B, RAIN_A, RAIN_B, OUT,
  GLYPH_J, GLYPH_K, cameraKeys, pressCurve, rng, lin, mix, smooth, smoother, clamp01,
} from './timeline';
import { createLoginScreen } from './screen';
import { loadDesk, KB_POS, type DeskLight } from './desk';
import { createPost, type Post } from './post';

export interface HeroGL {
  /** draw the scene for hero progress x (0..1 story, up to 1+OUT leaving); time in seconds; pointer in -1..1 (x right, y down), already smoothed */
  render(x: number, time: number, pointer: { x: number; y: number }): void;
  resize(width: number, height: number, dpr: number): void;
  dispose(): void;
}

// ------------------------------------------------------------------ palette (sRGB hex; vermilion is the only saturated colour)
const ACCENT = 0xFF4A1C, BONE = 0xECE8DF, CAP_ALPHA = 0xE6E1D4, CAP_MOD = 0xC9C4B6, INK = 0x3A372F;
const BG_DARK = [0x0B / 255, 0x0B / 255, 0x0C / 255];
const ACCENT_LINEAR = 'vec3(1.0, 0.0685, 0.0116)';
const DISPLAY = "'Bricolage Grotesque Variable', 'Helvetica Neue', Arial, sans-serif";
const MONO = "'DM Mono', ui-monospace, Consolas, monospace";

// ------------------------------------------------------------------ keycap geometry (1u, units cm, base at y=0)
const PITCH = 1.905;
const CAP = { hx0: 0.9, hz0: 0.9, hx1: 0.64, hz1: 0.68, h: 0.82, bev: 0.13, r0: 0.3, r1: 0.2, dish: 0.035 };
const LEG = 1.22;                  // legend plane size on a 1u top face
const PLATE_Y = 1.15;              // keycaps sit this high inside the keyboard case

/** A tapered keycap with rounded corners, a rounded top edge and a shallow dish, as one indexed geometry.
 *  Vertices with x != 0 are pushed outwards by the per-instance `aWide` in the shader to make wide keys without
 *  stretching the corners (only the dish centre sits at x = 0). */
function keycapGeometry(bottom: boolean, SEG = 5, BEV = 5) {
  const PER = 4 * (SEG + 1);
  const pos: number[] = [], idx: number[] = [];
  const ring = (hx: number, hz: number, r: number, y: number) => {
    const start = pos.length / 3;
    const ax = hx - r, az = hz - r;
    for (let q = 0; q < 4; q++) {
      const sx = q === 0 || q === 3 ? 1 : -1, sz = q < 2 ? 1 : -1;
      for (let i = 0; i <= SEG; i++) {
        const a = (q + i / SEG) * Math.PI / 2;
        pos.push(sx * ax + r * Math.cos(a), y, -(sz * az + r * Math.sin(a)));
      }
    }
    return start;
  };
  const loft = (a: number, b: number) => {
    for (let i = 0; i < PER; i++) {
      const j = (i + 1) % PER;
      idx.push(a + i, a + j, b + i, a + j, b + j, b + i);
    }
  };
  const rings: number[] = [];
  const { hx0, hz0, hx1, hz1, h, bev, r0, r1, dish } = CAP;
  rings.push(ring(hx0, hz0, r0, 0));
  rings.push(ring(mix(hx0, hx1 + bev, 0.5), mix(hz0, hz1 + bev, 0.5), mix(r0, r1 + bev, 0.5), (h - bev) * 0.5));
  for (let k = 0; k <= BEV; k++) {
    const a = (k / BEV) * Math.PI / 2, c = Math.cos(a);
    rings.push(ring(hx1 + bev * c, hz1 + bev * c, r1 + bev * c * 0.6, h - bev + bev * Math.sin(a)));
  }
  for (const s of [0.7, 0.4]) rings.push(ring(hx1 * s, hz1 * s, r1 * s, h - dish * (1 - s * s)));
  for (let i = 0; i < rings.length - 1; i++) loft(rings[i], rings[i + 1]);
  const centre = pos.length / 3; pos.push(0, h - dish, 0);
  const last = rings[rings.length - 1];
  for (let i = 0; i < PER; i++) idx.push(centre, last + i, last + (i + 1) % PER);
  if (bottom) {
    const b = ring(hx0, hz0, r0, 0), c = pos.length / 3; pos.push(0, 0, 0);
    for (let i = 0; i < PER; i++) idx.push(c, b + (i + 1) % PER, b + i);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** patch a material so instances widen by `aWide` (and legends read their atlas cell / glow) */
function widenPatch(sh: { vertexShader: string }) {
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aWide;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.x += sign(transformed.x) * aWide;');
}

// ------------------------------------------------------------------ the 60% ANSI layout
type KeyDef = { label: string; w: number; kind: 'a' | 'm' | 'e' | 's'; name: string };
const A = (s: string): KeyDef[] => [...s].map((c) => ({ label: c.toUpperCase(), w: 1, kind: 'a', name: c }));
const M = (label: string, w: number, name = label): KeyDef => ({ label, w, kind: 'm', name });
const ROWS: KeyDef[][] = [
  [...A('`1234567890-='), M('backspace', 2)],
  [M('tab', 1.5, 'Tab'), ...A('qwertyuiop[]'), { label: '\\', w: 1.5, kind: 'a', name: '\\' }],
  [M('caps', 1.75), ...A("asdfghjkl;'"), { label: 'enter', w: 2.25, kind: 'e', name: 'Enter' }],
  [M('shift', 2.25), ...A('zxcvbnm,./'), M('shift', 2.75, 'rshift')],
  [M('ctrl', 1.25), M('opt', 1.25), M('cmd', 1.25), { label: '', w: 6.25, kind: 's', name: ' ' }, M('cmd', 1.25, 'rcmd'), M('opt', 1.25, 'ropt'), M('fn', 1.25), M('ctrl', 1.25, 'rctrl')],
];

// ------------------------------------------------------------------ legend atlas: 8x8 cells of white glyphs
const ATLAS_N = 8, CELL = 192;
function buildAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = ATLAS_N * CELL;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  const cells = new Map<string, [number, number]>();
  let n = 0;
  const add = (label: string, small: boolean) => {
    const key = (small ? 'm:' : 'a:') + label;
    if (cells.has(key)) return cells.get(key)!;
    const col = n % ATLAS_N, row = Math.floor(n / ATLAS_N); n++;
    const x = col * CELL, y = row * CELL;
    if (small) {
      ctx.font = `500 31px ${MONO}`; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillText(label, x + 18, y + 21);
    } else {
      ctx.font = `600 93px ${DISPLAY}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, x + CELL / 2, y + CELL / 2 + 4);
    }
    const cell: [number, number] = [col, ATLAS_N - 1 - row];   // uv cell (flipY: canvas row 0 is the top)
    cells.set(key, cell);
    return cell;
  };
  for (const row of ROWS) for (const k of row) if (k.kind !== 's') add(k.label, k.kind !== 'a');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  return { tex, add, canvas };
}

const legendMaterial = (atlas: THREE.Texture) => new THREE.MeshStandardMaterial({
  map: atlas, transparent: true, depthWrite: false, roughness: 0.6,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
});
function legendPatch(sh: { vertexShader: string; fragmentShader: string }) {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aCell;\nattribute float aGlow;\nvarying float vGlow;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv = (uv + aCell) / ${ATLAS_N}.0;\nvGlow = aGlow;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance += ${ACCENT_LINEAR} * 4.0 * vGlow;`);
}

// ------------------------------------------------------------------ shaders
const BURST_VS = /* glsl */`
uniform float uT, uTime, uPx, uFade;
uniform vec3 uCenter, uPointer, uLight;
attribute vec3 aDir, aColor, aNormal;
attribute vec4 aRnd;
varying vec3 vColor; varying float vA;
void main() {
  float t = uT;
  float e = 1.0 - pow(1.0 - clamp(t * 1.45, 0.0, 1.0), 3.0);
  vec3 rel = position - uCenter;
  rel += aDir * e * (6.0 + 18.0 * aRnd.x);
  float ang = e * (1.2 + 1.8 * aRnd.y) + t * t * 2.2;
  float c = cos(ang), s = sin(ang);
  rel.xz = mat2(c, -s, s, c) * rel.xz;
  float rise = smoothstep(0.22, 1.0, t);
  rel.y += rise * rise * (28.0 + 46.0 * aRnd.z);
  rel += vec3(sin(uTime * 0.9 + aRnd.w * 40.0), cos(uTime * 0.7 + aRnd.x * 30.0), sin(uTime * 0.8 + aRnd.y * 20.0)) * 0.7 * e;
  vec3 wp = uCenter + rel;
  vec3 d = wp - uPointer; float dl = length(d);
  wp += d / max(dl, 0.001) * 10.0 * exp(-dl * dl / 110.0) * smoothstep(0.0, 0.1, t);
  vec4 mv = modelViewMatrix * vec4(wp, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = mix(0.14, 0.34, aRnd.y) * (1.0 + 0.35 * e) * uPx / -mv.z;
  float shade = mix(0.5 + 0.55 * max(dot(aNormal, uLight), 0.0), 1.0, e);
  vColor = aColor * shade;
  vA = (1.0 - smoothstep(0.5 + 0.25 * aRnd.w, 1.0, t)) * smoothstep(0.0, 0.025, t) * uFade;
}`;
const BURST_FS = /* glsl */`
varying vec3 vColor; varying float vA;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  if (r > 1.0) discard;
  float core = 1.0 - smoothstep(0.55, 1.0, r);
  vec3 c = vColor * (0.9 + 0.35 * (1.0 - r));
  #ifdef HDR
    c = pow(c, vec3(2.2)) * 1.7;   // the colours are display values; post.ts expects light
  #endif
  gl_FragColor = vec4(c, core * vA);
}`;
const STAR_VS = /* glsl */`
uniform float uTime, uDpr, uFade;
attribute float aSize, aPhase;
attribute vec3 aTint;
varying vec3 vC; varying float vA, vBig;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float tw = 0.6 + 0.4 * sin(uTime * (0.5 + aPhase * 1.6) + aPhase * 60.0);
  vBig = step(0.93, aSize);
  gl_PointSize = uDpr * mix(1.6, 3.0, aSize) * (1.0 + vBig * 4.0);
  vC = aTint;
  vA = tw * mix(0.35, 1.0, aSize) * uFade;
}`;
const STAR_FS = /* glsl */`
varying vec3 vC; varying float vA, vBig;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  if (r > 1.0) discard;
  float core = mix(1.0 - smoothstep(0.2, 1.0, r), 1.0 - smoothstep(0.0, 0.22, r), vBig);
  float glow = vBig * pow(1.0 - r, 3.0) * 0.45;
  gl_FragColor = vec4(vC * (core + glow) * vA, 1.0);
}`;

// ------------------------------------------------------------------ the hero keycap pose (pure function of p, plus an idle bob)
const HERO_S = 9.5;
const HERO_POS = new THREE.Vector3(BRAND.x, BRAND.y + HERO_KEY_Y, BRAND.z);
const AX = new THREE.Vector3(1, 0, 0), AY = new THREE.Vector3(0, 1, 0);
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _qc = new THREE.Quaternion();
function heroPose(p: number, time: number, pos: THREE.Vector3, q: THREE.Quaternion) {
  const t = smoother(lin(p, 0.57, 0.665));
  const idle = 1 - lin(p, 0.64, BURST_A);
  const spin = mix(-1.1, 0, t), tilt = mix(Math.PI / 2, 0.95, t), yaw = mix(0, 0.42, t) + Math.sin(time * 0.7) * 0.04 * idle;
  _qa.setFromAxisAngle(AY, spin); _qb.setFromAxisAngle(AX, tilt); _qc.setFromAxisAngle(AY, yaw);
  q.copy(_qc).multiply(_qb).multiply(_qa);
  pos.copy(HERO_POS); pos.y += Math.sin(time * 1.1) * 0.7 * idle - 2.5 * (1 - t);   // the cap's centre
  return pos;
}

// ------------------------------------------------------------------ what shiny things reflect: softboxes in the dark, blurred by PMREM
type Panel = [w: number, h: number, pos: [number, number, number], colour: number, power: number];
function environment(pmrem: THREE.PMREMGenerator, base: number, panels: Panel[]) {
  const env = new THREE.Scene(); env.background = new THREE.Color(base);
  const geo = new THREE.PlaneGeometry(1, 1);
  const mats = panels.map(([w, h, pos, colour, power]) => {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(colour).multiplyScalar(power), side: THREE.DoubleSide });
    const q = new THREE.Mesh(geo, mat); q.scale.set(w, h, 1); q.position.set(...pos); q.lookAt(0, 0, 0); env.add(q);
    return mat;
  });
  const rt = pmrem.fromScene(env, 0.02, 0.1, 100);
  geo.dispose(); mats.forEach((m) => m.dispose());
  return rt;
}
const ROOM_PANELS: Panel[] = [
  [2.4, 5, [-9, 3.4, 5], 0xFFEBD2, 9], [2.4, 5, [-10, 3.4, 1.8], 0xFFEBD2, 9],       // the window, in two panes
  [14, 9, [0, 9, 3], 0xF4F1EA, 0.9], [18, 8, [0, 1, 12], 0xD9D2C6, 0.45],              // ceiling and the room behind the viewer
];
const STAGE_PANELS: Panel[] = [
  [5, 9, [-9, 7, 5], 0xFFF6EC, 7], [2, 11, [10, 3, 2], 0xDCE6FF, 5], [10, 3, [0, 10, -6], 0xFFE9D2, 4], [12, 5, [0, -3, 11], 0xFFFFFF, 0.35],
];

// ------------------------------------------------------------------ factory
export async function createHeroGL(
  canvas: HTMLCanvasElement,
  opts: { lite: boolean; onStep?: (f: number, label: string) => void },
): Promise<HeroGL> {
  const lite = opts.lite;
  const step = async (f: number, label: string) => { opts.onStep?.(f, label); await new Promise((r) => setTimeout(r, 0)); };

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: !lite, alpha: false, stencil: false, powerPreference: 'high-performance' });
  } catch (e) { throw new Error('WebGL unavailable'); }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = !lite;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lite ? 1.5 : 2));

  await step(0.03, 'Loading fonts');
  try {
    await Promise.all([
      document.fonts.load(`700 100px 'Bricolage Grotesque Variable'`),
      document.fonts.load(`600 60px 'Bricolage Grotesque Variable'`),
      document.fonts.load(`500 20px 'DM Mono'`),
    ]);
  } catch { /* fall back to system fonts */ }

  const scene = new THREE.Scene();
  const bg = new THREE.Color(); if (lite) bg.setRGB(BG_DARK[0], BG_DARK[1], BG_DARK[2], THREE.SRGBColorSpace); else bg.setRGB(0, 0, 0);   // post.ts lays the page's black under the picture
  scene.background = bg;
  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.2, 1600);
  const textures: THREE.Texture[] = [];

  // ================================================================ the room: modelled and lit in Blender, see desk.ts
  await step(0.1, 'Building the desk');
  const room = new THREE.Group(); scene.add(room);
  const std = (color: number, roughness = 0.7, extra: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, ...extra });
  const S = SCREEN;
  const screen = createLoginScreen(lite); textures.push(screen.texture);
  let files = 0;
  const desk = await loadDesk({
    base: import.meta.env.BASE_URL.replace(/\/?$/, '/'), lite, aniso: lite ? 4 : Math.min(16, renderer.capabilities.getMaxAnisotropy()), screenMap: screen.texture,
    onFile: () => { files++; opts.onStep?.(0.1 + 0.22 * Math.min(1, files / 14), 'Building the desk'); },
  });
  textures.push(...desk.textures);
  room.add(desk.group);
  const screenMat = new THREE.MeshPhysicalMaterial({ color: 0x030304, roughness: 0.13, emissive: 0xffffff, emissiveMap: screen.texture, emissiveIntensity: 1.15 });
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(S.w, S.h), screenMat); panel.position.set(S.x, S.y, S.z); room.add(panel);
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(2.3, 24, 16), bulbMat); bulb.position.copy(desk.bulb); room.add(bulb);

  // ================================================================ the keyboard
  await step(0.34, 'Building the keyboard');
  const atlas = buildAtlas(); textures.push(atlas.tex);
  const kb = new THREE.Group(); kb.position.set(KB_POS.x, KB_POS.y, KB_POS.z); kb.rotation.x = KB_POS.tilt; kb.scale.setScalar(KB_POS.scale); room.add(kb);

  type Key = { x: number; z: number; w: number; def: KeyDef; leg: number };
  const keys: Key[] = [];
  ROWS.forEach((row, r) => {
    let cum = 0;
    for (const def of row) {
      keys.push({ x: -7.5 * PITCH + (cum + def.w / 2) * PITCH, z: (r - 2) * PITCH, w: def.w, def, leg: -1 });
      cum += def.w;
    }
  });
  const kbCapMat = std(0xffffff, 0.56);
  desk.bake(kbCapMat, 'keys', { surface: 'grain', extra: widenPatch, key: 'cap' });
  const capMat = std(0xffffff, 0.5);
  capMat.onBeforeCompile = widenPatch;
  const capDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  capDepth.onBeforeCompile = widenPatch;

  const kbCapGeo = keycapGeometry(true);
  const wide = new Float32Array(keys.length);
  keys.forEach((k, i) => { wide[i] = (k.w - 1) * PITCH / 2; });
  kbCapGeo.setAttribute('aWide', new THREE.InstancedBufferAttribute(wide, 1));
  const caps = new THREE.InstancedMesh(kbCapGeo, kbCapMat, keys.length);
  const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _c = new THREE.Color();
  const cAlpha = new THREE.Color(CAP_ALPHA), cMod = new THREE.Color(CAP_MOD), cAccent = new THREE.Color(ACCENT);
  const cInk = new THREE.Color(INK), cBone = new THREE.Color(BONE);
  keys.forEach((k, i) => {
    _m.makeTranslation(k.x, PLATE_Y, k.z); caps.setMatrixAt(i, _m);
    caps.setColorAt(i, k.def.kind === 'e' ? cAccent : k.def.kind === 'a' ? cAlpha : cMod);
  });
  kb.add(caps);

  const legKeys = keys.filter((k) => k.def.kind !== 's');
  const legGeo = new THREE.PlaneGeometry(LEG, LEG).rotateX(-Math.PI / 2);
  const legCells = new Float32Array(legKeys.length * 2), legGlow = new Float32Array(legKeys.length);
  legKeys.forEach((k, i) => { const c = atlas.add(k.def.label, k.def.kind !== 'a'); legCells[i * 2] = c[0]; legCells[i * 2 + 1] = c[1]; k.leg = i; });
  legGeo.setAttribute('aCell', new THREE.InstancedBufferAttribute(legCells, 2));
  const glowAttr = new THREE.InstancedBufferAttribute(legGlow, 1); glowAttr.setUsage(THREE.DynamicDrawUsage);
  legGeo.setAttribute('aGlow', glowAttr);
  const legMat2 = legendMaterial(atlas.tex); legMat2.onBeforeCompile = legendPatch;
  const kbLegMat = legendMaterial(atlas.tex); desk.bake(kbLegMat, 'keys', { extra: legendPatch, key: 'legend' });
  const legends = new THREE.InstancedMesh(legGeo, kbLegMat, legKeys.length);
  const legX = (k: Key) => k.w > 1.01 ? k.x - k.w * PITCH / 2 + (PITCH / 2 - CAP.hx1) + LEG / 2 - 0.04 : k.x;
  legKeys.forEach((k, i) => {
    _m.makeTranslation(legX(k), PLATE_Y + CAP.h + 0.004, k.z); legends.setMatrixAt(i, _m);
    legends.setColorAt(i, k.def.kind === 'e' ? cBone : cInk);
  });
  kb.add(legends);
  caps.frustumCulled = legends.frustumCulled = false;

  // which keys the typing presses (a key can be typed twice: 'o')
  const eventKey = KEY_EVENTS.map((e) => keys.findIndex((k) => k.def.name === e.key));
  const pressedKeys = [...new Set(eventKey.filter((i) => i >= 0))];
  const pressNow = new Float32Array(keys.length), pressLast = new Float32Array(keys.length).fill(-1);

  // ================================================================ lights (all live in the scene root, so hiding the room never changes the light count)
  await step(0.42, 'Lighting the room');
  const hemi = new THREE.HemisphereLight(0xFFF8EE, 0xB5AC9E, 1.2); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xFFF1DE, 2.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(lite ? 1024 : 2048, lite ? 1024 : 2048);
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.12; sun.shadow.radius = 3;
  scene.add(sun); scene.add(sun.target);
  const lampLight = new THREE.PointLight(0xFFD8A8, 0, 0, 2); scene.add(lampLight);
  const glowLight = new THREE.PointLight(0xD5DBE6, 0, 0, 2); scene.add(glowLight);

  const pmrem = new THREE.PMREMGenerator(renderer);
  let roomEnv = environment(pmrem, 0x1A1918, ROOM_PANELS), stageEnv = environment(pmrem, 0x050506, STAGE_PANELS);

  const setShadowFrame = (brand: boolean) => {
    const c = sun.shadow.camera;
    const e = brand ? 75 : 105;
    c.left = -e; c.right = e; c.top = brand ? 75 : 95; c.bottom = brand ? -75 : -70; c.near = 1; c.far = 420;
    c.updateProjectionMatrix();
    if (brand) { sun.target.position.set(BRAND.x, BRAND.y, BRAND.z); sun.position.set(BRAND.x - 55, BRAND.y + 140, BRAND.z + 70); }
    else { sun.target.position.copy(desk.sunTo); sun.position.copy(desk.sunFrom); }
    sun.target.updateMatrixWorld();
  };
  setShadowFrame(false);
  scene.environment = roomEnv.texture;

  // ================================================================ the brand stage
  await step(0.5, 'Carving the keycap');
  const stage = new THREE.Group(); scene.add(stage);
  const catcher = new THREE.Mesh(new THREE.PlaneGeometry(500, 500).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.4, depthWrite: false }));
  catcher.position.set(BRAND.x, BRAND.y, BRAND.z); catcher.receiveShadow = true; catcher.visible = !lite; stage.add(catcher);

  // the JK legend
  const jkCanvas = document.createElement('canvas'); jkCanvas.width = jkCanvas.height = 512;
  {
    const x = jkCanvas.getContext('2d')!;
    x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = `700 250px ${DISPLAY}`;
    x.fillText('JK', 256, 270);
  }
  const jkTex = new THREE.CanvasTexture(jkCanvas); jkTex.colorSpace = THREE.SRGBColorSpace; jkTex.anisotropy = 8; textures.push(jkTex);

  const heroGeo = keycapGeometry(true, 16, 14);
  const heroMat = new THREE.MeshPhysicalMaterial({ color: ACCENT, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.22, transparent: true });
  const hero = new THREE.Mesh(heroGeo, heroMat); hero.castShadow = true; hero.scale.setScalar(HERO_S);
  const heroLegMat = new THREE.MeshStandardMaterial({ color: BONE, map: jkTex, transparent: true, depthWrite: false, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const heroLeg = new THREE.Mesh(new THREE.PlaneGeometry(1.26, 1.26).rotateX(-Math.PI / 2), heroLegMat);
  heroLeg.position.y = CAP.h + 0.003;
  hero.add(heroLeg);
  // pivot round the cap's own centre: the geometry's base is at y=0, so offset the mesh inside a holder
  const heroHolder = new THREE.Group(); stage.add(heroHolder); heroHolder.add(hero);
  hero.position.y = -CAP.h * HERO_S / 2;

  // ---------------------------------------------------------------- burst particles
  const NP = lite ? 3000 : 8000;
  const sampler = new MeshSurfaceSampler(new THREE.Mesh(keycapGeometry(false))).build();
  const pPos = new Float32Array(NP * 3), pDir = new Float32Array(NP * 3), pNorm = new Float32Array(NP * 3);
  const pCol = new Float32Array(NP * 3), pRnd = new Float32Array(NP * 4);
  const BURST_CENTRE = new THREE.Vector3();
  {
    const jkData = jkCanvas.getContext('2d')!.getImageData(0, 0, 512, 512).data;
    const r = rng(7);
    const v = new THREE.Vector3(), nrm = new THREE.Vector3();
    const holderM = new THREE.Matrix4(), q = new THREE.Quaternion(), pp = new THREE.Vector3();
    heroPose(BURST_A, 0, pp, q);
    holderM.compose(pp, q, new THREE.Vector3(1, 1, 1));
    const capM = new THREE.Matrix4().makeTranslation(0, -CAP.h * HERO_S / 2, 0).multiply(new THREE.Matrix4().makeScale(HERO_S, HERO_S, HERO_S));
    const worldM = holderM.clone().multiply(capM);
    const nM = new THREE.Matrix3().getNormalMatrix(worldM);
    const centre = new THREE.Vector3(0, CAP.h / 2, 0).applyMatrix4(worldM);
    let i = 0, guard = 0;
    while (i < NP && guard++ < NP * 20) {
      sampler.sample(v, nrm);
      const top = nrm.y > 0.6 && v.y > CAP.h - 0.08;
      if (!top && r() > 0.62) continue;          // favour the top face so the legend reads in the dots
      let legend = false;
      if (top) {
        const u = v.x / 1.26 + 0.5, w = v.z / 1.26 + 0.5;
        if (u > 0 && u < 1 && w > 0 && w < 1) legend = jkData[(Math.floor(w * 511) * 512 + Math.floor(u * 511)) * 4 + 3] > 110;
      }
      v.applyMatrix4(worldM); nrm.applyMatrix3(nM).normalize();
      pPos.set([v.x, v.y, v.z], i * 3); pNorm.set([nrm.x, nrm.y, nrm.z], i * 3);
      const d = v.clone().sub(centre).normalize().multiplyScalar(0.7).add(nrm.clone().multiplyScalar(0.5));
      d.x += (r() - 0.5) * 0.6; d.y += (r() - 0.5) * 0.6; d.z += (r() - 0.5) * 0.6; d.normalize();
      pDir.set([d.x, d.y, d.z], i * 3);
      if (legend) pCol.set([0.93, 0.91, 0.87], i * 3);
      else { const k = 0.9 + r() * 0.12; pCol.set([1.0 * k, 0.29 * k, 0.11 * k], i * 3); }
      pRnd.set([r(), r(), r(), r()], i * 4);
      i++;
    }
    BURST_CENTRE.copy(centre);
  }
  const burstGeo = new THREE.BufferGeometry();
  burstGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  burstGeo.setAttribute('aDir', new THREE.BufferAttribute(pDir, 3));
  burstGeo.setAttribute('aNormal', new THREE.BufferAttribute(pNorm, 3));
  burstGeo.setAttribute('aColor', new THREE.BufferAttribute(pCol, 3));
  burstGeo.setAttribute('aRnd', new THREE.BufferAttribute(pRnd, 4));
  const burstMat = new THREE.ShaderMaterial({
    vertexShader: BURST_VS, fragmentShader: BURST_FS, defines: lite ? {} : { HDR: 1 }, transparent: true, depthWrite: false,
    uniforms: {
      uT: { value: 0 }, uTime: { value: 0 }, uPx: { value: 800 }, uFade: { value: 1 },
      uCenter: { value: BURST_CENTRE.clone() }, uPointer: { value: new THREE.Vector3(0, -999, 0) },
      uLight: { value: new THREE.Vector3(-0.4, 0.8, 0.45).normalize() },
    },
  });
  const burst = new THREE.Points(burstGeo, burstMat); burst.frustumCulled = false; stage.add(burst);

  // ---------------------------------------------------------------- stars
  const NS = lite ? 1400 : 3200;
  const sPos = new Float32Array(NS * 3), sSize = new Float32Array(NS), sPh = new Float32Array(NS), sTint = new Float32Array(NS * 3);
  {
    const r = rng(11);
    for (let i = 0; i < NS; i++) {
      const u = r() * 2 - 1, a = r() * Math.PI * 2, rad = 420 + r() * 420, s = Math.sqrt(1 - u * u);
      sPos[i * 3] = BRAND.x + Math.cos(a) * s * rad; sPos[i * 3 + 1] = BRAND.y + u * rad; sPos[i * 3 + 2] = BRAND.z + Math.sin(a) * s * rad;
      sSize[i] = Math.pow(r(), 2.2); sPh[i] = r();
      const t = r();
      const tint = t < 0.15 ? [0.82, 0.88, 1] : t < 0.27 ? [1, 0.92, 0.82] : [1, 1, 1];
      sTint.set(tint, i * 3);
    }
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
  starGeo.setAttribute('aSize', new THREE.BufferAttribute(sSize, 1));
  starGeo.setAttribute('aPhase', new THREE.BufferAttribute(sPh, 1));
  starGeo.setAttribute('aTint', new THREE.BufferAttribute(sTint, 3));
  const starMat = new THREE.ShaderMaterial({
    vertexShader: STAR_VS, fragmentShader: STAR_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uDpr: { value: 1 }, uFade: { value: 0 } },
  });
  const stars = new THREE.Points(starGeo, starMat); stars.frustumCulled = false; scene.add(stars);

  // ---------------------------------------------------------------- keycap rain
  await step(0.62, 'Planning the rain');
  const RS = 3.75, RP = 7.2;
  // kind: 0 bone, 1 grey (modifier), 2 vermilion. The letters echo the nav logo "J<accent>K</accent>": every J key bone,
  // every K key vermilion, both blank so the glyph reads as one shape. The loose keys keep random legends (they say
  // "keycaps") and land well outside the letters' box, mostly at the frame edges, so nothing crowds the glyph.
  type Drop = { x: number; z: number; yaw: number; h0: number; dx: number; dz: number; land: number; fall: number; ax: THREE.Vector3; tumble: number; kind: number; blank: boolean; up: number; late: number };
  const drops: Drop[] = [];
  {
    const r = rng(23);
    const cells: Array<[number, number, number]> = [];   // column, row, letter (0 = J, 1 = K)
    GLYPH_J.forEach((row, ri) => [...row].forEach((c, ci) => { if (c === '#') cells.push([ci, ri, 0]); }));
    GLYPH_K.forEach((row, ri) => [...row].forEach((c, ci) => { if (c === '#') cells.push([ci + 6, ri, 1]); }));
    const order = cells.map((c, i) => ({ i, k: r() * 0.55 + (c[0] / 10) * 0.45 })).sort((a, b) => a.k - b.k);
    const n = cells.length, span = RAIN_B - RAIN_A - 0.075;
    order.forEach(({ i }, rank) => {
      const [c, row, letter] = cells[i];
      drops.push({
        x: BRAND.x + (c - 5) * RP, z: BRAND.z + (row - 3) * RP, yaw: (r() - 0.5) * 0.05,
        h0: 85 + r() * 55, dx: (r() - 0.5) * 14, dz: (r() - 0.5) * 14,
        land: RAIN_A + 0.04 + (rank / (n - 1)) * span + (r() - 0.5) * 0.01, fall: 0.038 + r() * 0.012,
        ax: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(), tumble: 2.5 + r() * 4,
        kind: letter === 1 ? 2 : 0, blank: true, up: r(), late: r(),
      });
    });
    // loose keys: [x, z] resting spots relative to the stage centre. The letters fill x +-40, z +-25; these sit at
    // least ~12 units clear of that, on the sides and off-centre above/below (the caption owns the bottom centre).
    // The outermost ones land beyond the desktop frame, so on screen they only tumble past.
    const LOOSE: Array<[number, number]> = [
      [-60, -30], [-66, 4], [-58, 30], [62, -28], [68, 2], [58, 32],
      [-26, -46], [30, -48], [-44, 50], [46, 46], [-96, -10], [98, 16],
    ];
    for (const [lx, lz] of LOOSE) {
      drops.push({
        x: BRAND.x + lx + (r() - 0.5) * 4, z: BRAND.z + lz + (r() - 0.5) * 4, yaw: r() * Math.PI * 2,
        h0: 85 + r() * 55, dx: (r() - 0.5) * 18, dz: (r() - 0.5) * 18,
        land: RAIN_A + 0.03 + r() * (RAIN_B - RAIN_A - 0.06), fall: 0.036 + r() * 0.014,
        ax: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(), tumble: 3 + r() * 5,
        kind: r() < 0.4 ? 1 : 0, blank: false, up: r(), late: r(),
      });
    }
  }
  const NR = drops.length;
  const rainGeo = keycapGeometry(true);
  rainGeo.setAttribute('aWide', new THREE.InstancedBufferAttribute(new Float32Array(NR), 1));
  const rain = new THREE.InstancedMesh(rainGeo, capMat, NR);
  rain.customDepthMaterial = capDepth; rain.castShadow = true; rain.receiveShadow = true; rain.frustumCulled = false;
  const rainLegGeo = new THREE.PlaneGeometry(LEG, LEG).rotateX(-Math.PI / 2);
  const rCells = new Float32Array(NR * 2);
  {
    const r = rng(31), letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    for (let i = 0; i < NR; i++) {
      const c = atlas.add(letters[Math.floor(r() * 26)], false); rCells[i * 2] = c[0]; rCells[i * 2 + 1] = c[1];
    }
  }
  rainLegGeo.setAttribute('aCell', new THREE.InstancedBufferAttribute(rCells, 2));
  rainLegGeo.setAttribute('aGlow', new THREE.InstancedBufferAttribute(new Float32Array(NR), 1));
  const rainLeg = new THREE.InstancedMesh(rainLegGeo, legMat2, NR); rainLeg.frustumCulled = false;
  drops.forEach((d, i) => {
    rain.setColorAt(i, d.kind === 2 ? cAccent : d.kind === 1 ? cMod : cAlpha);
    rainLeg.setColorAt(i, d.kind === 2 ? cBone : cInk);
  });
  stage.add(rain, rainLeg);
  const legOffset = new THREE.Matrix4().makeTranslation(0, CAP.h + 0.004, 0);
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
  const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _sc = new THREE.Vector3(RS, RS, RS);
  const _wob = new THREE.Vector3();
  atlas.tex.needsUpdate = true;

  const post: Post | null = lite ? null : createPost(renderer, scene, camera, BG_DARK);

  // ================================================================ camera path (rebuilt on resize: cover + diveNear depend on aspect)
  const FOV_CAP = 75, DIVE_FOV = 40;
  let nK = 0;
  let kt = new Float64Array(0), kv = new Float64Array(0), km = new Float64Array(0);   // per key: px py pz lx ly lz fov
  function buildPath() {
    const aspect = camera.aspect;
    const tanH = Math.tan(THREE.MathUtils.degToRad(DIVE_FOV / 2));
    const diveNear = Math.min(S.h / 2 / tanH, S.w / 2 / (tanH * aspect));
    const list = cameraKeys(diveNear);
    nK = list.length; kt = new Float64Array(nK); kv = new Float64Array(nK * 7); km = new Float64Array(nK * 7);
    list.forEach((k, i) => {
      kt[i] = k.t;
      let [px, py, pz] = k.pos; const [lx, ly, lz] = k.look;
      let fov = k.fov;
      if (k.cover) {
        const dist = Math.hypot(px - lx, py - ly, pz - lz);
        let need = THREE.MathUtils.radToDeg(2 * Math.atan(k.cover / 2 / dist / aspect));
        if (need > FOV_CAP && need > fov) {
          // past the cap: keep the cap and back the camera off along its view line until the width fits
          const nd = k.cover / 2 / (Math.tan(THREE.MathUtils.degToRad(FOV_CAP / 2)) * aspect);
          const f = nd / dist;
          px = lx + (px - lx) * f; py = ly + (py - ly) * f; pz = lz + (pz - lz) * f;
          need = FOV_CAP;
        }
        fov = Math.max(fov, need);
      }
      kv.set([px, py, pz, lx, ly, lz, fov], i * 7);
    });
    // tangents: non-uniform Catmull-Rom (weighted finite differences), zero at both ends
    for (let i = 0; i < nK; i++) for (let c = 0; c < 7; c++) {
      if (i === 0 || i === nK - 1) { km[i * 7 + c] = 0; continue; }
      const h0 = kt[i] - kt[i - 1], h1 = kt[i + 1] - kt[i];
      const d0 = (kv[i * 7 + c] - kv[(i - 1) * 7 + c]) / h0, d1 = (kv[(i + 1) * 7 + c] - kv[i * 7 + c]) / h1;
      km[i * 7 + c] = (d0 * h1 + d1 * h0) / (h0 + h1);
    }
  }
  const cam = new Float64Array(7);
  let seg = 0;
  function evalPath(p: number) {
    p = Math.max(0, Math.min(1 + OUT, p));
    while (seg > 0 && p < kt[seg]) seg--;
    while (seg < nK - 2 && p > kt[seg + 1]) seg++;
    const h = kt[seg + 1] - kt[seg], s = clamp01((p - kt[seg]) / h);
    const s2 = s * s, s3 = s2 * s;
    const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
    const a = seg * 7, b = a + 7;
    for (let c = 0; c < 7; c++) cam[c] = h00 * kv[a + c] + h10 * h * km[a + c] + h01 * kv[b + c] + h11 * h * km[b + c];
  }

  // ================================================================ state
  let width = 1, height = 1, lost = false, disposed = false, inRoom = true, lastRain = -1;
  const _look = new THREE.Vector3(), _right = new THREE.Vector3(), _up = new THREE.Vector3(), _fwd = new THREE.Vector3();
  const _ndc = new THREE.Vector2(), ray = new THREE.Raycaster(), plane = new THREE.Plane();
  const skyNight = new THREE.Color(0x8D97AD), white = new THREE.Color(1, 1, 1), moon = new THREE.Color(0.0032, 0.0056, 0.0115), warm = new THREE.Color(0xFFD9A6);
  const light: DeskLight = { day: new THREE.Color(), lamp: new THREE.Color(), screen: new THREE.Color(), mirror: 0 };
  const shot = { exposure: 1, bloom: 0.3, vignette: 0 };
  const heroPos = new THREE.Vector3(), heroQ = new THREE.Quaternion();

  function setRoom(on: boolean) {
    inRoom = on;
    room.visible = on; stage.visible = !on; stars.visible = !on;
    setShadowFrame(!on);
    scene.environment = (on ? roomEnv : stageEnv).texture;
    if (on) lampLight.position.copy(desk.bulb);
    else { lampLight.position.set(BRAND.x + 30, BRAND.y + 62, BRAND.z - 45); glowLight.position.set(BRAND.x - 45, BRAND.y + 28, BRAND.z + 40); }
    lampLight.color.setHex(on ? 0xFFD8A8 : 0xFFE6CC); glowLight.color.setHex(on ? 0xD5DBE6 : 0xCAD2E2);
  }
  setRoom(true);

  function updateRoom(p: number, time: number) {
    const night = smooth(lin(p, NIGHT_A, NIGHT_B)), lampOn = smooth(lin(p, 0.05, 0.075)), glow = screen.glow(p);
    light.day.copy(white).lerp(moon, Math.pow(night, 0.6));
    light.lamp.setScalar(lampOn * 0.62);
    light.screen.setRGB(1.0, 0.72, 0.62).multiplyScalar(glow * 0.62);
    light.mirror = glow * 1.15;
    desk.setLight(light);
    // the live lights only make highlights here: desk.ts drops their diffuse part, the bakes have it
    hemi.intensity = 0; glowLight.intensity = 0;
    sun.intensity = 2.4 * (1 - night); sun.color.setHex(0xFFDDB4);
    lampLight.intensity = lampOn * 1500;
    bulbMat.color.copy(warm).multiplyScalar(lampOn * 7 + (1 - night) * 0.5);
    scene.environmentIntensity = mix(0.5, 0.05, night);
    screenMat.specularIntensity = 1 - lin(p, SCREEN_BLACK_A - 0.05, SCREEN_BLACK_A);   // the glass must end exactly black
    shot.exposure = mix(0.74, 1.25, night); shot.bloom = mix(0.035, 0.4, night);
    shot.vignette = mix(0.18, 0.55, night) * (1 - lin(p, SCREEN_BLACK_A, SCREEN_BLACK_B));

    screen.update(p, time);

    // key presses: matrices and legend glow only change for the few keys the story types
    for (let j = 0; j < pressedKeys.length; j++) pressNow[pressedKeys[j]] = 0;
    for (let e = 0; e < KEY_EVENTS.length; e++) {
      const k = eventKey[e]; if (k < 0) continue;
      const v = pressCurve(p, KEY_EVENTS[e].at); if (v > pressNow[k]) pressNow[k] = v;
    }
    let dirty = false;
    for (let j = 0; j < pressedKeys.length; j++) {
      const i = pressedKeys[j], v = pressNow[i];
      if (v === pressLast[i]) continue;
      pressLast[i] = v; dirty = true;
      const k = keys[i], dy = -0.38 * v;
      _m.makeTranslation(k.x, PLATE_Y + dy, k.z); caps.setMatrixAt(i, _m);
      if (k.def.kind !== 'e') { _c.copy(k.def.kind === 'a' ? cAlpha : cMod).lerp(cAccent, v * 0.85); caps.setColorAt(i, _c); }
      if (k.leg >= 0) {
        _m.makeTranslation(legX(k), PLATE_Y + CAP.h + 0.004 + dy, k.z); legends.setMatrixAt(k.leg, _m);
        legGlow[k.leg] = v;
        _c.copy(k.def.kind === 'e' ? cBone : cInk).lerp(cAccent, v); legends.setColorAt(k.leg, _c);
      }
    }
    if (dirty) {
      caps.instanceMatrix.needsUpdate = true; legends.instanceMatrix.needsUpdate = true;
      if (caps.instanceColor) caps.instanceColor.needsUpdate = true;
      glowAttr.needsUpdate = true; if (legends.instanceColor) legends.instanceColor.needsUpdate = true;
    }
  }

  function updateStage(p: number, out: number, time: number, pointer: { x: number; y: number }) {
    shot.exposure = 0.95; shot.bloom = 0.12; shot.vignette = 0.3 * lin(p, CROSS, 0.62) * (1 - lin(out, 0, 0.5));
    const rise = smooth(lin(p, CROSS + 0.004, 0.605));
    hemi.intensity = 0.14 * rise; hemi.color.copy(skyNight); hemi.groundColor.setHex(0x0B0B0C);
    sun.intensity = 2.1 * rise; sun.color.setHex(0xFFF4E8);
    lampLight.intensity = 3400 * rise; glowLight.intensity = 1100 * rise;
    scene.environmentIntensity = 0.5 * rise;
    starMat.uniforms.uFade.value = lin(p, CROSS, CROSS + 0.03);
    starMat.uniforms.uTime.value = time;

    // hero keycap
    const fade = 1 - smooth(lin(p, BURST_A, BURST_A + 0.014));
    heroHolder.visible = fade > 0.001;
    if (heroHolder.visible) {
      heroPose(p, time, heroPos, heroQ);
      heroHolder.position.copy(heroPos);
      heroHolder.quaternion.copy(heroQ);
      heroMat.opacity = fade; heroLegMat.opacity = fade;
      heroMat.depthWrite = fade > 0.98;
    }

    // burst
    const bt = lin(p, BURST_A, BURST_B);
    burst.visible = bt > 0 && bt < 1;
    if (burst.visible) {
      const u = burstMat.uniforms;
      u.uT.value = bt; u.uTime.value = time;
      _ndc.set(pointer.x, -pointer.y); ray.setFromCamera(_ndc, camera);
      camera.getWorldDirection(_fwd);
      plane.setFromNormalAndCoplanarPoint(_fwd, u.uCenter.value);
      if (!ray.ray.intersectPlane(plane, u.uPointer.value)) u.uPointer.value.set(0, -999, 0);
    }

    // rain
    const rainOn = p > RAIN_A;
    rain.visible = rainLeg.visible = rainOn;
    const x = p + out;
    if (rainOn && x !== lastRain) {
      lastRain = x;
      for (let i = 0; i < NR; i++) {
        const d = drops[i], start = d.land - d.fall;
        if (p < start) { rain.setMatrixAt(i, ZERO); rainLeg.setMatrixAt(i, ZERO); continue; }
        const s = lin(p, start, d.land), u = lin(p, d.land, d.land + 0.032), inv = 1 - s;
        _p.set(d.x + d.dx * inv * inv, d.h0 * (1 - s * s), d.z + d.dz * inv * inv);
        _p.y += 3.2 * Math.exp(-3.2 * u) * Math.abs(Math.sin(u * Math.PI * 2.4)) * (1 - u) * (s >= 1 ? 1 : 0);
        _q.setFromAxisAngle(AY, d.yaw);
        _q2.setFromAxisAngle(d.ax, d.tumble * inv * inv);
        _q.multiply(_q2);
        if (s >= 1 && u < 1) {
          _wob.set(d.ax.z, 0, -d.ax.x).normalize();
          _q2.setFromAxisAngle(_wob, 0.16 * Math.exp(-4 * u) * Math.sin(u * 15) * (1 - u)); _q.premultiply(_q2);
        }
        // leaving: gravity lets go, and the letters come apart into the sky
        const f = lin(out, 0.02 + d.late * 0.22, 1);
        if (f > 0) {
          const e = f * f * (2 - f);
          _p.x += (d.x - BRAND.x) * e * 0.7 + d.dx * e * 1.5; _p.y += e * (24 + 62 * d.up); _p.z += (d.z - BRAND.z) * e * 0.5 - e * 26 * d.late;
          _q2.setFromAxisAngle(d.ax, e * d.tumble * 0.7); _q.premultiply(_q2);
        }
        _m.compose(_p, _q, _sc); rain.setMatrixAt(i, _m);
        if (d.blank) rainLeg.setMatrixAt(i, ZERO);
        else { _m2.multiplyMatrices(_m, legOffset); rainLeg.setMatrixAt(i, _m2); }
      }
      rain.instanceMatrix.needsUpdate = true; rainLeg.instanceMatrix.needsUpdate = true;
    }
  }

  function render(x: number, time: number, pointer: { x: number; y: number }) {
    if (lost || disposed) return;
    const p = clamp01(x), out = clamp01((x - 1) / OUT);
    // camera
    evalPath(x);
    camera.position.set(cam[0], cam[1], cam[2]); _look.set(cam[3], cam[4], cam[5]);
    if (camera.fov !== cam[6]) { camera.fov = cam[6]; camera.updateProjectionMatrix(); }
    const amp = 2.2 * (1 - smooth(lin(p, 0.41, 0.45))) + 3.2 * smooth(lin(p, CROSS + 0.01, 0.6));
    if (amp > 0.001) {
      camera.lookAt(_look); camera.updateMatrixWorld();
      _right.setFromMatrixColumn(camera.matrixWorld, 0); _up.setFromMatrixColumn(camera.matrixWorld, 1);
      const ix = pointer.x + Math.sin(time * 0.31) * 0.12, iy = pointer.y + Math.sin(time * 0.23 + 1) * 0.1;
      camera.position.addScaledVector(_right, ix * amp).addScaledVector(_up, -iy * amp);
    }
    camera.lookAt(_look);

    const nowRoom = p < 0.6 && camera.position.z > S.z + 0.5;   // on the way out the camera backs up past that plane again
    if (nowRoom !== inRoom) setRoom(nowRoom);

    if (inRoom) updateRoom(p, time); else updateStage(p, out, time, pointer);
    burstMat.uniforms.uPx.value = (height * renderer.getPixelRatio()) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    if (post) post.render(time, shot);
    else { renderer.toneMappingExposure = shot.exposure; renderer.render(scene, camera); }
  }

  function resize(w: number, h: number, dpr: number) {
    width = Math.max(1, w); height = Math.max(1, h);
    const pr = Math.min(dpr, lite ? 1.5 : 2);
    renderer.setPixelRatio(pr);
    renderer.setSize(width, height, false);
    post?.resize(width, height, pr);
    camera.aspect = width / height; camera.updateProjectionMatrix();
    starMat.uniforms.uDpr.value = pr;
    buildPath(); lastRain = -1;
  }

  // ================================================================ context loss
  const onLost = (e: Event) => { e.preventDefault(); lost = true; };
  const onRestored = () => {
    roomEnv.dispose(); stageEnv.dispose();
    roomEnv = environment(pmrem, 0x1A1918, ROOM_PANELS); stageEnv = environment(pmrem, 0x050506, STAGE_PANELS);
    scene.environment = (inRoom ? roomEnv : stageEnv).texture;
    for (const t of textures) t.needsUpdate = true;
    pressLast.fill(-1); lastRain = -1;
    lost = false;
  };
  canvas.addEventListener('webglcontextlost', onLost, false);
  canvas.addEventListener('webglcontextrestored', onRestored, false);

  // ================================================================ warm up: upload every texture, compile every program with everything visible
  await step(0.72, 'Uploading textures');
  resize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight, window.devicePixelRatio || 1);
  screen.update(0.3, 0);
  for (const t of textures) renderer.initTexture(t);

  await step(0.8, 'Compiling shaders');
  room.visible = stage.visible = stars.visible = burst.visible = rain.visible = rainLeg.visible = heroHolder.visible = true;
  evalPath(0); camera.position.set(cam[0], cam[1], cam[2]); camera.lookAt(cam[3], cam[4], cam[5]);
  // post.ts draws into an HDR target, and a program is specific to the kind of target it is compiled for
  const probe = post ? new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }) : null;
  renderer.setRenderTarget(probe);
  await renderer.compileAsync(scene, camera);
  await step(0.92, 'Warming up');
  // one real frame with everything on (shadow-depth programs and buffers are created on first draw)
  renderer.render(scene, camera);
  setShadowFrame(true); scene.environment = stageEnv.texture; renderer.render(scene, camera);
  renderer.setRenderTarget(null); probe?.dispose();
  inRoom = false; setRoom(true);
  render(0, 0, { x: 0, y: 0 });
  await step(1, 'Ready');

  function dispose() {
    if (disposed) return;
    disposed = true;
    canvas.removeEventListener('webglcontextlost', onLost);
    canvas.removeEventListener('webglcontextrestored', onRestored);
    const mats = new Set<THREE.Material>(), geos = new Set<THREE.BufferGeometry>();
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) geos.add(m.geometry);
      if (m.material) (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => mats.add(x));
    });
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
    capDepth.dispose();
    (caps as THREE.InstancedMesh).dispose(); legends.dispose(); rain.dispose(); rainLeg.dispose();
    screen.dispose(); atlas.tex.dispose(); jkTex.dispose();
    for (const t of textures) t.dispose();
    post?.dispose(); roomEnv.dispose(); stageEnv.dispose(); pmrem.dispose();
    sun.shadow.map?.dispose(); sun.dispose(); lampLight.dispose(); glowLight.dispose(); hemi.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }

  return { render, resize, dispose };
}
