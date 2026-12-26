# Joshua Kevin — portfolio

Astro 7 + GSAP (ScrollTrigger, SplitText) + Lenis + Three.js.

## Run

```
npm install
npm run dev        # http://localhost:4321/
npm run build      # static output in dist/
npm run preview
```

The home hero is a live Three.js scene scrubbed by scroll. The desk and its light are made in Blender by `scripts/desk` (see CLAUDE.md); the rest is built at load:
`src/scripts/hero/timeline.ts` holds the story (beats, typing, camera keys), `hero/scene.ts` the scene, `hero/screen.ts`
the monitor's login screen, and `src/scripts/hero.ts` the scroll mapping, captions, theme blend and preloader.
`npm run covers` generates placeholder project covers for projects that have none.

## Adding a project

Create one file: `src/content/projects/<slug>.md` (put the cover image next to it).

| Field | Type | Notes |
| --- | --- | --- |
| title | string | required |
| summary | string | required, one line |
| year | number | required |
| role | string | required |
| stack | string[] | required |
| cover | image path | optional, relative e.g. `./my-app.webp` |
| shot | image path | optional, in-app screenshot shown on the project page; `cover` is then the app's landing page, shown in the carousel |
| live | url | optional |
| repo | url | optional |
| order | number | required, sort order (and "Next project" order, wraps) |

```md
---
title: Orbit
summary: A realtime dashboard for fleet telemetry.
year: 2025
role: Design and development
stack: ["TypeScript", "Astro", "WebGL"]
cover: ./orbit.webp
live: https://orbit.example.com
order: 4
---

Markdown body goes here.
```
