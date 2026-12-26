---
title: GoMoto
summary: "Car insurance for Indian roads: a scroll-driven night drive, a dashboard for policies and claims, and 3D risk analytics."
year: 2026
role: "Solo developer"
stack: ["TypeScript", "React", "Three.js", "React Three Fiber", "Tailwind CSS", "Vite", "Node.js"]
cover: ./gomoto-hero.webp
shot: ./gomoto.webp
live: "https://joshuakevin612.github.io/GoMoto/"
repo: "https://github.com/joshuakevin612/GoMoto"
order: 18
---

GoMoto is a front-end concept for car insurance in India, covering only cars from Indian makers. It has three parts: a landing page that tells its story as one night drive, a dashboard for running the book, and an analytics section that shows what each kind of driver, car and state costs to cover.

## The landing page

You scroll a Scorpio-N through street lamps, monsoon rain, fog and into dawn. Every movement is a pure function of scroll position, so scrolling back plays it in reverse. Partway through the car comes apart, and each piece is labelled with how often it turns up in a claim.

## The analytics

Everything is measured one way: claims paid per ₹100 of premium. People and cars stand on a dark stage under a light tinted by their risk, and the states are pits of grains on a map of India. The Matrix takes one state and compares age, gender and type of car as a single flowing surface, where height and colour are the cost. Groups with too few claims are marked as a rough guide.

## The dashboard

Customers are keyed by Aadhaar number and can own several policies, each covering one car. Policies and claims can be added, edited and deleted, the forms check the rules, and deletions can be undone.

![The GoMoto dashboard overview, with a year of premium and claims](./gomoto-dashboard.webp)

## Under the hood

There is no backend, and none of the customers are real. A script generates the analytics data: 48,000 people, 63,558 policies and 13,586 claims, with patterns such as monsoon flooding planted in it. The sample Aadhaar numbers deliberately fail the official checksum. Dashboard edits are saved in the browser.

The car and people models are from Sketchfab under CC BY 4.0, credited inside the app.
