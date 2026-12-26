# CLAUDE.md

## What this is

Joshua Kevin's developer portfolio: a static Astro 7 site whose hero is a live, real-time Three.js scene scrubbed by scroll (a sunlit desk that turns to night, a login typed on the keyboard, a dive through the monitor into a void where the vermilion JK keycap bursts and rains back as the letters J K), followed by an interactive WebGL project carousel. Motion is the product; treat smoothness and visual polish as requirements, not extras.

## Commands

```bash
npm run dev          # Astro dev server, http://localhost:4321/ (also .claude/launch.json "dev")
npm run build        # static build to dist/; content schema and .astro errors surface here
npx tsc --noEmit     # type-checks src/scripts (the build does not)
npm run preview      # serve dist/
npm run covers       # abstract placeholder cover for any project that has none; never overwrites an existing image
```

There are no tests and no linter. Verify changes with `npm run build` plus a look in the browser at phone, tablet and desktop widths.

- `npx tsc --noEmit` currently reports one known error in `work.ts` (the raycast `meshes.indexOf(h.object as THREE.Mesh)` cast); anything else is new.
- The dev server caches the content collection. After adding, removing or reordering project files, restart it before trusting what the carousel shows.
- Everything animated runs off `requestAnimationFrame` (the hero on the GSAP ticker). A hidden or background tab throttles it, so screenshots from a preview pane that is not on screen show half-finished transitions and a stuck preloader; that is not a bug in the site.

## Architecture

### The hero (`src/scripts/hero.ts` + `src/scripts/hero/`)

One number drives the whole story: hero progress `x`. 0..1 is the story (`p`), 1..1+`OUT` the way out, while the next section scrolls up over the final shot. Everything visible is a pure function of `x`, plus a few idle motions on time (bob, caret blink, pointer sway), so scrubbing backwards and forwards always shows the same picture. Never add state that accumulates across frames.

- `hero/timeline.ts` is the single source of the story: beat boundaries, `BEATS` (caption windows), `THEME_A`/`THEME_B`, `NIGHT_*`/`WAKE_*`, `KEY_EVENTS`, `ENTER_AT`, `LOAD_*`, `SCREEN_BLACK_*`, `CROSS`, `BURST_*`, `RAIN_*`, the camera keyframes (`cameraKeys`), the J/K glyph grids and a seeded `rng` (burst and rain look the same on every visit). Retime the story there, not in `scene.ts`/`screen.ts`/`hero.ts`, and keep its header comment in sync.
- Beats, in order (exact ranges in the header of `timeline.ts`):
  1. Desk at dusk, wide; the room turns to night and the monitor wakes. The page theme flips light to dark here.
  2. Camera glides in behind the keyboard.
  3. Typing from `KEY_EVENTS`: username `USERNAME` ("joshua"), Tab, password `PASSWORD` ("meow", shown as dots). No caption, so the screen reads.
  4. Enter.
  5. "Welcome" and a loading bar while the camera pushes into the screen, which then fades to black.
  6. At `CROSS` the camera passes through the glass into the void; the room is hidden.
  7. The vermilion JK keycap (the branding beat).
  8. Particle burst: the keycap shatters, swirls round the pointer, rises away.
  9. Keycap rain: keys fall and settle into the letters J K.
  10. The final shot, still drifting.
  11. Way out (`x` > 1): the letters lift off into the stars and the canvas fades to the page's own sky, while `.intro` (negative top margin in `global.css`) scrolls up over it. There is no dwell and no gate: the picture must never be still while the page scrolls, or the other way round.
