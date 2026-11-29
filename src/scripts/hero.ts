import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';
import type Lenis from 'lenis';
import { createHeroGL, type HeroGL } from './hero/scene';
import { BEATS, THEME_A, THEME_B, clamp01, smooth } from './hero/timeline';
import { startPreloader } from './preloader';

/** The home hero: a live Three.js scene (hero/scene.ts) whose whole story is a function of one number, hero progress p.
 *  This module owns everything round it: scroll -> p (with the end dwell), the damped playhead, the end gate, captions,
 *  the light -> dark theme blend, the nav logo grow-in, the preloader and the fallbacks. */
export const heroState = { progress: 0 };

// ------------------------------------------------------------------ theme blend
// Mirrors the token sets in global.css (light = :root, dark = [data-theme=dark]).
const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const LIGHT = { '--bg': hex('#F2EEE6'), '--surface': hex('#E7E1D6'), '--text': hex('#14130F'), '--text-2': hex('#6F6A60'), '--line': hex('#D5CEC1') };
const DARK = { '--bg': hex('#0B0B0C'), '--surface': hex('#161617'), '--text': hex('#ECE8DF'), '--text-2': hex('#8A867E'), '--line': hex('#2A2A2C') };
let lastThemeT = -1;

export function setThemeProgress(p: number, html = document.documentElement) {
  const t = smooth((p - THEME_A) / (THEME_B - THEME_A));
  const theme = p >= (THEME_A + THEME_B) / 2 ? 'dark' : 'light';
  if (html.dataset.theme !== theme) html.dataset.theme = theme;
  const q = Math.round(t * 1000) / 1000;
  if (q === lastThemeT) return;
  lastThemeT = q;
  if (q <= 0 || q >= 1) { clearTheme(html, true); return; } // fully light/dark: let the stylesheet tokens apply
  (Object.keys(LIGHT) as Array<keyof typeof LIGHT>).forEach((k) => {
    const c = LIGHT[k].map((v, i) => Math.round(v + (DARK[k][i] - v) * q));
    html.style.setProperty(k, `rgb(${c[0]} ${c[1]} ${c[2]})`);
  });
}
export function clearTheme(html = document.documentElement, keepMemo = false) {
  Object.keys(LIGHT).forEach((k) => html.style.removeProperty(k));
  if (!keepMemo) lastThemeT = -1;
}

// ------------------------------------------------------------------ scroll -> hero progress
/** The story finishes at HERO_END of the pinned scroll; the rest is a dwell on the final shot, so the damped playhead
 *  lands there before the pin releases (otherwise a fast scroll carries the hero away mid-beat). */
const HERO_END = 0.86;
const toHero = (scroll: number) => clamp01(scroll / HERO_END);
/** Hero progress from the DOM only (used before the scene is ready, e.g. load at any offset). */
export function heroProgress(root: HTMLElement) {
  const r = root.getBoundingClientRect();
  return toHero(-r.top / Math.max(1, r.height - innerHeight));
}

// ------------------------------------------------------------------ dynamics
/** Seconds for the drawn progress to cover 95% of a step in the scroll target (critically damped spring). The one knob for "heaviness". */
const PLAYHEAD_T95 = 0.35;
const OMEGA = 4.7439 / PLAYHEAD_T95; // critically damped: 95% at omega*t = 4.7439
const POINTER_RATE = 4;              // 1/s, exp low-pass on the pointer
const MAX_DT = 0.05;                 // s, clamp after tab-switch / GC stalls
const dprCap = (lite: boolean) => Math.min(devicePixelRatio || 1, lite ? 1.5 : 2);
const isLite = () => matchMedia('(hover: none), (pointer: coarse)').matches || ((navigator as any).deviceMemory ?? 8) <= 4;
/** Building the scene (fonts, environment, geometry, shader compile) reports steps. If no step arrives for PRELOAD_STALL ms,
 *  or the whole build passes PRELOAD_CAP ms, the preloader finishes anyway and the hero falls back to the static version. */
const PRELOAD_STALL = 12000, PRELOAD_CAP = 30000; // ms

// ------------------------------------------------------------------ captions
const FADE = 0.03;

interface Opts { lenis: Lenis | null; reduced: boolean; add: (fn: () => void) => void }

// ------------------------------------------------------------------ dev instrumentation (stripped from production builds)
const RING = 8192;
const makeDev = () => ({
  iv: new Float32Array(RING), n: 0, max: 0, over20: 0,
  reset() { this.n = 0; this.max = 0; this.over20 = 0; },
  p95() {
    const k = Math.min(this.n, RING);
    if (!k) return 0;
    const a = Array.from(this.iv.subarray(0, k)).sort((x, y) => x - y);
    return a[Math.min(k - 1, Math.floor(k * 0.95))];
  },
});

