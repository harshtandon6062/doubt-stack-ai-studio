# Doubt Stack v2: first test version

The smallest version of the v2 platform from [ticket 12](../.scratch/doubt-stack-v2/issues/12-first-test-version.md): a Chrome extension with a side panel, plus a local helper that runs your own `claude` on your Pro plan. This branch is never merged; the spec decides what to keep.

## Using it

1. **Install the helper** (once, and again after changing helper code). Run it from a terminal where `node` and `claude` work:
   ```sh
   bash first-test-version/helper/install.sh
   ```
   It copies the helper and the extension to `~/.local/share/doubtstack/`, pins today's `claude` there, and registers the helper with Chrome. Lessons go to `~/DoubtStack/`.
2. **Load the extension:** open `chrome://extensions`, turn on Developer mode, choose *Load unpacked*, and pick `~/.local/share/doubtstack/extension`. After a reinstall, press the reload arrow on its card.
3. **Ask:**
   - **Alt+click** any sentence. The side panel opens with that sentence and its paragraph.
   - Or **select text** and press **Alt+Shift+D**, or right-click it and choose *Ask a doubt*.
   - Type the question and press Enter. A Follow-up goes in the box under the answer.
   - Inside an answer, Alt+click a sentence (or select text and press *Ask about this*) for a nested doubt.
   - Click a marked sentence on the page to jump to its doubt.

The model and effort are under *Settings* in the panel. Haiku is the default because it's fast and light on the plan. The header shows plan use as `claude` reports it.

## How it fits together

```
page ──Alt+click──▶ content.js (sentence.js finds the sentence; CSS.highlights marks it)
                      │ runtime message
                      ▼
               background.js ── sidePanel.open() inside the click's user gesture
                      │ capture
                      ▼
               panel.js ══ connectNative ══▶ doubtstack-helper.mjs  (no network port)
                                               ├─ store.mjs           ~/DoubtStack/<lesson>/lesson.json + source.txt
                                               └─ claude-backend.mjs  one `claude -p` per open doubt
                                                    prompt.mjs        tutor prompt, built from saved Turns
```

- **The dividing line** is `claude-backend.mjs`: it takes `{question, source, path, anchor, history, model, effort}` and emits `start / first / text / tool / permission / done / error`. A bring-your-own-key backend would have the same shape.
- **Lockdown:** `claude -p --restricted --strict-mcp-config --tools "WebSearch,WebFetch,Read,Glob,Grep" --system-prompt <tutor> --permission-prompt-tool stdio --settings <deny .env, keys, ~/.ssh, ~/.aws>`, with the Lesson's own folder as its working folder. WebSearch is allowed. A WebFetch asks you in the panel each time.
- **Anchors** are stored as the quote, the text just before it, the paragraph and the text after it. The page's marks are found again by quote whenever the page re-renders.
- **Pinning:** `install.sh` copies the `claude` binary to `~/.local/share/doubtstack/claude/<version>/`, and the helper runs that copy with `DISABLE_AUTOUPDATER=1`. Your own `claude` can update freely. Run `install.sh` again to move the pin, or `install.sh --keep-pin` to reinstall the code only.

## Tests

```sh
bash first-test-version/test/run-offline.sh      # offline reliability & browser panel checks with a fake tutor (no claude or Chrome profile needed)
bash first-test-version/test/run.sh              # 31 browser checks plus the sandbox check (6 small claude calls on Haiku)
bash first-test-version/test/run.sh --no-claude  # the 18 browser checks that don't call claude
HEADED=1 bash first-test-version/test/run.sh     # watch it in a window
```

The tests drive your installed Google Chrome with a throwaway profile. Your own profile and `~/DoubtStack` aren't touched; everything goes to `~/.cache/doubtstack-e2e/`. `test/sandbox.mjs` runs the exact `claude` flags with a prompt that obeys everything, to show the flags themselves block secrets.

## Known limits of this version

- Marks show on a page only while the panel is open. The panel holds the helper connection.
- One Lesson per page URL. Doubts are listed newest first in the panel, not next to their paragraph on the page. Where they should appear is [ticket 13](../.scratch/doubt-stack-v2/issues/13-where-doubts-appear-on-other-sites.md).
- No PDFs, screenshots or canvas apps such as Google Docs. Chrome's own pages and its PDF viewer block extensions.
- No delete, edit, held doubts or context-mode choice. A cold doubt is sent its Path, and a Follow-up continues the warm process.
- If nvm removes the Node version the helper was installed with, run `install.sh` again.

## Uninstall

```sh
rm -rf ~/.local/share/doubtstack ~/.config/google-chrome/NativeMessagingHosts/com.doubtstack.helper.json ~/.config/chromium/NativeMessagingHosts/com.doubtstack.helper.json
```

Then remove the extension in `chrome://extensions`. `~/DoubtStack/` holds your Lessons; delete it yourself if you want them gone.