- `hero/scene.ts`: `createHeroGL(canvas, { lite, onStep })` resolves to `HeroGL { render(x, time, pointer), resize(w, h, dpr), dispose() }`. The keyboard, the void, the keycaps, the burst and the stars are procedural; the desk is loaded by `desk.ts`. The build reports `onStep(fraction, label)` for the preloader. The room and the brand stage live in one scene; `setRoom` toggles them by `visible` as the camera crosses the screen plane and swaps the reflection environment. Handles WebGL context loss/restore.
- `hero/desk.ts`: loads `public/hero/desk.bin` and the lightmaps, and patches `MeshStandardMaterial` (`bake()`) so its diffuse light is a blend of three path-traced bakes: window (`day`), lamp and monitor (`screen`). `updateRoom` in `scene.ts` sets the weights. Live lights only add highlights in the room; there are no live shadows there. Glossy surfaces mirror the monitor by tracing one reflected ray to the screen plane.
- `hero/post.ts`: HDR target with MSAA, bloom, ACES tone mapping, vignette, grain. Skipped in lite mode.
- `scripts/desk/`: how those files are made, all our own work. `textures.py` (numpy, Pillow) makes the oak, felt, plaster and grain; `desk.py` (Blender 5+, Cycles) models the desk, exports `desk.bin` and bakes the light into `scripts/desk/out` (git-ignored); `pack.py` denoises and writes the webp lightmaps. After changing the model or lights: `blender -b --factory-startup -P scripts/desk/desk.py -- 512 bake scripts/desk/out`, then `python scripts/desk/pack.py`. `SCREEN`, the keycap shape, `KB_POS`/`KB_CASE` and `LIGHT_MAX` exist on both sides and must match.
- `hero/screen.ts`: the monitor's login UI, a 2D canvas uploaded as a `CanvasTexture`, a function of `p` (and the caret blink).
- `hero.ts` owns everything round the scene: scroll to `x`; one critically damped spring playhead (`PLAYHEAD_T95`, exact solution so frame-rate independent) with a speed limit (`MAX_SPEED`, the same idea as GoMoto and Untl: a spun wheel plays the story briskly instead of tearing through it; it opens up when the page is far ahead, e.g. nav links and flung touch scrolls); the Lenis `virtualScroll` hook that fades wheel input as the page gets up to `LEAD` ahead of the picture, so the two stay together without ever hitting a wall; captions from `BEATS`; the theme blend; the nav logo grow-in; the preloader; the fallbacks; and lowering the pixel ratio in steps on a machine that cannot keep up. Captions, theme and logo are driven by the same damped progress as the picture, and DOM is written only when a quantised value changes. Dev builds expose `window.__hero` (`p`, `target`, `speed`, `storyPx`, `jump()`, `quality`, `gl`, `stats`). A reload always starts at the top (`main.ts` and an inline head script override Astro's scroll restore).

Performance rules (the bar is "as smooth as oryzo.ai"; a hitch mid-scroll is a bug):

- `render()` allocates nothing: reuse scratch vectors/colours, typed arrays, preallocated instance buffers.
- Nothing is added to or removed from the scene after the build, and no light is added/removed and no `castShadow`/`receiveShadow` flag is toggled at runtime (each forces a shader recompile). Hide things with `visible`, fade with intensity/uniforms.
- Everything is compiled and uploaded during the preloader: `renderer.initTexture` on every texture, `compileAsync` with every object visible, then a warm-up render (shadow-depth programs are created on first draw). Anything new must be in that path.
- The screen canvas is redrawn only when its quantised state changes; instance matrices/attributes are updated only for what actually moved (pressed keys, rain while it changes).
- Lite mode (`isLite`: touch/coarse pointer or `deviceMemory` <= 4) lowers pixel ratio, disables antialias and shadows, and cuts particle/star counts. Keep new costs scalable by `lite`.

Colour contracts:

- The page's dark `--bg` (`#0B0B0C`) is laid under the picture in `post.ts` (`uFloor`) after tone mapping, so black in the scene is exactly the page's black. In lite mode it is `scene.background`. Change both if the token changes (the token sets are mirrored in `hero.ts` and `scene.ts`).
- The screen's final black and the void behind it are exactly `#0B0B0C`, the dark `--bg`, so the dive and the hand-off to the dark page are seamless.

The page's light-to-dark theme change is tied to the same timeline: `hero.ts` interpolates the theme CSS variables across `THEME_A`..`THEME_B` and flips `data-theme` at the midpoint, matching the room going dark (kept short: mid-blend text is hard to read).

`prefers-reduced-motion` disables Lenis and scrubbing and renders `p = 1` once as a static poster (redrawn on resize). With no WebGL, or a scene build that fails or stalls, `html.hero-static` shows a one-screen static hero (beat 1 over the dark page, canvas hidden).

### Client runtime (`src/scripts/`)

`main.ts` is the single entry and owns lifecycle. After every `await`, `init()` checks its `gen` counter and bails if the page was swapped meanwhile. The site uses Astro's `ClientRouter`, so every module must initialise on `astro:page-load` and fully tear down on `astro:before-swap` (ScrollTriggers, Lenis, RAF/ticker loops, Three.js renderers/geometries/materials/textures, listeners via the `disposers` list). A module that leaks breaks back-navigation. `initHero` also tears itself down if a swap arrives while the scene is still building, and disposes a scene that resolves after that.

- `hero.ts` + `hero/`: see above.
- `work.ts`: the "Selected work" stage, a curved, looping Three.js carousel with a synced DOM overlay (title, count, meta, progress bar). A real `<ul>` of project links stays in the DOM for keyboard, no-WebGL and reduced-motion use. See below.
- `open.ts` / `next.ts`: the fill-viewport transition into a project page and the "Next project" footer.

State that depends on scroll (theme, carousel position) is derived from the current scroll offset every frame, not from enter/leave events, so it is correct after reloads mid-page, anchor jumps and back-navigation. Keep new scroll-linked state on that model.

The home preloader is switched on by an inline head script in `Layout.astro` (first load only, so no-JS visitors never get a stuck loading screen). Its 0–100 is the scene build's `onStep` fraction, and its label shows the current step, so the desk is shown only once everything is built, compiled and uploaded; the owner wants it fully loaded first. It never shows 100 early. If no step arrives for `PRELOAD_STALL` or the build passes `PRELOAD_CAP` (both in `hero.ts`), it finishes anyway and the hero falls back to `hero-static`. Its look and exit live in `preloader.ts`: always the dark palette, a 3D starfield canvas, an orbit ring whose vermilion arc is the real progress, then warp streaks and an iris that opens from the centre onto the first rendered frame of the scene (held on screen at least `MIN_SHOWN` so a cached load still plays the intro).

The night sky: `sky.ts` draws (raw WebGL; a 2D canvas stalled the GPU for ~250 ms when first shown, right at the hero handoff) a fixed canvas (`.sky` in `Layout.astro`, `z-index: -1`) behind every dark section, only while `data-theme` is dark and the hero's canvas is not covering the screen (`heroState.out`). Inside the hero, the void's stars are Three.js points in `scene.ts`. Stars are white with faint cool/warm tints and soft glows on the brightest (owner's request, an exception to the no-gradient rule).

### The carousel (`work.ts`)

- **Position** is `scrollPos() + offset`. `scrollPos()` is the page scroll through the pinned stage (0 to N−1, re-read every frame); `offset` is moved by drag/swipe, arrow keys, clicking a side card and the resting snap. `work.ts` never scrolls the page.
- **Looping** is done in the render, not the data: every per-card distance goes through `wrap()` (shortest signed distance round the loop), and indices through `mod()`. Positions are unbounded floats.
- **Two indices on purpose.** Cards, the progress bar and click-to-open use `active`, from the eased position `cur`. The title, count and meta use `titleIdx`, from the un-eased `target`, so they head straight for the destination.
- **Title swaps are coalesced** (`requestTitle` / `hideTitle` / `showTitle`, the `phase` state). A change hides the title once; the new one is built only after the destination has been stable for `SETTLE` ms. Do not go back to swapping on every index change (visible stutter).
- **Layout is anchored to the title's font size** (`resize`). The card stops just above the title, so light covers never sit behind white title text. Long titles are therefore fitted with a `transform: scale` (`fitTitle`), not a font-size change. Portrait viewports get a wide 5:4 card so 16:10 covers are not cropped to a sliver.
- Textures are uploaded with `renderer.initTexture` when they load, so a card's first visible frame does not hitch.
- It must keep working for any project count, including 1 and 2.

### Content

One Markdown file per project in `src/content/projects/`, images beside it. Schema in `src/content.config.ts`, field reference in `README.md`. `order` drives both the carousel order and the wrapping "Next project" chain. `live`/`repo` must be valid URLs.

Each project has up to two 1600×1000 images:

- `cover` → `<slug>-hero.webp`: what the carousel, the "Next project" strip and the OG image use. It is the app's own landing page where one exists, otherwise generated title art (abstract geometry in the site's token colours plus the project name, centred so it survives cropping).
- `shot` → `<slug>.webp`: an in-app screenshot shown on the project page (`[slug].astro` uses `shot ?? cover`). The open transition cross-fades the cover into it, because both carry the same view-transition name.

Which projects get title art instead of a landing-page capture is the owner's decision, not a judgement call: currently Clipfarm, NeuroVasc-X, DevHub, OS Simulators, Marine Debris and anti-sans. Clipfarm deliberately has no `shot` (its real output shows other people's faces). Title art was rendered ad hoc in headless Chrome (no generator in the repo; `npm run covers` makes only title-less placeholders).

