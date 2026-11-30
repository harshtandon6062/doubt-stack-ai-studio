# Doubt Stack v2

Label: wayfinder:map

## Destination

v2 lets Harsh ask a doubt about anything he is reading: Claude's answers, AI answers on other sites, articles, PDFs, Google Docs. The aim is to get as close to that as possible; at minimum, a study tool he actually uses.

Nothing is left to decide for v2: audience (personal tool or product), platform, context model, and which features are in. The next step after this map is `/to-spec`, which collapses these decisions into a buildable plan.

## Notes

- **Domain:** a study reader on top of Claude. Vocabulary lives in [GLOSSARY.md](../../GLOSSARY.md) (Lesson, Topic, Main line, Turn, Doubt, Follow-up, Anchor, Source, Context model). How v1 works is in [CLAUDE.md](../../CLAUDE.md) and `src/doubt-stack.html`.
- **Skills:** grilling tickets call `grilling` and `domain-modeling`; update `GLOSSARY.md` as terms settle. Prototype tickets call `prototype`; research tickets call `research`.
- **Planning only.** No v2 code on this map. Prototypes are throwaway and live in their own folders on `main` (one branch for the whole project). One exception: [First test version: does the platform work end to end?](issues/12-first-test-version.md) builds a small working version in `first-test-version/`, so Harsh can study with it before the spec.
- **First implementation milestone.** Ask a doubt and a nested doubt, then reopen them with their original passages and answers after switching tabs. Track storage and Turn handling in [ticket 17](issues/17-lesson-reliability.md), then wire up [inline-card isolation and panel fallback](issues/18-inline-card-isolation-and-fallback.md) once [ticket 10](issues/10-feature-list.md) settles the first release.
- **v1 stays live as is.** No v1 bug fixes; v2 is coming soon. Behaviours worth keeping (like reopening where you left off) go on the v2 feature list instead.
- **Standing preferences:**
  - No deadline. A few sessions a week.
  - Phone use is nice to have, not a must. Platforms that don't run on a phone stay in the running.
  - Web search is wanted.
  - Auto-fold is an optional extra for later; folding with the buttons is the default.
  - Ideas inspired by the teach skill are dropped.
  - Grilling: ask one question at a time, not a whole round.
  - v2 keeps as many features and options as it can (context modes, layouts, tools), and Harsh trims them later based on what he uses (29 Nov).
- **Two separate questions:** *what the tutor is sent* (context model) and *where a question appears on the page* (placement) are decided separately. They meet at one point: a deep dive branches from a point inside a chain, carries the Path to that point, and opens as its own thread.

## Decisions so far

<!-- one line per resolved ticket: [title](issues/NN-slug.md): gist -->

