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
