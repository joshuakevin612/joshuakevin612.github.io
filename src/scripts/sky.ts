import gsap from 'gsap';
import { heroState } from './hero';

// a star: position 0..1, radius px, alpha | twinkle speed, phase, depth, twinkle amount | tint
const FLOATS = 9;
const STAR_VS = `#version 300 es
layout(location=0) in vec4 aPos; layout(location=1) in vec4 aTw; layout(location=2) in float aTint;
uniform vec2 uRes; uniform float uDpr, uTime, uScroll, uTwinkle;
out vec4 vCol; out float vPx; flat out float vR;
void main() {
  // parallax: nearer stars drift further per scrolled pixel; wrap vertically
  float y = mod(aPos.y * uRes.y - uScroll * aTw.z * 0.2, uRes.y);
  gl_Position = vec4(aPos.x * 2.0 - 1.0, 1.0 - 2.0 * y / uRes.y, 0.0, 1.0);
  float a = aPos.w * (1.0 - uTwinkle * aTw.w * (0.5 + 0.5 * sin(uTime * aTw.x + aTw.y)));
  vec3 c = aTint < 0.5 ? vec3(1.0) : aTint < 1.5 ? vec3(0.812, 0.859, 1.0) : vec3(1.0, 0.902, 0.8);
  vCol = vec4(c, a); vR = aPos.z * uDpr;
  vPx = (aPos.z > 1.4 ? aPos.z * 14.0 : aPos.z * 2.0 + 2.0) * uDpr; // the few bright ones carry a glow
  gl_PointSize = vPx;
}`;
const STAR_FS = `#version 300 es
precision highp float;
in vec4 vCol; in float vPx; flat in float vR; out vec4 o;
void main() {
  float d = length(gl_PointCoord - 0.5) * vPx;
  float core = clamp(vR - d + 0.5, 0.0, 1.0) * min(1.0, vR * vR * 1.6);
  float k = d / (vPx * 0.5);
  float glow = vPx > vR * 10.0 ? (k < 0.18 ? mix(0.9, 0.28, k / 0.18) : mix(0.28, 0.0, min(1.0, (k - 0.18) / 0.82))) : 0.0;
  float a = (core + glow * (1.0 - core)) * vCol.a;
  o = vec4(vCol.rgb * a, a);
}`;
const MET_VS = `#version 300 es
uniform vec2 uRes, uHead, uDir; out vec2 vUv;
void main() {
  vUv = vec2(gl_VertexID & 1, float(gl_VertexID >> 1) * 2.0 - 1.0);
  vec2 p = uHead - uDir * 140.0 * vUv.x + vec2(-uDir.y, uDir.x) * vUv.y * 1.4;
  gl_Position = vec4(p.x / uRes.x * 2.0 - 1.0, 1.0 - 2.0 * p.y / uRes.y, 0.0, 1.0);
}`;
const MET_FS = `#version 300 es
precision highp float; in vec2 vUv; uniform float uFade; out vec4 o;
void main() { o = vec4(0.9 * uFade * (1.0 - vUv.x) * (1.0 - smoothstep(0.35, 1.0, abs(vUv.y)))); }`;

/** A clean night sky behind the page: a fixed canvas under all content (see `.sky` in global.css), shown only while the
 *  dark theme is on. Stars sit in three depth layers that drift with scroll (enough to feel the page move through them), twinkle, and now and then a meteor
 *  crosses. It only draws while some of it can be seen (not under the hero until its canvas starts to fade, not in the light theme).
 *  Raw WebGL rather than a 2D canvas: the first time Chrome showed the 2D one it stalled the GPU for ~250 ms, right where the
 *  hero hands over to the page, and drawing it once beforehand did not help. Without WebGL2 the page is simply plain dark. */
