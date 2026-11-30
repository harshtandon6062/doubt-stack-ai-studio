# Ticket 21: two-hour subprocess lifetime

**Passed, 2026-11-30.** Ran `node .scratch/doubt-stack-v2/research/context-plumbing/probes/lifetime.mjs 7200` using the pinned Claude Code 2.1.332 launcher, Haiku (`claude-haiku-5-5`), existing Pro login, stream-json stdin, and `DISABLE_COMPACT=1`. [Recorded evidence](results/lifetime.json): PID 9354 started at 14:08:52.919 UTC, returned `READY` at 2.180 s, then `ORCHID` at 7,207.466 s after the scheduled 7,200-second idle. Both results succeeded; exit was 0 at 7,208.008 s, with no signal, harness timeout, stderr, or compaction records. The same subprocess was therefore usable for **at least 2 h 7.466 s**, not proven to have infinite lifetime.

All memory figures are KiB from that Claude PID's `/proc/.../smaps_rollup`:

| Measurement | RSS | PSS |
| --- | ---: | ---: |
| Sampled peak, including responses | 200,160 | 197,542 |
| Idle median | 188,792 | 186,174 |
| Idle range | 186,532–191,808 | 183,914–189,190 |
| Last idle sample, at 7,146.746 s | 191,808 | 189,190 |

Idle statistics use the 119 samples before the scheduled follow-up. The 120th `idle-sample` occurred during that request and is excluded. Sixty-second sampling can miss transient peaks and does not measure the whole process tree or a realistic large context.

Supervision directly confirmed stdin remained open at 115 m 43 s; the [probe](probes/lifetime.mjs) closes it only after the second result. The successful follow-up confirms authentication still worked, without establishing whether credentials refreshed. Both owned processes were absent after completion; no orphan remained.

The [first attempt](results/lifetime-interrupted.json) was interrupted by the host restart at 14:00:27 UTC, not a Claude timeout. This single replacement run completed without another restart. Anthropic's [official hosting limitations](https://code.claude.com/docs/en/agent-sdk/hosting#known-limitations) state there is no top-level session timeout; its [resource guidance](https://code.claude.com/docs/en/agent-sdk/hosting#resources) warns that memory grows with session length and tool activity. This tiny, compaction-disabled experiment supports a two-hour lower bound under the tested conditions only.
