# Doubt Stack

A study reader for learning with Claude: tap any confusing sentence to open a doubt right underneath it, nest doubts inside doubts, fold finished doubts as you scroll, and export revision notes.

- **v1 reference:** `src/doubt-stack.html` (standalone claude.ai artifact) with Playwright tests in `tests/`. See `CLAUDE.md` for architecture and constraints.
- **v2 planning:** tracked as a Wayfinder map and decision tickets under `.scratch/doubt-stack-v2/`.
- **VS Code idea:** [code reading with a persistent Doubt tree](.scratch/doubt-stack-vscode/idea.md), recorded for exploration.

## AI Studio setup files

This repository includes three minimal, zero-dependency files solely so it boots cleanly in Google AI Studio during v2 planning:

- **`package.json`** — defines `dev`, `start`, `build`, and `lint` scripts with no npm dependencies.
- **`metadata.json`** — applet name and description expected by AI Studio.
- **`scripts/dev-server.js`** — a small Node built-in `http` server (port `3000`) that wraps `src/doubt-stack.html` and serves `tests/fake_claude.js` for the browser preview.

These files do not affect `src/doubt-stack.html`, `tests/run.sh`, or artifact publishing, and can be deleted or replaced once v2 implementation begins.


## Local ChatGPT app

The separate [local-chatgpt/](local-chatgpt/README.md) project runs Doubt Stack on Ubuntu with Sign in with ChatGPT. It has its own dependencies, launcher, and tests. From the repository root, run `cd local-chatgpt && npm start`. The root Node project keeps its original commands.