export function initSky(reduced: boolean): (() => void) | null {
  const canvas = document.querySelector<HTMLCanvasElement>('[data-sky]');
  const gl = canvas?.getContext('webgl2', { antialias: false, depth: false, powerPreference: 'high-performance' });
  if (!canvas || !gl) return null;
  const html = document.documentElement;
  const hero = document.querySelector<HTMLElement>('[data-hero]');

  // deterministic field so the sky looks the same on every visit and resize
  let seed = 1337;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  let W = 0, H = 0, dpr = 1, n = 0;
  let prog: { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> }[] = [];
  let buf: WebGLBuffer | null = null, stars: WebGLVertexArrayObject | null = null, none: WebGLVertexArrayObject | null = null;

  const program = (vs: string, fs: string, names: string[]) => {
    const p = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const sh = gl.createShader(type)!; gl.shaderSource(sh, src); gl.compileShader(sh); gl.attachShader(p, sh); gl.deleteShader(sh);
    }
    gl.linkProgram(p);
    return { p, u: Object.fromEntries(names.map((k) => [k, gl.getUniformLocation(p, k)])) };
  };
  const setup = () => {
    prog = [program(STAR_VS, STAR_FS, ['uRes', 'uDpr', 'uTime', 'uScroll', 'uTwinkle']), program(MET_VS, MET_FS, ['uRes', 'uHead', 'uDir', 'uFade'])];
    buf = gl.createBuffer(); stars = gl.createVertexArray(); none = gl.createVertexArray();
    gl.bindVertexArray(stars); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    [4, 4, 1].forEach((size, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, FLOATS * 4, i * 16); });
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  };

  const build = () => {
    seed = 1337;
    n = Math.round(Math.min(1100, Math.max(220, (W * H) / 2100)));
    const f = new Float32Array(n * FLOATS);
    for (let i = 0; i < n; i++) {
      const x = rnd(), y = rnd(), k = rnd();
      // mostly faint pinpricks, a handful of bright ones
      const r = k > 0.985 ? 1.5 + rnd() * 0.7 : k > 0.9 ? 0.95 + rnd() * 0.4 : 0.45 + rnd() * 0.45;
      const a = k > 0.985 ? 1 : k > 0.9 ? 0.75 + rnd() * 0.25 : 0.25 + rnd() * 0.45;
      const depth = k > 0.9 ? 0.6 + rnd() * 0.4 : 0.15 + rnd() * 0.5;
      const speed = 0.4 + rnd() * 1.8, phase = rnd() * Math.PI * 2;
      const tw = rnd() < 0.35 ? 0.35 + rnd() * 0.45 : 0.08 + rnd() * 0.12;
      const c = rnd();
      f.set([x, y, r, a, speed, phase, depth, tw, c < 0.12 ? 1 : c > 0.92 ? 2 : 0], i * FLOATS);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, f, gl.STATIC_DRAW);
  };
  const resize = () => {
    dpr = Math.min(2, devicePixelRatio || 1);
    const w = innerWidth, h = innerHeight;
    if (w === W && Math.abs(h - H) < 120 && n) { H = h; canvas.height = Math.round(h * dpr); dirty = true; return; } // mobile URL bar
    W = w; H = h;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    build();
    dirty = true;
  };
  let dirty = true;

  // meteors
  let met: { x: number; y: number; vx: number; vy: number; t: number; life: number } | null = null;
  let nextMet = performance.now() + 4000 + Math.random() * 6000;

  const visible = () => {
    if (html.dataset.theme !== 'dark') return false;
    if (hero) { const b = hero.getBoundingClientRect().bottom; if (b >= innerHeight - 1 && heroState.out < 0.45) return false; } // pinned hero covers the screen
    return true;
  };

  const t0 = performance.now();
  let lastScroll = -1;
  const draw = (now: number) => {
    const t = (now - t0) / 1000;
    const sc = scrollY;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    let { p, u } = prog[0];
    gl.useProgram(p); gl.bindVertexArray(stars);
    gl.uniform2f(u.uRes, W, H); gl.uniform1f(u.uDpr, dpr); gl.uniform1f(u.uTime, t); gl.uniform1f(u.uScroll, sc); gl.uniform1f(u.uTwinkle, reduced ? 0 : 1);
    gl.drawArrays(gl.POINTS, 0, n);
    if (met) {
      const m = met, v = Math.hypot(m.vx, m.vy);
      ({ p, u } = prog[1]);
      gl.useProgram(p); gl.bindVertexArray(none);
      gl.uniform2f(u.uRes, W, H); gl.uniform2f(u.uHead, m.x + m.vx * m.t, m.y + m.vy * m.t); gl.uniform2f(u.uDir, m.vx / v, m.vy / v);
      gl.uniform1f(u.uFade, Math.sin(Math.PI * Math.min(1, m.t / m.life)));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    lastScroll = sc;
  };

  let last = performance.now();
  let warm = 3; // a few frames while the page loads, so shader compiles do not land mid-scroll
  const tick = () => {
    const now = performance.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (gl.isContextLost()) return;
    if (!visible()) { met = null; if (warm > 0) { warm--; draw(now); } return; }
    if (!reduced) {
      if (!met && now > nextMet) {
        const dir = Math.random() < 0.5 ? -1 : 1;
        met = { x: W * (0.2 + Math.random() * 0.6), y: H * Math.random() * 0.4, vx: dir * (500 + Math.random() * 300), vy: 220 + Math.random() * 160, t: 0, life: 0.7 + Math.random() * 0.4 };
      }
      if (met) { met.t += dt; if (met.t > met.life) { met = null; nextMet = now + 7000 + Math.random() * 9000; } }
      draw(now);
    } else if (dirty || scrollY !== lastScroll) { dirty = false; draw(now); }
  };

  const onLost = (e: Event) => e.preventDefault();
  const onRestored = () => { setup(); build(); dirty = true; };
  setup();
  resize();
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  addEventListener('resize', resize);
  gsap.ticker.add(tick);
  return () => {
    gsap.ticker.remove(tick);
    removeEventListener('resize', resize);
    canvas.removeEventListener('webglcontextlost', onLost);
    canvas.removeEventListener('webglcontextrestored', onRestored);
    gl.clear(gl.COLOR_BUFFER_BIT);
    prog.forEach(({ p }) => gl.deleteProgram(p));
    gl.deleteBuffer(buf); gl.deleteVertexArray(stars); gl.deleteVertexArray(none);
  };
}
