# How does the artifact behave on a weak phone, and what's new since contract 0.2.67?

Type: research
Status: resolved
Map: [Doubt Stack v2](../map.md)

## Question

What are the real limits of staying on the claude.ai artifact platform?

Background: v1 runs as a private claude.ai artifact (contract 0.2.67). Harsh has seen reloads (for example from a Chrome shortcut) and memory trouble on a weak phone, and a reload drops him on the start page. The contract is now 0.2.82; `sample` has gained page-defined `tools`, `images`, `model` and `effort`, and there is an `mcp` capability that uses the viewer's claude.ai connectors.

Find out, from primary sources (the artifact-capabilities skill, the Artifact tool docs, browser docs):
1. Why would an artifact page reload or lose state on Android Chrome (tab discarding, memory pressure, the claude.ai frame reloading it), and what can a page do about it (saving UI state to `db` or `localStorage`, restoring on load)?
2. Is there a memory or size budget for an artifact page, and how does a long Lesson (a large DOM) fare on a low-end phone?
3. Everything that changed from contract 0.2.67 to 0.2.82 that matters to Doubt Stack: `sample` options, `mcp`, any session or history support, `db` limits, sharing.
4. What does a viewer see when Harsh shares the artifact with someone else: whose plan pays for `sample`, whose `db` space is used, and can they use it without a claude.ai account?

## Answer

Findings are on branch `research/artifact-on-phone`, in `.scratch/doubt-stack-v2/research/artifact-on-phone.md` (not merged).

- **Reloads:** On Android the OS kills background renderers first, and a discarded tab reloads silently when you return. Publishing a new version also reloads every open view. v1 always returns to the start page because `ds.last` is written but never read. A streaming answer is lost on reload because it is saved only when it finishes. **Fix pattern:** when the page is hidden, save the current Lesson, the open chain, the scroll anchor, the draft and any partial answer to `localStorage`, keep a durable copy in `db`, and restore on load.
- **Memory:** no heap or DOM budget is documented; the only cap is 16 MB per page. On phones under 2 GB the artifact frame probably shares a renderer with claude.ai (inferred). v1 builds DOM for every doubt, folded ones included: about 3,000 elements for 5 Turns and 40 doubts, against a Lighthouse threshold of about 1,400 (an estimate). **Fixes:** build cards lazily and use `content-visibility: auto`.
- **Contract:** the live artifact is pinned at 0.2.67. New features need a republish with `contract: "latest"` (0.2.83). New since then:
  - `sample` gained `tools`, `images`, `model`, `effort`, `json`, `limits` and `delta`.
  - `mcp` was added; declaring it blocks public-link sharing.
  - `room.sendToClaudeSession` hands up to 4 KiB to the viewer's own Claude chat.
  - `db` gained access rules.
  - `sample` still has no sessions: the page sends the history, up to 256 KiB per call.
- **db cap:** 25,000 documents per artifact across all viewers. v1's one-document-per-node layout fills that after roughly 600 Lessons of 40 doubts in total, which matters if it is shared widely.
- **Sharing:**
  - Each viewer pays for `sample` from their own plan.
  - Their data is private to them but counts toward the artifact's caps.
  - A friend outside Harsh's organization gets view-only access and can't save. The exception is an email invite as Editor, which also lets them publish.
  - A signed-out visitor can't save.
- **Not verified:** what each feature's first contract version was; the total db size and organization caps; what a home-screen shortcut does; how page-lifecycle events behave in the cross-origin frame; whether generation stops when the page dies.
