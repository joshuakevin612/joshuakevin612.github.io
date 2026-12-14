---
title: Veylith
summary: "A security scanner for GitHub repos that checks every push for leaked secrets, vulnerable dependencies and risky code patterns."
year: 2026
role: "Team lead, in progress"
stack: ["Python", "FastAPI", "Next.js", "TypeScript", "PostgreSQL", "SQLAlchemy", "Alembic", "Docker"]
cover: ./veylith-hero.webp
shot: ./veylith.webp
live: "https://veylith-eta.vercel.app"
repo: "https://github.com/joshuakevin612/Veylith"
order: 13
---

Veylith is a continuous security scanner for GitHub repositories. A user signs in with GitHub, picks repositories, and every push is scanned for leaked secrets, vulnerable dependencies and insecure code patterns, with results shown on a dashboard.

## The problem

Small teams rarely run security checks on every push. Existing scanners are heavy to set up, and results are scattered across tools.

## The approach

A Next.js dashboard talks to a FastAPI backend, with PostgreSQL behind it. The OAuth sign-in, repository picker and dashboard are built, and the scanners run against each repository's code.

The scanners are written from scratch. OSV.dev serves only as the vulnerability database. Each one returns findings with a rule, severity, file, line and a redacted snippet, so the same problem can be recognised across scans.

- **Secrets:** a rule table for known token and key formats, plus a check for high-entropy strings. Stored snippets are always redacted.
- **Dependencies:** parsers for common lockfiles and requirements files, checked against OSV.dev, with a suggested upgrade for each finding.
- **Code patterns:** Python checked through the `ast` module, and JavaScript and TypeScript through a set of rules. Each file is checked on its own, so the checks can miss problems that span files.

The project has tests and continuous integration for both the API and the web app.
