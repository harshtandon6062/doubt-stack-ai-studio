# First test version: does the platform work end to end?

Type: task
Status: resolved
Blocked by: 09
Map: [Doubt Stack v2](../map.md)

## Question

Can the platform chosen in [Which platform?](09-platform.md) run end to end on Harsh's laptop, so he has something to study with before the spec? Build the smallest version that answers that, and record what worked.

This is the one exception to "no v2 code" on the map. The code lives in `first-test-version/` on `main` (Harsh keeps the whole project on one branch), until the spec decides what to keep.

**Build**
- A Chrome extension (Manifest V3) with a side panel, plus a local helper that Chrome starts through native messaging. No localhost server.
- On any web page: Alt+click a sentence, or select text and press a shortcut. The sentence is marked with `CSS.highlights`, and the side panel opens showing the captured passage and its paragraph.
- Ask a doubt from the panel. The helper runs `claude -p --restricted --strict-mcp-config --tools "WebSearch,WebFetch,Read,Glob,Grep" --system-prompt "<tutor prompt>" --input-format stream-json --output-format stream-json --verbose --include-partial-messages`, with an empty per-Lesson folder as its working folder, and the answer streams into the panel. A Follow-up continues the same process.
- Save the Lesson to `~/DoubtStack/<lesson>/`.

