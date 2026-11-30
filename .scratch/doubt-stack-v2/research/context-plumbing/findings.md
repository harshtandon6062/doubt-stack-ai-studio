# Context plumbing on Claude Code 2.1.332

Research for [ticket 21](../../issues/21-context-plumbing-checks.md), completed 30 Nov 2026. The two-hour idle/resume check and ticket 10's growing-log follow-up passed. A final bounded plan-meter trial supports a caching benefit; the exact Pro allowance formula remains unquantified.

## What changes in the context design

- **Disable compaction explicitly.** Use `DISABLE_COMPACT=1` for the Tutor, alongside `--disable-slash-commands`. The latter alone leaves automatic compaction enabled.
- **The proposed second bookmark for the doubt log does not fit.** On the Pro login, two caller-supplied one-hour bookmarks produce HTTP 400 (five total markers); three produce six total markers. One Source bookmark works, including six consecutive Sonnet turns. A later fresh-process probe also confirms ticket 10's preferred layout: one bookmark at the end of the append-only doubt log reuses the previous Source and log when an entry is appended. Keep one explicit stable-prefix bookmark at most; do not promise independent Source, chapter and log bookmarks.
- **Cache hits are real; the plan meter supports a caching benefit, with no exact discount formula.** After two throttled attempts, a cooled-down trial succeeded with slower reads. The meter moved less for a seed plus cached rereads than for a fresh-heavy batch, but the first batch was mixed and meter precision/delay limit the inference. API list-price estimates are not subscription percentages.
- **The tested child restrictions and approval routing hold.** A child could read its allowed fixture, but explicit secret-file denies, the restricted directory boundary, and a host-denied WebFetch all held. Tool events carry the parent IDs needed for nesting.
- **Keep the current cap of four and ten-minute idle eviction as initial policy.** Four initialized processes used a measured peak of about 736 MiB summed RSS / 497 MiB summed PSS in this small workload. This is not a bound for long tool-heavy sessions. The same subprocess answered correctly after a two-hour idle interval with stdin open.

These are research recommendations for the spec; no application behavior was changed.

## Method and scope

The installed binary reports **2.1.332** and SHA-256 `a2df1f41bb00250992926420d0063f89b127cb81abdd284dbefb80c50ff1d026`. `auth status` confirmed `claude.ai`, `firstParty`, and `pro`; account identity was not retained. See [environment.json](results/environment.json).

Live calls ran from temporary folders with synthetic text/files, the existing Pro login, `--restricted`, strict MCP isolation, stream-json input/output, a custom system prompt, stdio permission handling, and no session persistence. Most calls used Haiku 5.5; bookmark acceptance was also checked on the default Tutor, Sonnet 5.5. Explicit settings were passed through `--settings`, since restricted mode excludes ordinary user/project settings.

The [documentation research](documentation.md) cites current first-party sources and separately pins the public SDK wrapper source. Current docs are supporting evidence, not proof of the pinned binary's behavior. Mock-server request capture below uses a fake API credential and forces one-hour TTLs: it is a different route from Pro, and is labeled accordingly.

## 1. Compaction controls

The CLI's `initialize` and `get_context_usage` control requests gave these results without an inference call:

| Launch change | Automatic compaction | `/compact` listed with commands enabled |
| --- | --- | --- |
| None | On; 1M window, 967,000 threshold | Yes |
| `DISABLE_AUTO_COMPACT=1` | Off | Yes |
| `DISABLE_COMPACT=1` | Off | No |
| `--settings '{"autoCompactEnabled":false}'` | Off | Yes |
| `CLAUDE_CODE_AUTO_COMPACT_WINDOW=100000` | On; 100,000 window, 67,000 threshold | Yes |
| `--disable-slash-commands` alone | On; 1M window, 967,000 threshold | No (empty command list) |

Evidence: [control results](results/control-default.json), [automatic-only switch](results/control-disable-auto.json), [all-compaction switch](results/control-disable-all.json), [setting](results/control-setting-off.json), [window](results/control-window.json), [slash-command flag](results/control-slash-disabled.json).

I then sent a short study exchange followed by `/compact`. The default launch and `DISABLE_AUTO_COMPACT=1` both emitted a manual `compact_boundary`. `DISABLE_COMPACT=1` and the slash-disabled launch emitted no boundary and returned that `/compact` was unavailable. See [default](results/compact-command-default.json), [automatic-only disabled](results/compact-command-disable-auto.json), [all disabled](results/compact-command-disable-all.json), and [slash disabled](results/compact-command-slash-disabled.json).

