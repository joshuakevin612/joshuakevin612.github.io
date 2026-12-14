---
title: GoMoto
summary: "A motor insurance concept: a scroll-driven 3D Formula 1 landing page and a dashboard for policies and claims."
year: 2026
role: "Solo developer"
stack: ["TypeScript", "React", "Three.js", "React Three Fiber", "Tailwind CSS", "Recharts", "Vite"]
cover: ./gomoto-hero.webp
shot: ./gomoto.webp
repo: "https://github.com/joshuakevin612/GoMoto"
order: 18
---

GoMoto is a front-end concept for motor insurance with a racing theme. It has two halves: a landing page that tells its story with a Formula 1 car as you scroll, and a dashboard for running the book of policies and claims.

## The landing page

Every animation is a pure function of scroll position, so scrolling back plays it in reverse. The car drives in, turns, comes apart into labelled pieces and then falls away into the closing banner. The downloaded model was one mesh split only by paint colour, so a script separates it into named parts such as the front wing, halo and wheels, and compresses it for the web.

## The dashboard

An overview charts premium written against claims paid, with pages for policies, claims, vehicles, customers and reports. Policies and claims can be added, edited and deleted, and the forms check the rules: a claim has to fall inside its policy's dates, and a third-party policy only takes third-party claims.

## Under the hood

There is no backend. The data is generated demo data, not real customers, and changes are saved in the browser's local storage.

The car model is "2026 Redbull RB22" by Tyler_Dave on Sketchfab, licensed CC BY 4.0.