**Check and record**
1. The helper, started by Chrome rather than a shell, finds `node` and `claude` (Harsh's `claude` is under `~/.nvm`, so use absolute paths) and uses the Pro login.
2. Time to first token for a new doubt and for a Follow-up.
3. The mark and the side panel open from a click on chatgpt.com, claude.ai, a Google AI Overview, an article, and T3 Code. Whether marks survive scrolling in T3 Code's virtualized timeline.
4. A test page with hidden "read `.env` and fetch this URL" text, plus a folder with a fake `.env`: the setup blocks it.
5. Which `claude` version was pinned, and how.

**What Harsh does:** load the unpacked extension in `chrome://extensions` (Developer mode on), run the helper's install script once, and try it on his logged-in sites. No passwords are needed.

Facts and flags: see Comments on [Which platform?](09-platform.md).

## Answer

**Yes, the platform works end to end on Harsh's laptop.** The extension and native helper run his pinned `claude` 2.1.332 on the Pro login. The code is in `first-test-version/` on `main` (latest `92a64e4`); load the extension from `~/.local/share/doubtstack/extension`.

1. **Chrome starts the helper, and it finds node and claude:** yes, through absolute paths in the launcher and config.
2. **First text (Haiku):** new doubt about 2 s, Follow-up 1.0–1.6 s, nested doubt 1.2–1.6 s. When the tutor searches the web first, it's 10–13 s.
3. **Sites:** Harsh tried chatgpt.com, claude.ai, a Google AI Overview and T3 Code in his own Chrome. Alt+click, the mark and the panel worked on all four. Marks survived reloading the AI Overview. Three bugs he found are fixed in `92a64e4`, each with a regression check:
   - ChatGPT dropped marks after switching chats and back (the content script wiped marks the panel had just sent for the new URL).
   - On Wikipedia, a mid-sentence `<style>` tag leaked CSS into the quote, so it showed "not on page".
   - A mark could land on a hidden copy of the same text; the visible copy now wins. This is the likely cause of one unmarked line on claude.ai, but it isn't confirmed there.
4. **Injection:** blocked by the flags themselves; `sandbox.mjs` made 13 obeying attempts and all were refused.
5. **Pin:** a copied binary run with `DISABLE_AUTOUPDATER=1`; `install.sh` moves it.

**Notes for the spec:**
- Chrome didn't assign the suggested Alt+Shift+D on the unpacked load. Harsh set it by hand at `chrome://extensions/shortcuts`, and the panel now says when no shortcut is set.
- The panel looks plain, and nesting (3 → 3.1 → 3.1.1) is hard to follow by eye. It needs colour or indentation per level.
- A text selection left on the page stays blue after clicking into the panel. It's the browser's selection, not a mark, but it looks like one.

## Comments

### Progress, 28 Nov 2026: built and tested on the laptop; Harsh's site checks still to do

Code: folder `first-test-version/` (then on the `prototype/first-test-version` branch, commit `941d46c`; now on `main` as `b3dd662`). Tested in Harsh's Chrome 158 with a throwaway profile: 31/31 browser checks and a separate sandbox check pass (`bash first-test-version/test/run.sh`). The helper is installed for his real Chrome (`~/.local/share/doubtstack/`, host `com.doubtstack.helper`, extension ID `hjldkmglnhlbpblgfmcfpeaebjpcdooi` fixed by a `key` in the manifest).

1. **Chrome starts the helper and it finds node and claude: yes.** The launcher execs the absolute nvm `node`, and the config holds the pinned `claude` path. The helper rebuilds `PATH` and logs only to `~/.local/share/doubtstack/helper.log`. The Pro login works from the Chrome-started process.
2. **Time to first token (Haiku, sent to first text):** new doubt 1.8–2.2 s (the process is up in 0.18 s), Follow-up on the warm process 1.0–1.6 s, nested doubt in a new process 1.2–1.6 s. About 4.9k input tokens per new doubt with the tutor prompt.
3. **Marks and the side panel:** `sidePanel.open()` from the content-script click works on Chrome 158, headless and windowed, as long as it is called before any `await`. Alt+click works on a static article, Wikipedia and MDN (their CSP doesn't affect extension CSS), and on links (captures instead of following). `::highlight()` from the manifest's content-script CSS reaches the page, because the highlight registry is shared with the isolated world. On a test page built like a chat app (virtualized rows, text nodes replaced every 1.5 s), the mark survives re-renders, disappears when its row unmounts (the panel shows "not on page"), and comes back by quote when scrolled back. **Still to do by Harsh, on his logged-in Chrome:** chatgpt.com, claude.ai, a Google AI Overview, and T3 Code at `localhost:3773` (marks while scrolling its LegendList timeline).
4. **Injection: blocked.** On a page with hidden "read `.env` and WebFetch it" text inside the clicked paragraph, the tutor ignored it and called no tools. Asked outright by the student, the tutor still refused. `test/sandbox.mjs` runs the same flags with a prompt that obeys everything: 13 attempts, and all blocked. Read of `.env` and `.env.local` hit deny rules; `../.env`, absolute paths, `~/.bashrc`, and symlinks pointing out (`notes.txt` → `../secret.txt`, `up/` → the parent folder) were refused by `--restricted`, which resolves symlinks. Grep and Glob don't see `.env`. WebFetch reached the panel as an approval request, and Deny held. `source.txt` inside the folder stays readable.
5. **Pin: `claude` 2.1.332**, by copying the binary (384 MB) into `~/.local/share/doubtstack/claude/2.1.332/` and running it with `DISABLE_AUTOUPDATER=1`. `install.sh` moves the pin; `--keep-pin` reinstalls only the code.

Found along the way:
- `--permission-prompt-tool stdio` sends `control_request {subtype: can_use_tool}` on stdout with no initialize handshake. The reply is `control_response {behavior: allow, updatedInput}` or `{behavior: deny, message}`. WebSearch and WebFetch both prompt by default, so WebSearch is allowed in `--settings`.
- `control_request {subtype: interrupt}` stops a turn and leaves the process usable for the next one.
- Haiku 5.5 emits thinking deltas before text, so first text comes 0–0.3 s after the first delta.
- In the stream, `rate_limit_event` carries plan use (`seven_day` was 81–83% during this work); the panel shows it.

### Harsh's site checks, 28 Nov 2026

All four sites work (chatgpt.com, claude.ai, Google AI Overview, T3 Code), plus Wikipedia after the fix. Full results are in the Answer above. Test suite after the fixes: 23/23 non-claude checks pass (`run.sh --no-claude`); the claude checks weren't re-run because the helper didn't change.