Thus print mode itself does **not** make manual compaction unavailable. The helper's flags do. The off states and command dispatch were checked; I did not fill a real million-token context to force automatic compaction. Official [environment variable semantics](https://code.claude.com/docs/en/env-vars#variables) agree with the observed controls. Disabling compaction does not remove the model's context limit: the helper must still budget and rebuild context itself.

## 2. Cache bookmarks: three built in on the tested initial Pro request

The real server returned:

| Caller bookmarks | Haiku result | Sonnet result |
| --- | --- | --- |
| 0 | First turn and follow-up succeeded; warm history hit cache | Not needed as a separate control |
| 1, all `ttl:"1h"` | Both turns succeeded | Six turns succeeded |
| 2, all `ttl:"1h"` | HTTP 400: maximum four, **found five** | Same error |
| 3, all `ttl:"1h"` | HTTP 400: maximum four, **found six** | Not repeated after the two-marker failure reproduced |

Evidence: [zero](results/cache-live-0.json), [one](results/cache-live-1.json), [two](results/cache-live-2.json), [three](results/cache-live-3.json), [Sonnet two](results/cache-sonnet-2.json), [Sonnet one, six turns](results/cache-sonnet-1-six-turns.json).

The second and third caller markers are not harmlessly ignored: they contribute to the server's rejected count. Subtracting the supplied markers gives **three Claude Code markers on these initial Pro requests**, leaving **one** tested caller slot. A Sonnet follow-up read roughly 16k cached tokens rather than rewriting the Source. All successful cache creations in those main turns were one-hour entries.