- [How could each candidate platform do web search?](issues/05-web-search.md): every platform can; the API has the best citations ($10 per 1k searches), `claude -p` and mods use the plan, and the artifact needs each viewer to add a search connector, which also blocks public sharing.
- [What can Claude Code mods do, and on which devices?](issues/01-claude-code-mods.md): a mod can render a reading view and run full turns with web search on terminal, Desktop and VS Code, but not on the phone; there's no tap-to-anchor (links or buttons per sentence at best), storage is local and expires, and stability is unclear. Rechecked 5 Nov: unchanged, but selecting text in the fullscreen terminal then pressing a button may work for anchoring.
- [What does a typical Lesson cost on the paid API?](issues/04-api-cost.md): about $0.01 (Haiku 5.5) to $0.67 (Opus 5.5) per Lesson, or $0.21 on v1's split; $3–20 a month per daily student; doubts re-sending the lesson are 78% of input; caching helps little unless prompts are restructured.
- [How does the artifact behave on a weak phone, and what's new since contract 0.2.67?](issues/02-artifact-on-phone.md): reloads come from Android killing tabs and from republishes, and are fixable by saving state when the page is hidden; v1's DOM is heavy (build lazily); the new contract adds `sample` tools, effort and `mcp`, but still no sessions; sharing works poorly beyond Harsh's organization (view-only, no saving), and `db` holds 25k documents per artifact.
- [Is a product that runs on each user's own Claude plan allowed?](issues/03-product-terms.md): clearly allowed are a link-shared artifact (each viewer's plan pays), bring-your-own key, a hosted API app, and a Claude Code plugin or mod; driving the user's `claude` CLI the T3 way is grey, and a Usage Policy change on 12 Nov 2026 tightens it; claude.ai sign-in for an SDK app is not allowed.
- [Could v2 be a fork of T3 Code?](issues/11-fork-t3-code.md): possible (MIT, cleanly split UI and providers, 11 agent drivers) but a poor trade: there's no one-off call with custom context, it runs only on a computer, it changes daily, and shipping it to others stays grey; a small local server calling `claude -p` or the Agent SDK gives the same plumbing with far less code.
- [Personal tool, product, or personal first?](issues/08-audience.md): personal first. Harsh's experience wins, and sharing with friends on their own Claude only breaks ties; v2 prefers his Pro plan with BYOK kept open as a fallback if Pro-plan options don't work out, careful with tokens but not at much cost to quality.
- [Context model inside a Lesson: what the tutor is sent for each kind of question](issues/06-context-model-in-a-lesson.md): four modes, chosen per question and shown on every answer: No context (standing rules only), Path (the conversation leading to this question), Path + index (plus the questions, not answers, of earlier doubts), Full context (the whole Lesson). Path + index is the default and is inherited; deep dives carry the Path; separate `/btw` is retired in favor of No context + Delete (with Undo and stable numbering) on any doubt.
- [Where questions appear: asking from anywhere, side questions, several doubts on one line](issues/07-where-questions-appear.md): 3 UI variations in `.scratch/doubt-stack-v2/prototypes/`; Variant A (inline stacked tabs + held tray) best preserves reading flow without split-screen fragmentation.
- [Which platform?](issues/09-platform.md): a Chrome extension plus a local helper running Harsh's own `claude` on Pro, with BYOK as the fallback behind one dividing line around asking Claude, and the v1 artifact kept for the phone. The goal is now doubts on anything he reads (web pages, PDFs, screenshots of canvas apps like Google Docs). Lessons live in `~/DoubtStack/`, one folder each. A Lesson can start from a Source. Prompts come from saved Turns, and anchors are quotes against the saved copy.
- [First test version: does the platform work end to end?](issues/12-first-test-version.md): yes. The extension and helper run the pinned `claude` 2.1.332 on Pro, with first text in about 2 s (Follow-ups 1–1.6 s). Marks and the panel work on chatgpt.com, claude.ai, Google AI Overviews, T3 Code and Wikipedia, and the claude flags block secret-reading even when the model obeys a page. Code in `first-test-version/`. For the spec: the panel's look, and showing nesting levels clearly.
- [Context beyond the page: what can the tutor see, and how does it get it?](issues/14-context-beyond-the-page.md): tests exposed a gap in how the tutor uses captured page text. The 34 prompts were test cases. The research recommends saved page snapshots for questions that use Source context, pictures, T3 transcripts, and Google Docs export. Live checks confirmed that the claude.ai and ChatGPT APIs carry tool and connector results. [Ticket 10](issues/10-feature-list.md) owns the release order and the spec defines what each mode can see. Findings in `research/context-beyond-the-page/`.
- [Where do doubts appear on other sites?](issues/13-where-doubts-appear-on-other-sites.md): a card right under the paragraph by default. The side panel takes over when the page removes the card repeatedly, the card spills out of its box, the passage is missing, the page is a canvas, or Harsh chooses the panel. The panel's layout is a Setting with three choices: References (default), Copy, and One chain at a time. Harsh wants all three; [ticket 10](issues/10-feature-list.md) decides whether all ship in v2. [Ticket 18](issues/18-inline-card-isolation-and-fallback.md) tracks the move from canned answers to live cards.
- [Can Doubt Stack use Harsh's ChatGPT and Gemini subscriptions, directly or through T3?](issues/16-other-subscriptions.md): direct CLIs, not T3, which has no one-off call or CLI streaming and runs the tutor with full access. ChatGPT through `codex app-server` matches `claude -p` (streaming, own prompt, images, approvals, plan meters, the clearest terms) and is locked down in Doubt Stack's code with a helper-defined read tool. It can be a second backend after v2 ships. Gemini (`agy`) is left out. Google says wrapping `agy` isn't supported on consumer plans, and its lockdown is the weakest: over ACP a planted `.env` in the folder was readable, and a refusal blanks the answer. Images and answers in about 4 s do work over ACP. Findings in `research/other-subscriptions/`.

## Not yet specified

- **Topics and what carries across Lessons.** How a Topic groups Lessons (can a Lesson stand alone, can it move between Topics), and what one Lesson's tutor knows about the others (summaries, earlier doubts). Depends on whether Topics make the v2 feature cut. Evidence from v1: the two cases where the tutor said it couldn't see something both referred to an earlier FastAPI Lesson; no in-Lesson context mode fixes that.
- **Preferences.** Something like a CLAUDE.md for the tutor: how you like to be taught, what you already know. With the platform settled, the natural home is a file in `~/DoubtStack/` sent with the tutor prompt; still to confirm.
- **Long Lessons.** v1 clips the context (14k characters for the current Turn, 2.5k for older ones). v2 does not clip (the context model sends whole Turns), so the question is what happens when Full context or a long Path grows too big: summarise, split, or rely on platform sessions. A summarised Path is also an option for a deep dive's starting context. The platform is now a local `claude`, and large PDF Sources make this more pressing. Measured in [Context beyond the page](issues/14-context-beyond-the-page.md): Haiku 5.5 has a 1M-token window, a long T3 thread is 25k tokens of text but ~450k with its tool output, and an explicit 1-hour `cache_control` breakpoint makes re-sending a fixed prefix cheap.
- **Forking a Lesson / deep dives.** Start a new thread from a point in this one to go deeper. Its context is settled (it carries the Path to the branch point); whether it is a new Lesson or a thread inside this one depends on Topics and the platform. Harsh, 29 Nov: Doubt Stack is not a chat app, so a deep dive never opens inside it; a button copies the context package to start it in any AI app, articles and PDFs included (see [What is Doubt Stack's job next to the main chat?](issues/15-job-next-to-the-main-chat.md)). Left open: whether the new chat becomes its own Lesson linked back to the doubt.
- **Revision summaries, jumping to checkpoints or the end, short question titles.** Feature ideas that are small once the platform is known; they may graduate straight into the feature-list ticket.

## Out of scope

- Ideas inspired by the teach skill: dropped by Harsh.
- v1 bug fixes (reload loses your place, etc.): v2 is coming soon, so they aren't worth fixing in v1.
- A free service for students paid by Harsh or a sponsor, or a paid product: ruled out in [Personal tool, product, or personal first?](issues/08-audience.md); either would be a fresh effort.
