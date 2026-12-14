---
title: Pointless
summary: "Pauses a lecture to say what “this” and “over there” meant, for blind and low-vision students."
year: 2026
role: "Solo developer"
stack: ["JavaScript", "HTML", "CSS", "Whisper", "transformers.js", "Web Workers", "Web Speech API", "GSAP"]
cover: ./pointless-hero.webp
shot: ./pointless.webp
live: "https://joshuakevin612.github.io/pointless/"
repo: "https://github.com/joshuakevin612/pointless"
order: 16
---

Pointless is an accessibility tool built for AccessED Hacks. A sighted helper, such as a teacher or classmate, writes a few words for each moment in a lecture where the speaker points at something. When the student plays the lecture, it pauses after each of those lines, reads out the explanation and carries on.

## The problem

A lecturer says "take this, move it over there, and that cancels." A blind or low-vision student hears every word but cannot tell what "this", "there" or "that" mean. Captions do not help, because they repeat the same vague words.

## The approach

The app finds those unclear moments in a lecture's subtitles with plain word rules, with no AI involved, so the same input always gives the same result and each one shows the helper which rule picked it. The helper steps through them and types what was meant. The student then listens with browser speech, their own screen reader or on-screen text, can replay the last explained line, read the whole lecture as a page or switch back to the original recording to compare, and can practise on equations like the worked sample.

## Captions in the browser

Without a subtitle file, Pointless makes its own with the Whisper speech model running in a Web Worker through transformers.js, on the graphics chip where one is available. It works from a video or audio file on the device, or from the tab's sound while a YouTube video plays, and the audio is never uploaded.

## Under the hood

It is a static site with no build step and no dependencies to install. The parser, detection rules, pause scheduling and export logic are plain modules covered by 110 unit tests. Work saves to the browser's local storage, and the transcript, subtitles and project file can be exported. Timing is per subtitle line rather than per word, the rules miss some pointing phrases, and it is English only.
