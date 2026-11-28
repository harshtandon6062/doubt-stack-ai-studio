# Which platform?

Type: grilling
Status: claimed
Blocked by: 01, 02, 05, 08, 11
Map: [Doubt Stack v2](../map.md)

## Question

What does v2 run on?

Candidates:
- stay a claude.ai artifact
- a web app on the Claude API (own key or bring-your-own)
- a local server driving the user's installed `claude` CLI, the way T3 Code does
- a fork of T3 Code with its chat UI replaced by a reading view (see [Could v2 be a fork of T3 Code?](11-fork-t3-code.md))
- a Claude Code mod
- a mix, for example an artifact for the phone plus something richer on the laptop

Weigh: the audience decision; web search; phone use (nice to have, not a must); persistence and reloads; cost; how much server Harsh has to run; and how stable the platform is.

If the platform changes, note what moves with it: prompts in v1 are built by reading the rendered page, and anchors are stored as positions in the rendered page. Whether to put a seam between the app's own logic and the platform (asking Claude, saving Lessons) is part of this decision only if more than one platform is chosen.
