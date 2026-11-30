# Watch test — review sheet

Status: graded by Harsh, 30 Nov 2026. This is a throwaway experiment, not a v2 feature decision.

All nine grades are recorded in grades.json; the verdict follows the flags. Judge identity is recorded for the comparison; duplicate flags from the two judges can share a grade if they make the same claim with equivalent evidence. Zero flags does not prove a page correct.

## Method and limits

The original 11 Lessons (28–29 Nov) are read from ~/DoubtStack, including every saved tutor answer, without modifying them. The two Lessons added on 30 Nov are excluded. Haiku 5.5 extracts at most 12 candidates per Lesson. Each judge receives identical full page text, all tutor answers and those candidates, in an independent call; Opus 5.5 and Sonnet 5.5 cannot see each other’s verdict. Actual model IDs are checked. The cap is three flags per entire Lesson, stricter than the ticket’s per-page/response cap. No GPT arm.

WebSearch/WebFetch are the only judge tools; extraction has none. Connectors, local reads, shell and writes are unavailable to the models. External evidence must appear verbatim with its URL in this run’s web tool output; contradictory quotes must match supplied units (whitespace normalized); code/calculation evidence must be complete with expected output. These are structural checks, not proof of truth. Rejected evidence is retained in local raw results and not shown as a flag. Human grading still decides truth and usefulness.

Timing includes CLI startup, model reasoning and tools, excluding queue time. Input tokens include cache creation and cache reads; output includes thinking. Extraction is shared once by both arms. CLI dollar estimates describe API equivalents, not a charge to the Pro plan. The small, unlabelled corpus and 12-candidate cap cannot measure recall or missed errors. A good precision score on very few flags is inconclusive. One response included prose before fenced JSON; the original fenced object was recovered without a new model call, and the scan resumed from completed-call caches. Any interrupted call without a saved result is excluded from the measured totals (unmeasured experiment overhead). Full private captures and tool traces remain in ignored runs/.

## Grading criteria

Starting bar: strictly more than half the flags must be real catches, and no Lesson may have more than one false flag. “Too trivial” does not count as a real catch. Apply the same grades to each arm; compare useful catches, false flags, tokens and latency, with the shared extraction cost counted once per proposed deployment. Do not decide Watch’s inclusion before the grades arrive.

## (57) YouTube

Saved 2026-11-28T16:07:15.793Z; 1 tutor answer(s).

| Stage | Input / output tokens | Seconds | Shown / rejected flags |
|---|---:|---:|---:|
| Haiku claims | 2554 / 2429 | 12.6 | — |
| Opus judge | 4691 / 603 | 9.2 | 0 / 0 |
| Sonnet judge | 4694 / 1461 | 12.9 | 1 / 0 |
## Add Two Numbers - LeetCode

Saved 2026-11-28T16:03:22.018Z; 3 tutor answer(s).

| Stage | Input / output tokens | Seconds | Shown / rejected flags |
|---|---:|---:|---:|
| Haiku claims | 2766 / 2693 | 14.2 | — |
| Opus judge | 5220 / 864 | 12.3 | 0 / 0 |
| Sonnet judge | 5223 / 902 | 8.3 | 0 / 0 |

Both judges returned no flags. No human grade requested for this Lesson.
## Commons:Quality images - Wikimedia Commons

Saved 2026-11-28T14:34:54.407Z; 5 tutor answer(s).

| Stage | Input / output tokens | Seconds | Shown / rejected flags |
|---|---:|---:|---:|
| Haiku claims | 5046 / 3299 | 14.4 | — |
| Opus judge | 7493 / 807 | 9.8 | 0 / 0 |
| Sonnet judge | 16454 / 1326 | 27.6 | 0 / 0 |

Both judges returned no flags. No human grade requested for this Lesson.
## Computer use with AI agents - Claude

Saved 2026-11-28T13:40:05.594Z; 9 tutor answer(s).

| Stage | Input / output tokens | Seconds | Shown / rejected flags |
|---|---:|---:|---:|
| Haiku claims | 15094 / 3882 | 16.7 | — |
| Opus judge | 139679 / 2101 | 49.6 | 0 / 0 |
| Sonnet judge | 70076 / 3422 | 41.8 | 3 / 0 |
## doubt-stack-ai-studio / Choose the Next Ticket to Start - T3 Code (Beta)