There are twenty projects, each written from its GitHub repo under `github.com/joshuakevin612`. Clipfarm lives in `twitch.md`; `os-simulators.md` covers three small repos in one entry and embeds two extra screenshots in its body. Project copy must only claim what the repo backs up. Roles were stated by the owner; projects marked "Solo developer" are ones whose repo has a single contributor.

Project page titles are split by word then character in `main.ts` and shrunk until the longest word fits, so they wrap only between words on narrow screens.

### Scroll length and the About page

How far the visitor scrolls before the contact section is set by two CSS heights in `global.css`: `.hero` (`STORY_SCREENS` + 2 screens; the next section overlaps the last one, so the hero costs four screens of scrolling) and `.work--gl` (one screen plus 30svh per further project, capped at `WORK_SCROLL_CAP` = 5 in `index.astro`; page scroll walks only that many projects, the rest are reached by drag, arrow keys and clicks). The owner had these shortened; do not lengthen them without asking. The hero's beat timing is in progress units, so changing `.hero`'s height rescales the whole story.

The home contact section's "Let's talk" links to `src/pages/about.astro` (bio, stack, email, GitHub, LinkedIn) rather than a `mailto:`. That page reuses the `.proj` article classes, so it gets the project-page title split and nav backing. The bio must only claim what the owner has stated. The phone number was removed from public pages at the owner's request; do not re-add it.

