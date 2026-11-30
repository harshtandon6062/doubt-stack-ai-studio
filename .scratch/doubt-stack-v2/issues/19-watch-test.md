# Does Watch catch real mistakes without burying them in noise?

Type: prototype
Status: claimed
Map: [Doubt Stack v2](../map.md)

## Question

[What is Doubt Stack's job next to the main chat?](15-job-next-to-the-main-chat.md) adds Watch, an opt-in fact-check level that scans a Lesson's Source without waiting for a doubt. Before Watch goes on [the v2 feature list](10-feature-list.md), find out whether its flags are worth reading.

Run a throwaway scanner over the Sources Harsh already saved in `~/DoubtStack/` (11 Lessons from the test version, each with a `source.txt`). Use the rules ticket 15 settled:
- A quick model lists the claims worth checking: facts, numbers, API names, complexities.
- The strong model (Opus 5.5) decides whether each claim gets a flag.
- Include the tutor's own saved answers (in `lesson.json`) as well as `source.txt`.
- A flag needs evidence Harsh can check: a quoted line from a source with its link, two places where the page contradicts itself (both quoted), or code or a calculation shown in full. With no evidence there's no flag. Watch drops "not sure" findings.
- At most 2–3 flags per response or page.

Then Harsh grades each flag as a real catch, a false flag, or too trivial to matter.

## What to report

- For each Source: the flags shown, Harsh's grade on each, and the tokens and time spent.
- Whether the strong model holds the noise down enough. As a starting bar: most flags should be real catches, and no page should show more than one false flag.
- Whether a cheaper split works as well: Sonnet 5.5 deciding instead of Opus 5.5.

If most flags are noise, Watch is dropped from v2 and ticket 10 records why.

## Not part of this question

- The flag's look and placement: ticket 15 settled the "Tutor disagrees" block and the margin mark. Isolating them from the page is [ticket 18](18-inline-card-isolation-and-fallback.md)'s.
- Checking with GPT through a Codex backend: [ticket 16](16-other-subscriptions.md) makes that possible after v2 ships. Try it here only if it costs little.


## Comments

### Scanner run complete, 30 Nov 2026 — awaiting Harsh's grades

The throwaway [scanner and instructions](../prototypes/watch-test/README.md) ran on the original 11 Lessons dated 28–29 Nov in `~/DoubtStack/`, including all 43 saved tutor answers. The two Lessons added on 30 Nov were excluded. Saved Lessons were read without modification. All 33 model calls completed successfully: Haiku 5.5 extraction, then independent Opus 5.5 and Sonnet 5.5 judgments of the same candidates and full text. Actual model IDs were checked. Evidence quotations match the saved text (whitespace normalized), or this run's public web tool output. Each judge was capped at three flags per entire Lesson.

**Next: Harsh grades [F01–F09 in the review sheet](../prototypes/watch-test/review.md)** as real catch / false flag / too trivial. There are nine displayed flags: one from Opus and eight from Sonnet, including repeated claims. Both models flagged the same WhatsApp attribution issue; those can share a grade. No grades have been inferred by the agent. The review sheet has per-Lesson input/output tokens and elapsed seconds, exact claims and evidence, and aggregate call costs. [Machine-readable measurements](../prototypes/watch-test/metrics.json) preserve the numbers without private full captures or tool traces; those remain in ignored `runs/` on this computer.

All stages and the cached resume/report path ran successfully; both scripts pass `node --check`. One result put prose before its fenced JSON; parsing was fixed and that original response recovered without another inference. The resume reused completed calls. Unrecorded interrupted-call overhead is excluded from measurements. No extension or v2 code changed.

This is a precision/noise trial on a small natural corpus, without a known-error baseline. Zero flags cannot establish recall, and the 12-candidate cap may miss mistakes. The evidence gate checks quotations, not the truth of the claimed contradiction; some model flags are inferential, making Harsh's grades necessary. Watch's inclusion and whether Sonnet works as well remain undecided. Ticket 10 stays unchanged, and ticket 19 stays claimed until the grades arrive.
