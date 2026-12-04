# 12: Read-only connectors and subagents

**What to build:** Allow the student to opt into read-only claude.ai connectors (Gmail, Google Drive, Google Calendar, Google Sheets, Claude Docs) with strict per-call panel approval, and opt into subagents (the Agent tool) for parallel tool/verification work with inherited safety boundaries and nested trace visibility.

**Blocked by:** 10: Lesson library, `@` references, cross-Lesson reading, privacy gating, and "What I did" trace

**Status:** ready-for-agent

**Spec:** [Doubt Stack v2 Specification](../../doubt-stack-v2/spec.md)

- [ ] Read-only connectors (Gmail, Google Drive, Google Calendar, Google Sheets, Claude Docs) are off by default with an on/off toggle per Lesson or question; enabling a connector marks the Lesson `private` at attach/enable time.
- [ ] When connectors are enabled, the helper launches `--restricted` without `--strict-mcp-config`, waits for `mcp_status` readiness before sending the Turn, enforces an explicit **allowlist** of read-only MCP tool names (blocking every send, draft, write, delete, or label tool), routes every call through extension-owned side-panel Allow/Deny approval, and records connector reads in "What I did" without writing mail/connector contents into saved Lesson files.
- [ ] Subagents (the `Agent` tool) are a Setting (off by default); when enabled, child agents are launched with explicit child tool policies inheriting directory boundaries, secret-file denies, and stdio panel approval routing.
- [ ] The helper tracks background subagent completion separately from the parent's initial `result` frame (never prematurely closing or evicting a warm process while child work is running) and correlates child tool calls, results, and approvals via `parent_tool_use_id`, `tool_use_id`, and `agent_id`.
- [ ] The "What I did" trace displays subagent tool calls, results, and approvals nested cleanly under their parent Agent call.
- [ ] Verified offline via the fake Tutor binary simulating `mcp_status`, read-only connector tool approvals/denials, disallowed write-tool filtering, and nested `parent_tool_use_id`/`agent_id` subagent streams.