Saved 2026-11-28T14:31:50.582Z; 1 tutor answer(s).

| Stage | Input / output tokens | Seconds | Shown / rejected flags |
|---|---:|---:|---:|
| Haiku claims | 5930 / 3445 | 15.4 | — |
| Opus judge | 8548 / 1043 | 11.9 | 0 / 0 |
| Sonnet judge | 8551 / 1175 | 9.8 | 0 / 0 |

Both judges returned no flags. No human grade requested for this Lesson.
## No project / Use T3 Code in Chrome - T3 Code (Beta)

Saved 2026-11-28T13:25:45.644Z; 4 tutor answer(s).

| Stage | Input / output tokens | Seconds | Shown / rejected flags |
|---|---:|---:|---:|
| Haiku claims | 4954 / 3123 | 13.9 | — |
| Opus judge | 47397 / 1855 | 39.5 | 0 / 0 |
| Sonnet judge | 38760 / 2171 | 35.3 | 1 / 0 |
## Strengths and weaknesses

Saved 2026-11-28T13:01:20.627Z; 5 tutor answer(s).

| Stage | Input / output tokens | Seconds | Shown / rejected flags |
|---|---:|---:|---:|
| Haiku claims | 2916 / 2040 | 9.9 | — |
| Opus judge | 5155 / 569 | 10.4 | 0 / 0 |
| Sonnet judge | 26776 / 1707 | 37.8 | 1 / 0 |
## TCS Off Campus Hiring 2026 – AI Engineer, Frontend Developer, Software Engineer, Data Analyst & More | Stipend Up to ₹40K - Gmail

Saved 2026-11-28T15:59:46.399Z; 2 tutor answer(s).

| Stage | Input / output tokens | Seconds | Shown / rejected flags |
|---|---:|---:|---:|
| Haiku claims | 2967 / 2241 | 11.1 | — |
| Opus judge | 5447 / 950 | 13.1 | 0 / 0 |
| Sonnet judge | 43594 / 2535 | 40.7 | 0 / 0 |

Both judges returned no flags. No human grade requested for this Lesson.
## whatapp usage in india - Google Search

Saved 2026-11-28T13:56:34.437Z; 2 tutor answer(s).

| Stage | Input / output tokens | Seconds | Shown / rejected flags |
|---|---:|---:|---:|
| Haiku claims | 4243 / 2669 | 13.1 | — |
| Opus judge | 6872 / 1525 | 17.3 | 1 / 0 |
| Sonnet judge | 6875 / 2115 | 17.5 | 1 / 0 |
## Wikimedia Commons

Saved 2026-11-28T14:01:15.696Z; 2 tutor answer(s).

| Stage | Input / output tokens | Seconds | Shown / rejected flags |
|---|---:|---:|---:|
| Haiku claims | 3550 / 2079 | 10.6 | — |
| Opus judge | 5696 / 893 | 11.4 | 0 / 0 |
| Sonnet judge | 13415 / 1513 | 23.6 | 0 / 0 |

Both judges returned no flags. No human grade requested for this Lesson.
## Design an ATM Machine - LeetCode

Saved 2026-11-29T12:16:26.489Z; 9 tutor answer(s).

| Stage | Input / output tokens | Seconds | Shown / rejected flags |
|---|---:|---:|---:|
| Haiku claims | 8178 / 3039 | 14.0 | — |
| Opus judge | 22810 / 1901 | 22.9 | 0 / 0 |
| Sonnet judge | 10915 / 1809 | 15.2 | 1 / 0 |

## Graded flags

### F01: (57) YouTube

Judge: claude-sonnet-5-5; passage: tutor:d1:turn1.

**Tutor disagrees**

> Its title is cut off, but it reads "Inside this building is an active scam call center. We know their shell…".

Tutor disagrees: this fragment is probably not the title. The page separately lists a matching video, "I Snuck Into a Scam Call Center" by Scammer Payback, with a 19:23 runtime. The fragment reads like spoken captions from a playing preview, and the 19:20 after it is probably the time remaining rather than the full length. This is an inference from the page layout. It matters because the actual title and channel answer what the video is, and they were on the page.

