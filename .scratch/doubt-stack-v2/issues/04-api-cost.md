# What does a typical Lesson cost on the paid API?

Type: research
Status: resolved
Map: [Doubt Stack v2](../map.md)

## Question

Roughly how much would one typical Lesson cost if Doubt Stack paid for the Claude API itself, or if a user brought their own key?

Background: v1 builds its prompts in `src/doubt-stack.html`: `buildMainInput` (all earlier main-line Turns, with Turns more than 3 back clipped to 2,500 characters, plus the last 40 doubt questions) and `buildDoubtInput` (rules, the last 4 main-line Turns with the current one up to 14k characters and earlier ones up to 1.5k each, the ancestor chain with answers up to 4k each, the quote, its paragraph and about 400 following characters). Main-line answers aim for 250–600 words. Doubts use the `quick` tier and the main line `default`.

Find out:
1. Token counts for a typical Lesson, using a stated assumption (for example 5 main-line Turns and 15 doubts, some nested two or three deep). Show the working.
2. Cost per Lesson at current API prices for Haiku 4.5, Sonnet 5 and Opus 5.5, with and without prompt caching, taken from Anthropic's pricing page.
3. What that means per month for one student studying daily, and for 100 such users.
4. If documented: how much of a Pro or Max plan's usage a Lesson would take when run through the artifact or `claude -p`.

## Answer

Findings: branch `research/api-cost`, file `.scratch/doubt-stack-v2/research/api-cost.md` (not merged). Token counts are estimates converted from characters, not measured.

Assumed Lesson: 5 main-line Turns, 15 doubts nested up to 3 deep, 3 follow-ups, 23 calls in all.

- **Tokens:** about 54k in and 7k out on Haiku 4.5. On Sonnet 5 and Opus 5.5 it's about 70k in and 9k out, plus an assumed 10–15k of thinking (their newer tokenizer produces about 30% more tokens). Doubts are about 78% of input, because each one re-sends the lesson.
- **Cost per Lesson with v1 prompts and no caching:** Haiku 4.5 $0.089, Sonnet 5 $0.377, Opus 5.5 $0.668. The v1 split (Sonnet main line, Haiku doubts) is $0.214.
- **Caching saves only 5–21%, and only after restructuring.** v1 prompts shift every Turn: the doubt summary is appended, old Turns get clipped, and doubt prompts are single strings. Output plus thinking is about 63% of the Sonnet bill, so answer length and effort level matter more than caching.
- **Per month at one Lesson a day:** about $2.70 (Haiku 4.5), $6.40 (the v1 split), $11 (Sonnet 5) or $20 (Opus 5.5) per student. Multiply by 100 for 100 students.
- **Pro/Max share:** not documented. Plans have 5-hour and weekly windows, not a token allowance. Usage past the limit is billed "at standard API rates".
- **New models:** Haiku 5.5 ($0.10 / $0.50 per million tokens) and Sonnet 5.5 are now current, and Sonnet 5 and Haiku 4.5 are legacy. Haiku 5.5 would run a whole Lesson for about $0.014.
- **Biggest uncertainty:** thinking tokens. Each extra 1k per call adds $0.23 per Lesson on Sonnet and $0.46 on Opus.
