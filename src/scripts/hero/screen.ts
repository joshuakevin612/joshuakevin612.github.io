/** The monitor's login screen: a 2D canvas uploaded as a CanvasTexture. Everything it shows is a function of hero
 *  progress p (plus the caret blink, which uses time). The canvas is redrawn only when the quantised state changes,
 *  so most frames cost nothing here. */
import * as THREE from 'three';
import {
  KEY_EVENTS, USERNAME, ENTER_AT, LOAD_A, LOAD_B, SCREEN_BLACK_A, SCREEN_BLACK_B, WAKE_A, WAKE_B,
  countTyped, lin, smooth,
} from './timeline';

const W = 1280, H = 800;               // design space (16:10, the screen's aspect)
const BG = '#0B0B0C', PANEL = '#161618', FIELD = '#1B1B1E', LINE = '#2C2C30';
const BONE = '#ECE8DF', DIM = '#8A867E', ACCENT = '#FF4A1C';
const DISPLAY = "'Bricolage Grotesque Variable', 'Helvetica Neue', Arial, sans-serif";
const MONO = "'DM Mono', ui-monospace, Consolas, monospace";

const N_USER = USERNAME.length;                 // events 0..5 type the username
const TAB_I = N_USER;                           // event 6 is Tab
const PASS_FROM = N_USER + 1;                   // events 7..10 type the password
const ENTER_I = KEY_EVENTS.length - 1;
const TAB_AT = KEY_EVENTS[TAB_I].at;

export interface LoginScreen {
  texture: THREE.CanvasTexture;
  /** update for progress p; returns true when the canvas was redrawn */
  update(p: number, time: number): boolean;
  /** 0..1 how much light the screen gives off (woken and not yet faded to black) */
  glow(p: number): number;
  dispose(): void;
}