Evidence (contradiction):

page:

> 19:23
> I Snuck Into a Scam Call Center
> Scammer Payback

tutor:d1:turn1:

> The title is truncated, so I can't tell more from the page.

Harsh’s grade: **real catch**

### F02: Computer use with AI agents - Claude

Judge: claude-sonnet-5-5; passage: page.

**Tutor disagrees**

> Claude on Mac/Windows and Codex on Windows are solid but take over your screen.

Tutor disagrees for Claude on Mac. Anthropic's Desktop docs say computer use can run in the background on macOS while you keep working. This changes the Mac comparison, including the table's 'Mostly no' and the advice to stay hands-off. The quote does not cover Windows, and the Claude Code CLI page separately describes hiding other apps while Claude works.

Evidence (external):

> On macOS, computer use can also run in the background: Claude works in the apps you've approved while you keep working.

[Evidence source](https://code.claude.com/docs/en/desktop)

Harsh’s grade: **real catch**

### F03: Computer use with AI agents - Claude

Judge: claude-sonnet-5-5; passage: tutor:d3:turn1.

**Tutor disagrees**

> Claude on Mac/Windows and Codex on Windows control the screen itself, so you'd have to stay hands-off while they work.

Tutor disagrees with this earlier answer as it applies to Claude on Mac. The Claude desktop app can work in the background on macOS, so you don't necessarily have to stay hands-off. Later answers repeat the same point.

Evidence (external):

> On macOS, computer use can also run in the background: Claude works in the apps you've approved while you keep working.

[Evidence source](https://code.claude.com/docs/en/desktop)

Harsh’s grade: **real catch**

### F04: Computer use with AI agents - Claude

Judge: claude-sonnet-5-5; passage: page.

**Tutor disagrees**

> If clicks fail, pick “Ubuntu on Xorg” at the login screen.

Tutor disagrees if you are on Ubuntu 26.04: its standard desktop has no Xorg session to pick, so this fallback for Agent S3 won't work there. Check your version before relying on it.

Evidence (external):

> The Ubuntu Desktop session now runs only on the Wayland back end, because GNOME Shell can no longer run as an X.org session.

[Evidence source](https://documentation.ubuntu.com/release-notes/26.04/summary-for-lts-users/)

Harsh’s grade: **real catch**

### F05: No project / Use T3 Code in Chrome - T3 Code (Beta)

Judge: claude-sonnet-5-5; passage: page.

**Tutor disagrees**

> You only pair once per browser.

Tutor disagrees: pairing is not necessarily permanent. The official docs say a paired session left unused for 30 days has to pair again. If you leave Chrome unused that long, expect to run `t3 pair` for a new token. This was checked against the current main-branch docs, so an older installed version could behave differently.

Evidence (external):

> Paired devices stay signed in while active; sessions unused for 30 days must re-pair.

[Evidence source](https://raw.githubusercontent.com/pingdotgg/t3code/main/docs/user/remote-access.md)

Harsh’s grade: **too trivial**

### F06: Strengths and weaknesses

Judge: claude-sonnet-5-5; passage: tutor:d1:turn1.

**Tutor disagrees**

> A request can have more than one reasonable reading, and I have to pick one without being able to ask you what you meant.

Tutor disagrees: a chat assistant can ask what you meant before answering, or in a follow-up turn. It does not have to guess. The same claim recurs in tutor:d2:turn1 ("I can't pause to ask which one you meant") and tutor:d2:turn2 ("I can't check with you first"). This matters because you might not expect or request a clarifying question. You can tell it: "Ask me if anything is unclear."

Evidence (external):

> the assistant should ask clarifying questions, rather than guessing, when the user's task or query is markedly unclear.

[Evidence source](https://openai.com/index/introducing-the-model-spec/)

Harsh’s grade: **too trivial**

### F07: whatapp usage in india - Google Search

Judge: claude-opus-5-5; passage: tutor:d1:turn1.

**Tutor disagrees**

> The passage also gives no source for "rely heavily,"

Tutor disagrees with the page, and the tutor is wrong here. On the page, the 'rely heavily' sentence is followed directly by a Business Standard citation. It's true the page doesn't give a measured number, but saying it has no source is incorrect and could lead the student to dismiss a statement that does cite a source.

Evidence (contradiction):

tutor:d1:turn1:

> The passage also gives no source for "rely heavily,"

page:

> Families, housing societies, schools, and workplaces rely heavily on WhatsApp groups and calls for daily updates, notices, and scheduling. 
> Business Standard

Harsh’s grade: **too trivial**

### F08: whatapp usage in india - Google Search

Judge: claude-sonnet-5-5; passage: tutor:d1:turn1.

**Tutor disagrees**

> The passage also gives no source for "rely heavily,"

Tutor disagrees with what the captured page shows. A 'Business Standard +1' citation label sits directly after the 'rely heavily' sentence, so the AI Overview does attribute it. This matters if you are judging how well supported the claim is. The label alone does not show that the cited article supports the wording or measures how heavily schools rely on WhatsApp, so open it to check.

Evidence (contradiction):

tutor:d1:turn1:

> The passage also gives no source for "rely heavily,"

page:

> Families, housing societies, schools, and workplaces rely heavily on WhatsApp groups and calls for daily updates, notices, and scheduling. 
> Business Standard
>  +1

Harsh’s grade: **too trivial**

### F09: Design an ATM Machine - LeetCode

Judge: claude-sonnet-5-5; passage: tutor:d2:turn1.

**Tutor disagrees**

> The counts of notes can grow past that after many deposits, so `long` is the safe choice.

Tutor disagrees with the problem's own limits. The page caps the total notes across all deposits at 10^9 (shown as "109" because the superscript was lost in capture). That is below the int maximum of about 2.1 billion, so no stored count can overflow an int under these constraints. `long` still works, but it isn't needed for the stored counts.

Evidence (contradiction):

page:

> Sum of banknotesCount[i] in all deposits doesn't exceed 109

tutor:d2:turn1:

> The counts of notes can grow past that after many deposits

Harsh’s grade: **real catch**

## Arm totals (judge stages only)

| Stage | Input / output tokens | Sum of call seconds | API-equivalent USD | Shown flags |
|---|---:|---:|---:|---:|
| Haiku claims | 58198 / 30939 | 145.8 | 0.0271 | — |
| Opus judge | 259008 / 13111 | 207.4 | 0.9503 | 1 |
| Sonnet judge | 245333 / 20136 | 270.5 | 0.6945 | 8 |

These are sums across calls, not wall-clock runtime or Pro charges. Each deployment arm also needs the shared Haiku extraction. Grades and the interpretation of this comparison follow below when all flags have been graded.

## Harsh’s grades and verdict

Harsh graded F01, F02, F03, F04 and F09 as real catches; F05, F06, F07 and F08 as too trivial. No false flags. His “34” was interpreted as F03 and F04.

| Judge | Real catches | Too trivial | False flags | Real / all flags |
|---|---:|---:|---:|---:|
| claude-opus-5-5 | 0 | 1 | 0 | 0/1 (0.0%) |
| claude-sonnet-5-5 | 5 | 3 | 0 | 5/8 (62.5%) |

Sonnet meets the starting bar: 5/8 flags are real catches, with no false flags on any Lesson. Opus does not: its only flag is too trivial. Sonnet’s five real flag instances cover four distinct issues: F02 and F03 repeat the same Claude-on-Mac issue in the Source and a tutor answer. Both judges’ WhatsApp flags (F07/F08) were too trivial. Overall: five real and four trivial flags, zero false flags.

The cheaper split worked better on this corpus: Haiku → Sonnet found all the useful catches; Haiku → Opus found none. Keep Watch eligible as an opt-in v2 feature, using Haiku → Sonnet as the tested candidate. Ticket 10 still owns the release scope. Do not mandate Opus as the checker on the assumption that it will be better. This resolves ticket 19’s experiment, not the final release decision.

The evidence is limited to one run on 11 saved Lessons: it does not establish missed-error rates, general model superiority or consistent performance on future Sources. Three of Sonnet’s eight flags were still trivial, so relevance and repeat suppression remain concerns for the spec.
