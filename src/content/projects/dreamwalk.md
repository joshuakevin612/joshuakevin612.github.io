---
title: Dreamwalk
summary: "A séance for abandoned code: paste a dead GitHub repo and a sorcerer offers six fates for it."
year: 2026
role: "Solo developer"
stack: ["React", "TypeScript", "Vite", "Vercel Functions", "Groq", "zod", "fast-check", "Blender", "Python", "Kiro"]
cover: ./dreamwalk-hero.webp
shot: ./dreamwalk.webp
live: "https://dreamwalk-murex.vercel.app"
repo: "https://github.com/joshuakevin612/dreamwalk"
order: 15
---

Dreamwalk is an entry for Kiroween 2026 (Resurrection category). Paste the URL of a public GitHub repo, and a robed sorcerer wakes in a candlelit chamber behind a green spell circle split into six fates: Revive, Modernize, Rewrite, Salvage, Reincarnate and Bury.

## The problem

GitHub is full of repos that just stopped: no handoff, only a last commit and a growing pile of issues. Most are not worth reviving as they are, but nearly all hold something worth keeping. The question is what should happen to them now, answered honestly rather than with invented numbers.

## The approach

Facts and story are kept strictly apart. `/api/analyze` pulls the repo's facts from the GitHub REST API with no AI involved: days since the last commit, stars, the last commit message, whether it is archived. A pure, property-tested function turns those into a death score from 0 to 100 with a verdict (Stirring, Fading, Dead or Long dead).

Only the narrative comes from a language model. Hovering a wedge shows a one-line teaser for that fate, and clicking it shows the full vision: an opening, ordered steps, risks and effort, exportable as markdown. The model's output follows a JSON schema validated with zod, a guard retries the call if the text contains numbers that are not in the repo data, and the target repo's README is treated as untrusted data. Keys stay on the server, and without an LLM key the app falls back to built-in sample text so it never dead-ends.

## The chamber

The room was rendered in Blender with a camera that matches the app's perspective math. Each light source (moon, candle ring, circle glow, runes) is its own plate, and the browser adds them back together every frame with live strengths, so the moon dims behind clouds, candles flicker and the room brightens as you approach the circle, without a 3D engine at runtime. The sorcerer is a set of full-body cutouts graded and keyed by a Python pipeline around one shared body mask, so only the head changes as he turns toward the wedge you hover.

## Built with Kiro

The wedge math and the death score were written by Kiro from specs, with property-based tests in fast-check. One of those properties failed in about half its runs; the bug was in a test helper that rotated the wrong way in screen coordinates, and the fix was written back into the spec. Steering docs, both specs, a scoped custom agent and test hooks are committed in the repo's `.kiro/` folder. Arrow keys move between wedges, wedges can be tapped on mobile, and reduced motion is honoured.
