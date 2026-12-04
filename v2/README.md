# Doubt Stack v2

Live Shadow DOM inline Doubt cards on any website, automatic side-panel fallback, and extension-owned tool approvals.

## Structure

- `helper/` — Local native-messaging host (`com.doubtstack.helper`), Lesson store (`~/DoubtStack/`), and isolated Tutor backend (`tutor-backend.mjs`).
- `extension/` — Chrome MV3 extension (`manifest.json`, `coordinator.js`, `background.js`, `sentence.js`, `surface.js`, `shadow-card.js`, `content.js`, `panel.html/css/js`).
- `test/` — Offline reliability tests (`reliability.test.mjs`), headless browser UI/fallback/approval tests (`ui-offline.test.mjs`), fixture pages (`pages/`), and real unpacked-extension Chrome E2E (`e2e-chrome.mjs` / `run-e2e.sh`).

## Running offline tests (no Chrome or Claude login required)

```bash
bash v2/test/run-offline.sh
```

## Running unpacked-extension Chrome E2E locally

With the offline fake Tutor (no Claude API cost):

```bash
bash v2/test/run-e2e.sh
```

With real Claude Code CLI:

```bash
bash v2/test/run-e2e.sh --real-claude
```

## Manual local installation

1. Install the native helper:
   ```bash
   bash v2/helper/install.sh
   ```
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select `v2/extension/`.
3. Open any article, docs page, or AI chat and **Alt+click** any sentence (or select text and press `Alt+Shift+D`).