/** call after the site fonts have loaded */
export function createLoginScreen(lite: boolean): LoginScreen {
  const scale = lite ? 0.8 : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * scale); canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;

  // the wallpaper: dark dunes with a vermilion sun behind them, painted once and copied in on every redraw
  const paper = document.createElement('canvas'); paper.width = canvas.width; paper.height = canvas.height;
  {
    const g = paper.getContext('2d')!; g.scale(scale, scale);
    const sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#17161C'); sky.addColorStop(0.45, '#4A2A2A'); sky.addColorStop(0.68, '#C4532C'); sky.addColorStop(0.8, '#F2A267');
    g.fillStyle = sky; g.fillRect(0, 0, W, H);
    const halo = g.createRadialGradient(905, 470, 20, 905, 470, 430);
    halo.addColorStop(0, 'rgba(255,190,130,.85)'); halo.addColorStop(0.28, 'rgba(255,110,50,.4)'); halo.addColorStop(1, 'rgba(255,90,40,0)');
    g.fillStyle = halo; g.fillRect(0, 0, W, H);
    g.fillStyle = '#FFD9B0'; g.beginPath(); g.arc(905, 470, 74, 0, Math.PI * 2); g.fill();
    const dunes: Array<[number, number, number, string, string]> = [
      [505, 34, 0.4, '#B5492A', '#6E2B1E'], [565, 48, 2.1, '#7E3120', '#3E1A17'], [640, 44, 4.0, '#4B1F1A', '#1E1012'], [715, 36, 5.6, '#25130F', '#0D0B0C'],
    ];
    for (const [y, amp, ph, top, low] of dunes) {
      const f = g.createLinearGradient(0, y - amp, 0, y + 170); f.addColorStop(0, top); f.addColorStop(1, low);
      g.fillStyle = f; g.beginPath(); g.moveTo(0, H);
      for (let x = 0; x <= W; x += 8) g.lineTo(x, y + Math.sin(x * 0.0042 + ph) * amp + Math.sin(x * 0.0113 + ph * 2.3) * amp * 0.28);
      g.lineTo(W, H); g.fill();
    }
  }

  // quantised state (NaN forces the first draw)
  const s = { user: NaN, pass: NaN, focus: NaN, caret: NaN, btn: NaN, view: NaN, bar: NaN, cover: NaN };

  const rr = (x: number, y: number, w: number, h: number, r: number) => {
    ctx.beginPath(); ctx.roundRect(x, y, w, h, r);
  };

  const CX = W / 2, COL = 470, COL_X = CX - COL / 2;
  const FIELD_H = 68;
  const USER_Y = 376, PASS_Y = 494, BTN_Y = 600;

  function field(y: number, label: string, focused: boolean) {
    ctx.font = `500 15px ${MONO}`; ctx.fillStyle = focused ? BONE : DIM; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(label, COL_X + 2, y - 14);
    rr(COL_X, y, COL, FIELD_H, 12); ctx.fillStyle = FIELD; ctx.fill();
    ctx.lineWidth = focused ? 2.5 : 1.5; ctx.strokeStyle = focused ? ACCENT : LINE; ctx.stroke();
  }

  function draw() {
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.drawImage(paper, 0, 0, W, H);
    const view = s.view / 16;                    // 0 login, 1 welcome
    if (view < 1) {
      ctx.globalAlpha = 1 - view;
      // the sign-in card
      rr(COL_X - 56, 96, COL + 112, 632, 30); ctx.fillStyle = 'rgba(14,13,15,.84)'; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(255,255,255,.12)'; ctx.stroke();
      // status bar
      ctx.font = `500 17px ${MONO}`; ctx.fillStyle = BONE; ctx.textBaseline = 'middle';
      ctx.textAlign = 'left'; ctx.fillText('JK-OS', 44, 44);
      ctx.textAlign = 'right'; ctx.fillText('21:47', W - 44, 44);
      // avatar
      ctx.beginPath(); ctx.arc(CX, 196, 62, 0, Math.PI * 2); ctx.fillStyle = PANEL; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = LINE; ctx.stroke();
      ctx.font = `700 50px ${DISPLAY}`; ctx.fillStyle = BONE; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('JK', CX, 199);
      ctx.font = `600 32px ${DISPLAY}`; ctx.fillText('Joshua Kevin', CX, 296);

      const fUser = s.focus === 0, fPass = s.focus === 1;
      field(USER_Y, 'USERNAME', fUser);
      field(PASS_Y, 'PASSWORD', fPass);
      // username text
      const name = USERNAME.slice(0, s.user);
      ctx.font = `500 34px ${DISPLAY}`; ctx.fillStyle = BONE; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      const tx = COL_X + 22, uy = USER_Y + FIELD_H / 2 + 1;
      ctx.fillText(name, tx, uy);
      let caretX = tx + ctx.measureText(name).width + 3;
      // password dots
      const py = PASS_Y + FIELD_H / 2;
      for (let i = 0; i < s.pass; i++) { ctx.beginPath(); ctx.arc(tx + 9 + i * 28, py, 8, 0, Math.PI * 2); ctx.fill(); }
      if (fPass) caretX = tx + (s.pass > 0 ? s.pass * 28 + 2 : 0);
      if (s.caret && (fUser || fPass)) {
        ctx.fillStyle = ACCENT; ctx.fillRect(caretX, (fUser ? uy : py) - 19, 3, 38);
      }
      // button
      rr(COL_X, BTN_Y, COL, FIELD_H, 12);
      ctx.fillStyle = s.btn ? ACCENT : '#2E2D31'; ctx.fill();
      ctx.font = `600 26px ${DISPLAY}`; ctx.textAlign = 'center';
      ctx.fillStyle = s.btn ? BG : DIM;
      ctx.fillText(s.btn ? 'Signing in…' : 'Sign in', CX, BTN_Y + FIELD_H / 2 + 1);
      ctx.font = `500 15px ${MONO}`; ctx.fillStyle = DIM;
      ctx.fillText('PRESS ENTER ↵', CX, BTN_Y + FIELD_H + 46);
    }
    if (view > 0) {
      ctx.globalAlpha = view * 0.8; ctx.fillStyle = '#0E0D0F'; ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = view;
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = BONE;
      ctx.font = `600 62px ${DISPLAY}`;
      ctx.fillText('Welcome back,', CX, 346);
      ctx.fillText('joshua', CX, 420);
      const bw = 400, bx = CX - bw / 2, by = 500, f = s.bar / 200;
      rr(bx, by, bw, 8, 4); ctx.fillStyle = LINE; ctx.fill();
      if (f > 0) { rr(bx, by, Math.max(8, bw * f), 8, 4); ctx.fillStyle = ACCENT; ctx.fill(); }
      ctx.font = `500 16px ${MONO}`; ctx.fillStyle = DIM; ctx.textBaseline = 'top';
      ctx.textAlign = 'left'; ctx.fillText('LOADING WORKSPACE', bx, by + 26);
      ctx.textAlign = 'right'; ctx.fillStyle = BONE; ctx.fillText(`${Math.round(f * 100)}%`, bx + bw, by + 26);
    }
    ctx.globalAlpha = 1;
    if (s.cover > 0) {
      ctx.globalAlpha = s.cover / 40; ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
    }
  }

  function glow(p: number) {
    return smooth(lin(p, WAKE_A, WAKE_B)) * (1 - lin(p, SCREEN_BLACK_A, SCREEN_BLACK_B));
  }

  function update(p: number, time: number) {
    const user = countTyped(p, 0, N_USER);
    const pass = countTyped(p, PASS_FROM, ENTER_I);
    const entered = p >= ENTER_AT + 0.001;
    const focus = entered ? 2 : p >= TAB_AT + 0.001 ? 1 : 0;
    // the caret is solid while keys are going in and blinks otherwise
    let last = -1;
    for (let i = 0; i < KEY_EVENTS.length; i++) if (p >= KEY_EVENTS[i].at) last = KEY_EVENTS[i].at;
    const typing = last >= 0 && p - last < 0.012 && p >= KEY_EVENTS[0].at;
    const caret = typing ? 1 : (Math.floor(time / 0.53) % 2 === 0 ? 1 : 0);
    const view = Math.round(smooth(lin(p, LOAD_A - 0.014, LOAD_A)) * 16);
    const bar = Math.round(smooth(lin(p, LOAD_A + 0.004, LOAD_B - 0.006)) * 200);
    const cover = Math.round(Math.max(1 - smooth(lin(p, WAKE_A, WAKE_B)), lin(p, SCREEN_BLACK_A, SCREEN_BLACK_B)) * 40);
    const btn = entered ? 1 : 0;
    // nothing but the cover is visible when fully covered, so ignore the rest then
    const vis = cover < 40;
    const caretQ = vis && view < 16 && focus < 2 ? caret : 0;
    if (s.cover === cover && (!vis || (s.user === user && s.pass === pass && s.focus === focus && s.caret === caretQ
      && s.btn === btn && s.view === view && s.bar === bar))) return false;
    s.user = user; s.pass = pass; s.focus = focus; s.caret = caretQ; s.btn = btn; s.view = view; s.bar = bar; s.cover = cover;
    draw();
    texture.needsUpdate = true;
    return true;
  }

  return {
    texture, update, glow,
    dispose() { texture.dispose(); canvas.width = canvas.height = 0; },
  };
}