type Build = { gl: HeroGL | null; error: unknown };

export async function initHero({ lenis, reduced }: Opts): Promise<(() => void) | null> {
  const root = document.querySelector<HTMLElement>('[data-hero]');
  const canvas = root?.querySelector<HTMLCanvasElement>('[data-hero-canvas]');
  if (!root || !canvas) return null;
  const html = document.documentElement;
  let dead = false;
  const cleanups: Array<() => void> = [];
  const runCleanups = () => { const c = cleanups.splice(0); c.reverse().forEach((f) => { try { f(); } catch {} }); };
  const pre = document.querySelector<HTMLElement>('[data-preloader]');
  const showPre = !!pre && html.hasAttribute('data-pre') && !reduced;
  const logo = document.querySelector<HTMLElement>('[data-logo]');
  const title = root.querySelector<HTMLElement>('[data-hero-title]');
  const role = root.querySelector<HTMLElement>('[data-hero-role]');
  const beats = Array.from(root.querySelectorAll<HTMLElement>('[data-beat]'));
  const lite = isLite();

  // A swap before initHero has returned (scene still building, preloader still playing): main.ts cannot dispose us yet,
  // so tear down here. Every later await re-checks `dead`; a scene that arrives after this is disposed on arrival.
  let wake: (() => void) | null = null;
  const abortEarly = () => { dead = true; wake?.(); runCleanups(); };
  document.addEventListener('astro:before-swap', abortEarly, { once: true });
  cleanups.push(() => document.removeEventListener('astro:before-swap', abortEarly));

  // ---- build the scene (the preloader shows its steps)
  const preUI = showPre && pre ? startPreloader(pre) : null;
  if (preUI) cleanups.push(() => preUI.dispose());
  let stall = 0, cap = 0;
  const bump = () => { clearTimeout(stall); stall = window.setTimeout(() => wake?.(), PRELOAD_STALL); };
  // wrapped so a synchronous throw lands in the same rejection path as an async one
  const pending = (async () => createHeroGL(canvas, {
    lite,
    onStep: (f, label) => { if (!dead) { preUI?.progress(f, label); bump(); } },
  }))();
  const build = await new Promise<Build>((res) => {
    let done = false;
    const finish = (b: Build) => { if (done) return; done = true; clearTimeout(stall); clearTimeout(cap); wake = null; res(b); };
    wake = () => finish({ gl: null, error: dead ? 'swapped' : 'stalled' });
    bump();
    cap = window.setTimeout(() => wake?.(), PRELOAD_CAP);
    pending.then((gl) => {
      if (done) { gl.dispose(); return; } // arrived after we gave up or left the page
      finish({ gl, error: null });
    }, (error) => finish({ gl: null, error }));
  });
  if (dead) { build.gl?.dispose(); runCleanups(); return null; }
  const gl = build.gl;
  if (gl) cleanups.push(() => gl.dispose());
  if (import.meta.env.DEV && build.error) console.warn('[hero] falling back to the static hero:', build.error);

  const size = () => {
    if (gl) gl.resize(canvas.clientWidth, canvas.clientHeight, dprCap(lite));
  };
  size();

  const finishPreloader = async () => {
    if (!preUI || !pre) return true;
    pre.style.display = 'grid';
    await new Promise<void>((res) => gsap.delayedCall(0.2, res));
    if (dead) return false;
    await preUI.finish();
    if (dead) return false;
    pre.style.display = '';
    preUI.dispose();
    return true;
  };
  const dispose = () => {
    dead = true;
    runCleanups();
    beats.forEach((b) => { b.style.opacity = ''; b.style.visibility = ''; b.style.transform = ''; b.style.filter = ''; });
  };

  // ---- reduced motion: the final shot as a static poster, redrawn on resize
  if (reduced) {
    html.dataset.theme = 'dark';
    if (!gl) {
      html.classList.add('hero-static');
      cleanups.push(() => html.classList.remove('hero-static'));
      return dispose;
    }
    const poster = () => { size(); gl.render(1, 0, { x: 0, y: 0 }); };
    poster();
    window.addEventListener('resize', poster);
    cleanups.push(() => window.removeEventListener('resize', poster));
    return dispose;
  }

  // ---- no WebGL (or the build failed/stalled): the static hero, beat 1 over the dark page
  if (!gl) {
    html.classList.add('hero-static');
    clearTheme(html);
    html.dataset.theme = 'dark';
    cleanups.push(() => html.classList.remove('hero-static'));
    if (!(await finishPreloader())) { runCleanups(); return null; }
    html.removeAttribute('data-pre');
    lenis?.start();
    ScrollTrigger.refresh();
    return dispose;
  }

  // ---- progress source (scroll) + initial position
  let target = heroProgress(root);
  let pos = target;   // drawn progress
  let vel = 0;        // progress/s
  let snap = true;    // until the intro finishes, follow the scroll exactly (load at any offset / anchor jump)
  const st = ScrollTrigger.create({
    trigger: root, start: 'top top', end: 'bottom bottom',
    onUpdate: (s) => { target = toHero(s.progress); },
    onRefresh: (s) => { target = toHero(s.progress); if (snap) pos = target; },
  });
  target = toHero(st.progress); pos = target;
  cleanups.push(() => st.kill());

  // ---- end gate: scrolling may not carry the page out of the hero until the playhead has landed on the final shot.
  // Wheel/touch input past the end is swallowed while the story is still playing; a wheel delta that already overshot
  // is pulled back to the end. Only applies right after user input, so nav-link jumps are never held.
  const finished = () => pos >= 0.999;
  let lastInput = -1e9;
  if (lenis) {
    const prevVS = lenis.options.virtualScroll;
    lenis.options.virtualScroll = (d) => {
      lastInput = performance.now();
      const y = lenis.animatedScroll;
      if (d.deltaY > 0 && !finished() && y >= st.end - 2 && y <= st.end + 2) {
        if (d.event.cancelable) d.event.preventDefault();
        return false;
      }
      return typeof prevVS === 'function' ? prevVS(d) : true;
    };
    cleanups.push(() => { lenis.options.virtualScroll = prevVS; });
  }
  const holdAtEnd = () => {
    if (!lenis || finished() || performance.now() - lastInput > 600) return;
    const y = lenis.animatedScroll, end = st.end;
    if (y > end + innerHeight * 0.5) return; // already well past (a jump), leave it
    if (y > end + 0.5) lenis.scrollTo(end, { immediate: true, force: true });
    else if (lenis.targetScroll > end) lenis.scrollTo(end, { force: true });
  };

  window.addEventListener('resize', size);
  cleanups.push(() => window.removeEventListener('resize', size));

  // ---- hero text
  let titleSplit: SplitText | null = null;
  if (title) {
    titleSplit = SplitText.create(title, { type: 'chars', charsClass: 'char' });
    gsap.set(titleSplit.chars, { yPercent: 120, opacity: 0 });
    title.style.overflow = 'hidden';
    cleanups.push(() => { titleSplit?.revert(); title.style.overflow = ''; });
  }
  if (role) {
    gsap.set(role, { opacity: 0, y: 20 });
    cleanups.push(() => { gsap.killTweensOf(role); gsap.set(role, { clearProps: 'opacity,transform' }); });
  }

  // ---- pointer: -1..1 (x right, y down), low-passed in the loop
  const ptr = { x: 0, y: 0 }, ptrT = { x: 0, y: 0 };
  let visible = true;
  const onMove = (e: PointerEvent) => { ptrT.x = (e.clientX / innerWidth) * 2 - 1; ptrT.y = (e.clientY / innerHeight) * 2 - 1; };
  window.addEventListener('pointermove', onMove, { passive: true });
  cleanups.push(() => window.removeEventListener('pointermove', onMove));

  html.classList.add('hero-live');
  cleanups.push(() => { html.classList.remove('hero-live'); clearTheme(html); });
  if (logo) cleanups.push(() => { logo.style.opacity = ''; logo.style.visibility = ''; logo.style.transform = ''; logo.style.transformOrigin = ''; });

  // ---- UI driven by the same damped progress as the picture. DOM is written only when a (quantised) value changed.
  const nb = beats.length;
  const bV = new Int32Array(nb).fill(-1), bY = new Int32Array(nb).fill(1 << 30);
  let lastLogoT = -1;
  const applyUI = (p: number) => {
    setThemeProgress(p, html);
    for (let i = 0; i < nb; i++) {
      const b = beats[i];
      const be = BEATS[i] ?? [0, 1];
      const tin = i === 0 ? 1 : smooth((p - (be[0] + 0.004)) / FADE);
      const tout = i === BEATS.length - 1 ? 0 : smooth((p - (be[1] - FADE - 0.004)) / FADE);
      const v = tin * (1 - tout);
      const y = (1 - tin) * 38 - tout * 38;
      if (v < 0.003) {
        if (bV[i] !== -2) { b.style.visibility = 'hidden'; b.style.opacity = '0'; bV[i] = -2; bY[i] = 1 << 30; }
        continue;
      }
      const qv = Math.round(v * 1000), qy = Math.round(y * 10);
      if (qv === bV[i] && qy === bY[i]) continue;
      bV[i] = qv; bY[i] = qy;
      b.style.visibility = 'visible';
      b.style.opacity = (qv / 1000).toFixed(3);
      b.style.transform = `translate3d(0,${(qy / 10).toFixed(1)}px,0)`;
      b.style.filter = v > 0.995 ? '' : `blur(${((1 - v) * 9).toFixed(2)}px)`;
    }
    if (logo) {
      const t = smooth((p - 0.94) / 0.06);
      const qt = Math.round(t * 1000);
      if (qt === lastLogoT) return;
      lastLogoT = qt;
      logo.style.transformOrigin = 'left center';
      logo.style.opacity = t.toFixed(3);
      logo.style.visibility = t < 0.003 ? 'hidden' : 'visible';
      logo.style.transform = `scale(${(2.4 - 1.4 * t).toFixed(3)})`;
    }
  };

  // ---- dev instrumentation
  const dev = import.meta.env.DEV ? makeDev() : null;
  if (import.meta.env.DEV && dev) {
    (window as any).__hero = {
      get p() { return pos; }, get target() { return target; }, get speed() { return Math.abs(vel); }, gl,
      stats: {
        get maxFrameMs() { return dev.max; }, get p95FrameMs() { return dev.p95(); }, get ticksOver20ms() { return dev.over20; },
        get ticks() { return dev.n; }, reset() { dev.reset(); },
      },
    };
    cleanups.push(() => { delete (window as any).__hero; });
  }

  // ---- loop: render every tick while the hero is on screen (the scene has idle motion)
  const io = new IntersectionObserver(([en]) => { visible = en.isIntersecting; });
  io.observe(root);
  cleanups.push(() => io.disconnect());
  const t0 = performance.now();
  let last = t0, lastUIp = -1;
  const tick = () => {
    const now = performance.now();
    const raw = now - last;
    last = now;
    const dt = Math.min(MAX_DT, Math.max(0.0005, raw / 1000));
    if (import.meta.env.DEV && dev) {
      dev.iv[dev.n % RING] = raw; dev.n++;
      if (raw > dev.max) dev.max = raw;
      if (raw > 20) dev.over20++;
    }
    if (!visible) {
      // offscreen: no drawing, but keep theme/logo/captions correct for wherever we are
      pos = target; vel = 0;
      if (pos !== lastUIp) { lastUIp = pos; heroState.progress = pos; applyUI(pos); }
      return;
    }

    // ---- playhead: one critically damped spring toward the scroll target (exact solution, so frame-rate independent)
    if (snap) { pos = target; vel = 0; }
    else {
      const dest = target;
      const e = Math.exp(-OMEGA * dt);
      const c = pos - dest, t = (vel + OMEGA * c) * dt;
      let np = dest + (c + t) * e, nv = (vel - OMEGA * t) * e;
      if ((dest - pos > 0) === (np > dest) && Math.abs(dest - pos) > 1e-9) { np = dest; nv = 0; } // crossed the destination
      if (Math.abs(np - dest) < 1e-5 && Math.abs(nv) < 1e-4) { np = dest; nv = 0; }
      pos = np; vel = nv;
    }
    if (pos < 0) { pos = 0; vel = 0; } else if (pos > 1) { pos = 1; vel = 0; }
    heroState.progress = pos;
    if (pos !== lastUIp) { lastUIp = pos; applyUI(pos); }
    holdAtEnd();

    const k = 1 - Math.exp(-dt * POINTER_RATE);
    ptr.x += (ptrT.x - ptr.x) * k; ptr.y += (ptrT.y - ptr.y) * k;
    gl.render(pos, (now - t0) / 1000, ptr);
  };
  gsap.ticker.add(tick);
  cleanups.push(() => gsap.ticker.remove(tick));
  applyUI(pos);
  gl.render(pos, 0, ptr); // first frame under the preloader, so the iris opens onto the scene

  // ---- preloader resolve, then the intro
  if (!(await finishPreloader())) { runCleanups(); return null; }
  html.removeAttribute('data-pre');
  lenis?.start();
  snap = false; // from here on the playhead is damped
  const tl = gsap.timeline({ delay: 0.1 });
  if (titleSplit) tl.to(titleSplit.chars, { yPercent: 0, opacity: 1, duration: 1.1, ease: 'power4.out', stagger: 0.035 }, 0);
  if (role) tl.to(role, { opacity: 1, y: 0, duration: 0.9, ease: 'power3.out' }, 0.5);
  cleanups.push(() => tl.kill());
  ScrollTrigger.refresh();

  return dispose;
}
