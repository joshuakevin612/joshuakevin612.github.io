---
title: Veylith
summary: "A security scanner for GitHub repos that checks every push for leaked secrets, vulnerable dependencies and risky code, then scores the result."
year: 2026
role: "Team lead"
stack: ["Python", "FastAPI", "Next.js", "TypeScript", "PostgreSQL", "SQLAlchemy", "Alembic", "Tailwind CSS", "Docker"]
cover: ./veylith-hero.webp
shot: ./veylith.webp
live: "https://veylith-eta.vercel.app"
repo: "https://github.com/joshuakevin612/Veylith"
order: 13
---

Veylith is a continuous security scanner for GitHub repositories. You sign in with GitHub and pick your repositories, and from then on every push is scanned for leaked secrets, vulnerable dependencies and insecure code. Each repository gets a score out of 100, with the file, the line and the fix for every problem.

## The problem

Small teams rarely run security checks on every push. Existing scanners are heavy to set up, results are scattered across tools, and one noisy report is enough to make people stop reading them.

## The scanners

Two of us built Veylith, and I worked on the scanners and the dashboard. The scanners are our own code. OSV.dev serves only as the vulnerability database, and a repository's code is only ever read, never run.

- **Secrets:** known token and key formats, plus suspicious names. The value is hidden before anything is saved.
- **Dependencies:** lockfiles from npm, Yarn, pnpm, pip, Poetry, uv and Go, each finding with the version to upgrade to.
- **Code patterns:** rules for Python, JavaScript and TypeScript. Each file is checked on its own, so problems that span files can be missed.

## Less noise

Every finding is marked as new, still there or fixed since the last scan of the same branch. The same problem in several places becomes one row, and each finding carries a confidence level. Anything marked as ignored or a false positive stays that way after the next scan and stops counting against the score.

![Veylith's findings list, with repeated problems grouped into one row](./veylith-findings.webp)

## Branches and pull requests

You can scan one branch or all of them. With scanning on for every branch, Veylith posts a check on each commit, so pull requests show it too. The check fails only for new critical or high findings that nobody has dismissed.

## Under the hood

A Next.js dashboard talks to a FastAPI backend with PostgreSQL behind it, and a worker runs the scans. The frontend's types are generated from the API's schema, and CI fails if the two drift apart. Webhooks are verified before anything else happens, and you can add your own GitHub token to limit what Veylith uses.
