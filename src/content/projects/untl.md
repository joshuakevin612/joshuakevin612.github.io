---
title: Untl
summary: "A Jira app that remembers temporary decisions and opens the cleanup task when they should end."
year: 2026
role: "Solo developer"
stack: ["TypeScript", "Atlassian Forge", "React", "Three.js", "Vite", "Vitest"]
cover: ./untl-hero.webp
shot: ./untl.webp
repo: "https://github.com/joshuakevin612/Untl"
order: 20
---

Untl is a Forge app for Jira, built for Codegeist 2026. It keeps track of every "just until": a disabled test, extra admin access, a hardcoded value, a skipped review.

## The problem

Temporary workarounds are easy to agree to and easy to forget. The reminder to undo them lives in someone's head, and the workaround quietly becomes the system.

## The approach

A panel on the Jira issue records what is temporary, who owns it and what ends it: another issue being done, a version being released, or a date. When that happens, Untl creates one cleanup task, links it to the original issue, assigns the owner and leaves a comment. Keeping something longer needs a reason and a later date, and every extension is logged.

A board lists every decision with its status. People only see records for issues they are allowed to view.

## Under the hood

One rules function decides the status everywhere, so Jira events, the daily check and the board cannot disagree. Everything runs on Forge, with no outside services. Unit tests cover repeated events, reopened blockers, deleted issues and inactive owners.

## Where it stands

The full loop has worked on a live Jira site: closing a blocking issue created the linked cleanup task. The version-released condition is covered by unit tests but has not been seen with a live event. A Rovo agent is built and deployed, but not enabled, because Rovo chat needs a paid plan.
