# Watch scanner — throwaway ticket 19 experiment

Question: do evidence-backed flags catch useful mistakes without burying them in noise, and can Sonnet replace Opus as judge?

Run with the pinned, signed-in Claude CLI already used by the test version:

```sh
node .scratch/doubt-stack-v2/prototypes/watch-test/scan.mjs
node .scratch/doubt-stack-v2/prototypes/watch-test/report.mjs
```

`LESSONS_DIR` and `CLAUDE_BIN` can override the local paths. The scanner reads only the original 11 Lessons dated 28–29 November from `~/DoubtStack/`; it never changes them. Haiku extracts candidates, then Opus 5.5 and Sonnet 5.5 judge the same full Source and saved tutor answers independently. Two Lesson pipelines run concurrently. No models may read files, write files, run shell commands or use connectors; judges can search/fetch public web pages. The CLI runs in an empty scratch directory. Calls time out at four minutes and do not auto-retry. A failed/incomplete scan is not an empty verdict.

All private model inputs/results and tool traces stay in ignored `runs/`. Successful calls are cached there: use a new/empty runs directory after changing the corpus, prompts or settings. The model IDs, prompts, timings and token accounting are recorded by the script/results. The API-equivalent dollar estimates are not Pro-plan charges.

`review.md` is the shareable review sheet, with the exact flags, evidence, per-Lesson token/time records and Harsh’s recorded grades from `grades.json`. All nine flags are graded: Sonnet has five real catches and three trivial flags, Opus one trivial flag; neither has a false flag. The result supports opt-in Watch with Sonnet as the tested candidate; ticket 10 decides release scope. Regenerating the report preserves these grades. Zero flags cannot establish recall. This small natural corpus has no known-error baseline, and the 12-candidate extraction cap may miss mistakes. A structural evidence gate cannot establish that two quoted statements actually contradict each other.

This is not production code and is not wired into the extension. It stays in its own folder on main, per this repo’s one-branch agreement.