### Design tokens (`src/styles/global.css`)

Light "desk" theme and dark "studio" theme as CSS variables on `<html>`. The only saturated colour anywhere is `--accent` vermilion `#FF4A1C`; it is reserved for interactive/active states, and in the hero for the JK keycap, the Enter key and the glow of pressed keys. No gradients or second accent. The fixed nav is transparent over the home hero and gets a blurred backing bar only on project pages, where long text scrolls beneath it.

## SEO and security

- Sitemap from `@astrojs/sitemap`; `public/robots.txt` points at it.
- JSON-LD: home has `WebSite` and an `ItemList` of projects. `Person`/`ProfilePage` is on About only; the owner does not want a personal "about me" on the home page. Project pages get `SoftwareSourceCode`/`CreativeWork` and `BreadcrumbList`.
- Fonts are self-hosted via `@fontsource`; do not add Google Fonts or other third-party font CDNs. The hero's canvases (login screen, legends) wait for these fonts during the build.
- Content-Security-Policy is a `<meta>` in `Layout.astro` (production builds only; Pages cannot send headers, so no `frame-ancestors`). Inline scripts live in the `SCROLL_JS`/`BOOT_JS` constants and are hashed at build; any new inline `<script>` must go through the same list or the CSP blocks it.
- Optional `PUBLIC_GSC_VERIFICATION` env var fills the Search Console meta tag. Unset means no tag.
- Actions are pinned to full commit SHAs (version in a trailing comment). Dependabot (`.github/dependabot.yml`) proposes weekly npm and action updates.

## Deploy

Deployed by `.github/workflows/deploy.yml` to GitHub Pages on every push to `main`, at `https://joshuakevin612.github.io/`, from the user-site repo `joshuakevin612.github.io`. The site has no base path: never write a root-absolute path (`/projects/...`, `/#work`) and prefix with `import.meta.env.BASE_URL` as the existing links do, so a future base change stays one line. Internal project links end in `/` (enforced by `trailingSlash: 'always'`) so Pages does not redirect mid-transition. CI runs `npm audit --omit=dev --audit-level=high` after `npm ci`, so a high or critical advisory in a runtime dependency fails the deploy.

## Known gaps

- Unverified on real hardware: the live hero's smoothness and build time on a real GPU and on phones (lite mode included), touch swipe, mouse-wheel feel and carousel smoothness (checks so far were emulated viewports in headless Chrome), plus the reduced-motion poster, the `hero-static` fallback and the small-viewport caption layout over the hero.
- `public/og.png` is a capture of the hero's final shot; recapture it when that shot changes.
