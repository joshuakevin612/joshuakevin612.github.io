---
title: anti-sans
summary: "Lets an AI assistant read one document protected with the Sans AI font, on your own computer."
year: 2026
role: "Solo developer"
stack: ["JavaScript", "Node.js", "MCP", "pdf.js", "opentype.js", "Tesseract.js", "Playwright", "GitHub Actions"]
cover: ./anti-sans-hero.webp
shot: ./anti-sans.webp
repo: "https://github.com/joshuakevin612/Sans-AI-Reader"
order: 17
---

Sans AI is a "machine-resistant font": people see normal text, while software reading the page, the copied text or the PDF gets private-use symbols, reversed fragments and invisible characters. anti-sans turns one document at a time back into plain text. It works as a command line tool, an MCP server and a Claude Code plugin.

## The problem

Writers use Sans AI to keep their work out of AI training scrapers, but the same trick blocks screen readers, and it stops you asking your own assistant about a document you were given or are already reading.

## The approach

Unicode tricks are undone with Unicode's own rules: bidirectional overrides are resolved, invisible characters removed and look-alike letters folded. The scrambled font is harder, because each document gets its own random character codes and slightly altered glyphs. anti-sans identifies every glyph by its shape, compared against the Sans AI template fonts. For PDFs it also rebuilds the reading order from where each glyph sits on the page. When the shape match is unsure, it renders the document as a person would see it and hands over images instead.

## Keeping up

The template fonts are fetched from the public Sans AI extension rather than bundled. A daily GitHub workflow looks for a new version, generates real samples with it and runs the tests, then publishes a patch release if they pass or opens an issue if they do not.

## Limits

There is deliberately no crawling or batch mode. Text copied out of a web page has lost its font, so it needs the address, the saved page or the PDF. Laws on getting around technical protection differ by country, and the author's wishes about reuse still apply.
