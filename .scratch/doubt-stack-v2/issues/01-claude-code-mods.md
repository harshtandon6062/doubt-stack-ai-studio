# What can Claude Code mods do, and on which devices?

Type: research
Status: resolved
Map: [Doubt Stack v2](../map.md)

## Question

Could Doubt Stack be built as a Claude Code mod, and what would it be like to use?

Background: mods live in the `anthropics/claude-code` repo under `mods/`. They are early access (they load only where function hooks are enabled, and the API may change without notice). Known so far:
- UI primitives `Box`, `Text`, `Button`, `Input`, shown in a pane, the band or a hint
- surfaces: terminal, desktop, mobile and vscode
- `$.model.complete` (no tools, no history), `$.model.fork` (one tool-less completion over the session's own transcript, sharing its prompt cache), `$.model.classify`
- `$.store`
- tests via `claude plugin test`; built-in examples are `diff`, `telemetry`, `agents-md` and `sec-default`

Find out, from primary sources:
1. Can a mod show a long, scrolling, rendered-markdown reading view and let the user tap or select a sentence to anchor a doubt? If not, what's the closest it gets?
2. Which surfaces really run mods today, and what works on mobile?
3. How much can `$.store` hold, where does it live, and does it sync across devices?
4. Can a mod give the tutor web search, or start a full Claude Code turn (with tools) rather than a tool-less completion?
5. How stable is the API, and can a mod be shared or distributed to other people (as a plugin or marketplace entry)?
6. Does mod model usage count against the user's Claude plan the way normal Claude Code turns do?

## Answer

Findings: branch `research/claude-code-mods`, file `.scratch/doubt-stack-v2/research/claude-code-mods.md` (not merged). Sources: the code.claude.com mods docs and `anthropics/claude-code` `mods/` at commit 03b5892.

- **Reading view:** feasible. `Markdown` elements (10k characters each, 100k per render) can fill a scrolling Pane, or a mod can re-render Claude's own replies in the transcript with doubt cards under paragraphs. **No tap-on-sentence.** The closest options are a link per sentence (`onLinkPress`), a "?" button per paragraph, or a `Client` region that receives raw pointer positions (terminal and Desktop only). Model calls from a mod return the whole answer at once, with no streaming.
- **Devices:** terminal, Desktop Code tab and VS Code. **Not the phone.** Over Remote Control, mod UI shows only on the computer, and cloud sessions render nothing.
- **`$.store`:** 4 MiB of JSON, held locally per machine with no sync. It's deleted after `cleanupPeriodDays` without use (30 by default), which is risky for a study archive. Alternatives are `$.fs.write` or a backend reached through `$.http.fetch`.
- **Full turns and search:** `$.prompt.submit` starts a real Claude Code turn with tools, so the main line could simply be the conversation. A mod can also register and spawn agents with WebSearch (`$.agent.register` / `$.agent.spawn`), and call it directly through `$.tool.call({tool:'WebSearch'})`.
- **Stability and sharing:** conflicting. The README and type definitions say "early access, may change without notice", while the docs say mods have been on by default since v2.1.287. The API has visibly changed, and Anthropic can disable installed mods remotely. A mod is a plugin, shareable as a folder or zip, through a git marketplace, or via Anthropic's directory.
- **Billing:** mod model calls use the session's credentials (the plan or the API key).
- **Not verified:** `$.ui.selection`, which is listed but undocumented and could matter for anchoring; whether mod UI is coming to mobile (a `mobile` element set exists in the types); whether `$.tool.call` with WebSearch works live; whether the directory accepts mods. Nothing was run.

### Update, 2026-11-05

Rechecked against Claude Code 2.1.318 and the docs. Findings: branch `research/claude-code-mods`, file `.scratch/doubt-stack-v2/research/claude-code-mods-update-2026-11-05.md`. **The conclusion is unchanged:** a mod is a desktop and terminal tool with no tap-to-anchor.

- **Anchoring:** `$.ui.selection()` returns the text last selected in fullscreen terminal mode, and the transcript row when the selection fits in one row. It gives no character offsets. That makes "select text, then press a button" a plausible anchoring route in the terminal. It is untested, and it's unknown whether it works on Desktop or VS Code.
- **Phone:** the docs still say nothing a mod draws shows on the phone. The changelog says mod trees above the question dialog now render in the mobile app (2.1.301), and the mobile app gained `Select`. Mobile support is growing, but nothing says a pane or a rewritten reply draws there.
- **Sharing:** Anthropic's plugin directory accepts mods.
- **Smaller changes:**
  - `$.model.complete` supports prompt caching, and `$.model.fork` takes `effort`.
  - WebSearch is capped at 100 calls an hour.
  - Mod calls that start new work are refused after the user presses Stop, until the user's next input.
  - A docked pane is capped at 45% of terminal width.
- **Unchanged:**
  - The public type definitions and README are identical to 16 Oct.
  - Still no streaming from model calls and no press events on text.
  - `$.store` is still 4 MiB, local and unsynced, and expires after 30 days by default.
  - Billing still goes to the session's credentials.
- **Still not verified:** the full shape of `$.ui.selection`; how much draws on mobile; mod commands from mobile; WebSearch via `$.tool.call`. Nothing was run live.
