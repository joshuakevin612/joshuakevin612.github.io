---
title: StartIt
summary: "A local-first desktop app that walks a founder from idea to live page to first conversations, with an agent IDE built in."
year: 2026
role: "Solo developer"
stack: ["Rust", "Tauri", "React", "TypeScript", "SQLite", "Monaco", "xterm.js", "Vitest"]
cover: ./startit-hero.webp
shot: ./startit.webp
repo: "https://github.com/joshuakevin612/Start-It"
order: 19
---

StartIt is a Windows desktop app for founders and builders. It puts the business side of starting something next to the development side, and keeps the data on your own computer.

## The guided path

The app is built for someone who does not code. It opens on five steps: describe your idea, test it, put a page online, share it and talk to people. Each step's progress is read from what has actually been done. Three AI personas challenge the idea, a landing page can be generated and published to Vercel with a sign-up form, and the people who respond are kept in a small contact list.

## For people who code

A developer mode opens an editor, real terminals, git and a board. Several command line coding agents can work as a team, with file claims so they do not overwrite each other. A task counts as done only after your own test command passes, and commits containing credentials are blocked.

## Keys and records

API keys are stored in Windows Credential Manager, never in the database or logs. File writes, git changes and model replies go into a hash-chained audit log that the app can verify. If a model provider fails, the request falls back to the next one.

## Where it stands

It is tested with Rust and frontend unit tests and end-to-end runs against the real app with local stand-in servers. Idea testing and page publishing have also been run with real Gemini and Vercel accounts. The presets for Claude Code, Codex and OpenCode have not yet been tried against those tools.
