# Personal tool, product, or personal first?

Type: grilling
Status: resolved
Blocked by: 03, 04
Map: [Doubt Stack v2](../map.md)

## Question

Who is v2 for: only Harsh, other people as a product, or Harsh first with a product kept possible?

Decide with the facts from [Is a product that runs on each user's own Claude plan allowed?](03-product-terms.md) and [What does a typical Lesson cost on the paid API?](04-api-cost.md) in hand. If it's a product or personal-first, settle what "product" means here (shared with friends, free for students, paid), since that decides which payment paths stay open for the platform choice.

## Answer

**Personal tool first, with sharing to friends kept possible.** Grilled with Harsh on 8 Nov 2026.

1. **Who it's for:** v2 is built for Harsh. When his own experience and easy sharing pull apart, his experience wins. Sharing only breaks ties between platforms that suit him about equally. Making sharing a hard requirement would have quietly picked the artifact (the only route a friend can pick up in minutes) before the platform ticket weighed it.
2. **What "sharing" means:** friends using it on their own Claude plan or key. Harsh pays nothing and supports no one. A free service for students (Harsh or a sponsor paying the API) and a paid product are out of scope for this map; either would be a fresh effort.
3. **How Harsh pays:** his Claude **Pro** subscription is preferred, with **bring-your-own-key (BYOK) kept open as a fallback** if none of the Pro-plan platforms work out (amended 26 Nov 2026; originally Pro only with no API key). A hosted API app where Harsh pays for others remains ruled out. The artifact, a local app driving `claude -p`, Claude Code mods or plugins, and (as a fallback) a BYOK web app stay in the running. Running `claude -p` or a mod for himself is ordinary personal use, so the 12 Nov Usage Policy change doesn't touch it. It matters only if he hands a `claude -p` app to friends.
4. **Token budget:** Harsh doesn't hit Pro's limits today. v2 should be careful with tokens but not at much cost to answer quality: quality wins unless the saving is large and the loss small. It is a goal for the context model to balance, not a hard cap.

Facts used, from [Is a product that runs on each user's own Claude plan allowed?](03-product-terms.md) and [How does the artifact behave on a weak phone](02-artifact-on-phone.md), whose apparent conflict both hold: a friend opening an "Anyone with the link" artifact can ask on their own plan but can't save to its `db` (outside Harsh's organization they hold `view`); email invites from outside the organization lose the Claude features; every viewer needs a Claude account (18+); declaring `mcp` for search blocks public-link sharing.