A local [mock wire probe](probes/mock-wire.mjs) found two system-block markers and one message marker on its initial request. Its following request used four built-in markers, and it preserved caller markers too: [zero](results/mock-cache-0.json), [one](results/mock-cache-1.json), [three](results/mock-cache-3.json). **Do not transfer that mock warm count to Pro:** the mock used a fake API key and a different endpoint; the real Pro one-marker run succeeded for six turns. Marker placement is dynamic, not a contractual spare-slot API. The four-marker API ceiling is documented in [prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching#explicit-cache-breakpoints).

For the spec: use a stable Source and append-only log with one explicit one-hour marker at the end of the log, as verified below. With an empty log, place it at the end of the Source. A large Source's table of contents/chapter must share that prefix strategy, not assume additional marker slots. Keep an automatic-cache-only fallback. If a retained process has caller markers in its history, a marker-related 400 may require **restarting and rebuilding without those markers**; appending an unmarked retry does not remove historical markers. Check `is_error` as well as `subtype`: these API failures were emitted as `subtype:"success", is_error:true`.

### Ticket 10 follow-up: moving the single bookmark to the end of the log

**Passed on Sonnet 5.5 and the pinned build, using a fresh process for every request.** [The probe](probes/log-lookback.mjs) sent one Source block, three separate doubt-entry blocks, the sole one-hour marker on the last entry, and a changing tail. The following fresh process appended an entry, removed the marker from the former last entry and put it on the new last entry. A third process repeated the append. Rules, tool inventory, cwd, Source and prior entry text stayed stable. [Recorded results](results/log-lookback.json):

| Request | Cache-read tokens | Cache-write tokens |
| --- | ---: | ---: |
| Seed: Source + three entries | 0 | 31,435 |
| New process: append entry four, change tail | 31,066 | 3,425 |
| New process: append entry five, change tail | 34,121 | 3,425 |
| Control: change Source, retain five entries | 3,620 | 33,929 |

All four returned `OK`, with one-hour cache writes and no API errors. The growing hit count and near-one-entry writes show reuse of the previous Source **and log**, rather than rewriting the whole log. Changing the Source invalidated the later log too, as prefix caching predicts. This validates ticket 10's end-of-log bookmark for the tested append pattern; the Source-only fallback is not needed for that pattern. It does not establish arbitrary lookback distance: keep appends within the API's documented 20-block lookup or handle a miss/rebuild, and remember that collapsing, deleting or changing earlier entries invalidates later cached content.

## 3. Pro allowance: a measured indication of benefit, no exact formula

Actual token counters prove reuse. In the second bounded Sonnet trial, a fresh synthetic Source wrote 27,649 tokens and read 1,083; each of three identical fresh-process re-reads read 28,732, wrote zero, and output four tokens. This also shows useful cache reuse across separate CLI processes under that fixture/configuration.

I attempted to pair those counters with the CLI's own `/api/oauth/usage?skip_spend=1` meter. It returned integer percentages, then HTTP 429. The first trial obtained a 10% to 11% reading around a seed and a warm call, but had no comparable cold batch and no control for delayed accounting. A slower trial started at 15%, ran the seed plus three confirmed warm reads, then its next meter read after 45 seconds was also throttled. I stopped rather than consuming more allowance without a readable meter. See [first trial](results/pro-allowance-initial.json) and [slower trial](results/pro-allowance.json). No authorization headers or credential values are saved.

**Those first two attempts did not establish a Pro discount ratio or a controlled cold-versus-warm percentage comparison.** The official Help Center describes reduced allowance for cached **project** content; that scope does not establish the Claude Code Pro weighting formula ([usage best practices](https://support.claude.com/en/articles/9797557-usage-limit-best-practices)). Code's docs describe rereads at a cached rate and distinguish API list-price estimates from subscription bars ([costs](https://code.claude.com/docs/en/costs#using-the-usage-command), [long sessions](https://code.claude.com/docs/en/costs#why-usage-climbs-in-a-long-session)).

### Final bounded meter trial after cooldown

After the two-hour soak, I retried with at least 65 seconds between usage-meter reads; those reads succeeded. All calls used Sonnet, a synthetic ~28.7k-token Source, fresh processes, one one-hour Source bookmark, the same cwd/rules/tools, and four output tokens per call. [Final meter trial](results/pro-allowance-final.json):

| Batch | Cache-write tokens | Cache-read tokens | Five-hour meter |
| --- | ---: | ---: | --- |
| Baseline | — | — | 36% |
| One new Source, then three identical cached rereads | 28,734 | 86,202 | 37% (+1 percentage point) |
| Three new Sources | 82,951 | 3,249 | 41% (+4 percentage points) |

Each call also had two fresh input tokens. The three warm rereads each wrote zero and read 28,734 cached tokens. The three new-Source calls each wrote about 27.65k and read only the 1,083-token system prefix. The trial stopped at its pre-set five-percentage-point allowance budget, before its planned final warm-only batch.

**Interpretation:** the meter movement is consistent with cached rereads consuming less Pro allowance than processing new Sources, even though the mixed seed-plus-warm batch included a cold seed. This is useful evidence for a caching benefit on this login, not a controlled per-token weighting measurement. The compared batches differ in composition, the meter is integer-valued, reporting may lag, unrelated account activity cannot be excluded, and the fresh-heavy calls create one-hour caches rather than disabling caching entirely. Do not derive a 4×, 10× or other precise multiplier from these readings. No meter 429 was encountered in this final trial.

Design consequence: use caching, but do not size Pro capacity by a claimed 10%/5% weighting or treat cache reads as free. A precise quota formula remains unknown; a later quantitative study would need isolated account activity, pure matched cold/warm batches, finer meter resolution, and reporting-delay control.

## 4. Subagents under lockdown

I supplied a custom child whose requested tools included Read, WebFetch, Bash and Write. The launch explicitly denied Bash/Write/Edit and `Read(**/.env)`, allowed file reading in the temporary Lesson directory, and routed unresolved approvals to stdio. Both [default output](results/subagent-default.json) and [forwarded output](results/subagent-forward.json) recorded:

1. `Read allowed.txt` succeeded and returned the synthetic fixture.
2. Reading `.env` was rejected by the inherited permission settings.
3. Reading a synthetic file outside the working directory was rejected specifically by `--restricted`.
4. WebFetch produced a host `can_use_tool` request with `agent_id` and `tool_use_id`. The host replied deny on its `request_id`; the matching child tool result contained that denial.
5. Bash/Write were absent according to the child; there was no call to either. This last observation is inventory/report evidence, not an attempted forbidden write.

The Agent call is top-level (`parent_tool_use_id:null`); child tool-use/result messages identify its tool-use ID as `parent_tool_use_id`. Join individual results by `tool_use_id`. Approval requests carry `agent_id`, so retain the Agent/task identity mapping too. This is enough to render one child level of the “What I did” trace ([documented stream relationship](https://code.claude.com/docs/en/headless#follow-subagent-messages)). Deeper child spawning was not tested.

In this build both runs launched the child asynchronously, even though the prompt requested foreground work, and both emitted final child text plus empty thinking frames. Do not rely on “the default stream never contains child text” or interpret the parent's first `result` as proof that child work is complete. The CLI continued with the child report. Explicit `--forward-subagent-text` is available, but these runs do not isolate a behavioral difference for it.

The parent init inventory differed from the explicit custom child's tools (the child still attempted WebFetch). Therefore specify child tool policy deliberately, keep explicit deny rules and the host permission handler, and do not treat the parent tool list alone as the entire boundary. These checks did not retest ticket 20's Bash OS sandbox, network-domain policy, or every child permission mode.

## 5. Process memory and lifetime

[memory.json](results/memory.json) records `/proc/<pid>/smaps_rollup` every 200 ms for four initialized CLI processes. One process completed five turns, including a synthetic Source request with about 79k input tokens; three stayed initialized with stdin open. The host had 15.34 GiB RAM. The observed peaks were:

- Summed RSS: 753,984 KiB (736.3 MiB).
- Summed PSS: 509,036 KiB (497.1 MiB), accounting for shared mapped pages.
- Largest single process RSS in that run: 197,032 KiB (192.4 MiB).

The earlier one-process soak started around 207 MiB RSS. RSS can double-count shared binary pages, so the four-process PSS figure is useful alongside RSS. This workload had no Bash subprocess tree, browser, connectors or heavy subagent work; it is not a worst-case ceiling. Official hosting guidance budgets 1 GiB per fresh agent as a starting allocation and warns that history/tool activity grows memory ([resources](https://code.claude.com/docs/en/agent-sdk/hosting#resources)).

**Policy recommendation:** retain four live processes initially, keep ten-minute idle eviction, and rebuild from saved Turns after eviction/restart. Treat those as tunable helper policies, not Claude deadlines. Avoid evicting a process while it has active child work. Reserve additional memory for tools and lower the cap under pressure.

Official hosting docs explicitly report no top-level session timeout ([known limitations](https://code.claude.com/docs/en/agent-sdk/hosting#known-limitations)). Cache TTL and the five-hour allowance window are different concepts from process lifetime. That documentation is stronger evidence about intended lifetime than any finite soak can provide.

The initial two-hour attempt was interrupted after a little over five minutes: the host rebooted at **14:00:27 UTC**. The process/session disappeared without its exit record or second answer. [Interrupted observations](results/lifetime-interrupted.json) preserve that fact; it must not be called a five-minute Claude timeout. The replacement [two-hour experiment](lifetime.md) passed: the same subprocess returned `READY`, idled for 7,200 seconds with stdin open, then returned the remembered word `ORCHID`. It exited 0 after 7,208.008 seconds, with no timeout, stderr or compaction. [Final evidence](results/lifetime.json) records a sampled peak of 200,160 KiB RSS / 197,542 KiB PSS, and idle medians of 188,792 / 186,174 KiB. Authentication still worked for the follow-up. This is a measured two-hour lower bound with tiny prompts and compaction disabled, not a proof of unlimited lifetime or a worst-case memory bound. No owned process remained after completion.

## Reproducing the checks

All probes live in [probes](probes/runner.mjs). Run from this repository; they create temporary synthetic fixture directories. The binary can be overridden with `CLAUDE_BIN`. Live calls consume the existing plan's allowance.

```bash
node .scratch/doubt-stack-v2/research/context-plumbing/probes/control.mjs disable-all
node .scratch/doubt-stack-v2/research/context-plumbing/probes/compact-command.mjs disable-auto
node .scratch/doubt-stack-v2/research/context-plumbing/probes/cache-live.mjs 2
node .scratch/doubt-stack-v2/research/context-plumbing/probes/mock-wire.mjs cache 1
node .scratch/doubt-stack-v2/research/context-plumbing/probes/log-lookback.mjs
node .scratch/doubt-stack-v2/research/context-plumbing/probes/subagent.mjs
node .scratch/doubt-stack-v2/research/context-plumbing/probes/memory.mjs
node .scratch/doubt-stack-v2/research/context-plumbing/probes/lifetime.mjs 7200
```

`PROBE_MODEL=sonnet` selects Sonnet for `cache-live.mjs`; an optional output path and turn count follow its marker count. `pro-allowance.mjs` is a bounded workload harness with an optional output path. The first two attempts hit meter throttling; the final trial succeeded after cooldown and with reads at least 65 seconds apart, then stopped at its five-percentage-point budget. Do not repeatedly invoke it to work around a 429.
