# First test version: does the platform work end to end?

Type: task
Status: claimed
Blocked by: 09
Map: [Doubt Stack v2](../map.md)

## Question

Can the platform chosen in [Which platform?](09-platform.md) run end to end on Harsh's laptop, so he has something to study with before the spec? Build the smallest version that answers that, and record what worked.

This is the one exception to "no v2 code" on the map. The code lives on a `prototype/first-test-version` branch, unmerged, until the spec decides what to keep.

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
