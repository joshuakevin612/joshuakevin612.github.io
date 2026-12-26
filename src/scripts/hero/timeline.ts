/** The hero's whole story as functions of one number: hero progress p (0..1).
 *  Everything visible (camera, key presses, the login screen, the burst, the rain) is a pure function of p, plus a few
 *  idle motions driven by time, so scrubbing backwards and forwards always shows the same picture.
 *
 *  Beats:
 *   0.00–0.10  desk at dusk, wide; the room turns to night and the monitor wakes (theme flips light -> dark)
 *   0.10–0.20  camera glides in behind the keyboard
 *   0.20–0.40  typing: username "joshua", Tab, password "meow" (shown as dots)
 *   0.39–0.41  Enter
 *   0.41–0.56  "Welcome" + loading bar while the camera pushes into the screen
 *   0.56–0.57  through the glass into the void
 *   0.57–0.67  the vermilion JK keycap, the branding beat
 *   0.67–0.80  particle burst: the keycap shatters, swirls round the pointer, rises away
 *   0.78–0.95  keycap rain: keys fall and settle into the letters J K
 *   0.95–1.00  the final shot, still drifting
 *   1.00–1+OUT the way out: the letters lift off into the stars while the next section scrolls up over them
 */

// ------------------------------------------------------------------ scroll lengths, in screens (global.css .hero height = STORY + 1 + 1)
export const STORY_SCREENS = 3;
/** the way out is exactly one more screen of scrolling, in units of hero progress */
export const OUT = 1 / STORY_SCREENS;

export const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
export const smooth = (x: number) => { x = clamp01(x); return x * x * (3 - 2 * x); };
export const smoother = (x: number) => { x = clamp01(x); return x * x * x * (x * (x * 6 - 15) + 10); };
export const lin = (p: number, a: number, b: number) => clamp01((p - a) / (b - a));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;

// ------------------------------------------------------------------ captions [start, end] in hero progress
// beat 1 = name over the desk, 2 = JK branding, 3 = burst, 4 = rain, 5 = final hold. The typing has none so the screen reads.
export const BEATS: Array<[number, number]> = [[0, 0.12], [0.585, 0.67], [0.69, 0.79], [0.8, 0.915], [0.93, 1]];

// ------------------------------------------------------------------ theme (light page -> dark page as the room goes dark)
export const THEME_A = 0.05, THEME_B = 0.09;
export const NIGHT_A = 0.03, NIGHT_B = 0.1;   // room lighting day -> night
export const WAKE_A = 0.085, WAKE_B = 0.115;  // monitor wakes up

// ------------------------------------------------------------------ typing
export type KeyEvent = { key: string; at: number };
const typed = (word: string, start: number, step: number) => [...word].map((c, i) => ({ key: c, at: start + i * step }));
export const USERNAME = 'joshua';
export const PASSWORD = 'meow';
export const KEY_EVENTS: KeyEvent[] = [
  ...typed(USERNAME, 0.205, 0.0165),
  { key: 'Tab', at: 0.31 },
  ...typed(PASSWORD, 0.33, 0.0145),
  { key: 'Enter', at: 0.395 },
];
export const ENTER_AT = 0.395;
export const LOAD_A = 0.415, LOAD_B = 0.535;   // loading bar
export const SCREEN_BLACK_A = 0.535, SCREEN_BLACK_B = 0.553;
export const CROSS = 0.565;                     // the camera passes through the screen glass here

/** 0..1 key travel for a key pressed at `at`: a quick press, a short hold, a slightly slower release. */
export function pressCurve(p: number, at: number) {
  const d = p - at;
  if (d < -0.0035 || d > 0.0115) return 0;
  if (d < 0) return smooth((d + 0.0035) / 0.0035);
  if (d < 0.004) return 1;
  return 1 - smooth((d - 0.004) / 0.0075);
}
export const countTyped = (p: number, from: number, to: number) => {
  let n = 0;
  for (let i = from; i < to; i++) if (p >= KEY_EVENTS[i].at + 0.001) n++;
  return n;
};

// ------------------------------------------------------------------ the JK brand stage (beyond the screen)
export const BRAND = { x: 0, y: 0, z: -150 };        // floor centre of the brand stage
export const HERO_KEY_Y = 30;                         // the big keycap floats this high above that floor
export const BURST_A = 0.67, BURST_B = 0.8;
export const RAIN_A = 0.75, RAIN_B = 0.95;

// ------------------------------------------------------------------ camera keyframes
export type CamKey = { t: number; pos: [number, number, number]; look: [number, number, number]; fov: number; cover?: number };
/** fov is vertical at 16:9. `cover` is the scene width (world units at the look point) that must stay in frame on
 *  narrow/portrait screens; hero.ts widens the fov for that, within a cap. Keys 'dive1'/'dive2' are filled per aspect. */
export const SCREEN = { x: 0, y: 27, z: -24, w: 56, h: 35 };
const B = BRAND;
const K = (t: number, pos: [number, number, number], look: [number, number, number], fov: number, cover?: number): CamKey => ({ t, pos, look, fov, cover });
export function cameraKeys(diveNear: number): CamKey[] {
  const S = SCREEN;
  return [
    K(0, [88, 62, 150], [2, 15, -12], 34, 120),
    K(0.09, [76, 57, 138], [2, 16, -12], 34, 120),
    K(0.2, [10, 47, 80], [0, 19, -8], 39, 66),
    K(0.3, [2, 45, 75], [0, 19.5, -8], 39, 66),
    K(0.4, [-5, 42, 69], [0, 21, -9], 39, 66),
    // the dive: framed on the screen, then the screen overfills the view before it goes black (diveNear = exact fill)
    K(0.455, [0, S.y, S.z + diveNear * 1.55], [0, S.y, S.z], 40),
    K(0.53, [0, S.y, S.z + diveNear * 0.9], [0, S.y, S.z], 40),
    K(0.553, [0, S.y, S.z + diveNear * 0.35], [0, S.y, S.z], 40),
    K(CROSS, [0, S.y, S.z - 0.6], [0, S.y - 1, S.z - 60], 40),
    K(0.6, [0, B.y + HERO_KEY_Y + 2, B.z + 52], [0, B.y + HERO_KEY_Y, B.z], 40, 60),
    K(0.665, [30, B.y + HERO_KEY_Y + 12, B.z + 42], [0, B.y + HERO_KEY_Y, B.z], 40, 60),
    K(0.78, [34, B.y + HERO_KEY_Y + 26, B.z + 70], [0, B.y + HERO_KEY_Y - 4, B.z], 42, 110),
    K(0.9, [4, B.y + 100, B.z + 76], [0, B.y, B.z + 1], 40, 108),
    K(1, [0, B.y + 106, B.z + 84], [0, B.y, B.z + 5], 40, 114),
    K(1 + OUT * 0.5, [0, B.y + 124, B.z + 128], [0, B.y + 4, B.z + 42], 42, 124),
    K(1 + OUT, [0, B.y + 150, B.z + 190], [0, B.y + 12, B.z + 96], 44, 140),
  ];
}

// ------------------------------------------------------------------ J K glyphs for the keycap rain (row 0 = far)
export const GLYPH_J = ['.####', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'];
export const GLYPH_K = ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'];

/** deterministic random, so the rain and the burst look the same on every visit */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
