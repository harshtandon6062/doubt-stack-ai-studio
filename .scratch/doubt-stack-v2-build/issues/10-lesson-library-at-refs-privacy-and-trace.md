# 10: Lesson library, `@` references, cross-Lesson reading, privacy gating, and "What I did" trace

**What to build:** Give every Lesson an explicit library of reachable context (files, read-only local folders, pictures, other Chats, other Lessons, read-only GitHub repos) selectable via `@` references, enable cross-Lesson reading by default, enforce deterministic private-vs-public Lesson WebFetch rules, and surface a full "What I did" trace on every Tutor answer.

**Blocked by:** 01: Core v2 foundation — live Shadow DOM cards, panel fallback, and extension-owned approvals

**Status:** ready-for-agent

**Spec:** [Doubt Stack v2 Specification](../../doubt-stack-v2/spec.md)

- [ ] Each Lesson has a Lesson library supporting attached single files (snapshotted into `<lessonDir>/files/`, or linked by path if very large), attached local folders/repos (path stored in Lesson metadata, read-only in place; T3 project folders attached only after explicit student confirmation), captured pictures, snapshotted other Chats, other Lessons, and connectors.
- [ ] Typing `@` in any Doubt or Follow-up input opens a lightweight picker listing library items by stable numbered handle (e.g. `@pic-4`, `@file-2`) and title with **no thumbnails**; the Tutor receives a compact library index and reads items only when needed, never writing to the student's folders.
- [ ] Reading other saved Lessons is a Setting (on by default): when on, the Tutor sees a list of saved Lessons (same-Topic Lessons listed first) and can read them read-only with each read logged in the trace; when off, only explicitly attached or `@`-referenced Lessons are readable.
- [ ] Read-only GitHub access runs strictly through fixed read-only `gh` commands executed by the helper on behalf of the Tutor ("file X from repo Y") so the Tutor/sandbox never receives GitHub tokens or arbitrary `gh` access.
- [ ] A Lesson is automatically classified `private` when its Source is private (AI Chat, email, Google Doc, local PDF, T3 thread) or any private library item is attached (local files/folders, connectors, other Lessons), determined at attach time so behavior never changes mid-Turn; public web pages and public GitHub repos alone stay `public`.
- [ ] WebSearch always runs without asking in every Lesson; WebFetch opens without asking in `public` Lessons and in `private` Lessons for URLs from the student's question, Tutor WebSearch results, or captured Chat web-search citations, while prompting Allow/Deny in extension-owned panel UI for all other URLs in `private` Lessons.
- [ ] Read/Glob/Grep enforce read-only boundaries (never using `--add-dir` for read-only folders) and explicit secret denies (`.env`, `.env.*`, `*.pem`, `*.key`, `id_rsa*`, `id_ed25519*`, `.ssh`, `.aws`, `.config/gh`, `.git-credentials`, `.netrc`, `.npmrc`) inside every readable root.
- [ ] Every Tutor Turn saves a trace file (`traces/<turnId>-a<attempt>.json`) and exposes a "What I did" drawer showing context sent, Tutor thinking, each tool call and result, Allow/Deny decisions, `scratch/` writes, and blocked network calls.
- [ ] Verified offline via the fake Tutor binary and a fake `gh` binary testing `@` references, cross-Lesson read toggling, private-vs-public WebFetch auto-allow vs panel prompt rules, secret-file denies, and "What I did" trace contents.
