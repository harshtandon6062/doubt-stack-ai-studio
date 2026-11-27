# Is a product that runs on each user's own Claude plan allowed?

Type: research
Status: resolved
Map: [Doubt Stack v2](../map.md)

## Question

If Doubt Stack became a product for other people, which ways of paying for the model are allowed by Anthropic's terms?

Background: the Agent SDK docs say: "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK." T3 Code (pingdotgg/t3code) runs a local server that drives the agent CLIs the user already has installed (Claude Code, Codex), so each user brings their own subscription.

For each path below, find what the primary sources (Anthropic's consumer terms, commercial terms, usage policy, Agent SDK and Claude Code docs, artifact sharing docs) allow, and cite the wording:
1. A published claude.ai artifact shared with others, where each viewer's own plan pays for `sample`.
2. A local app that drives the user's own installed `claude` CLI (`claude -p`), the way T3 Code does.
3. An app built on the Agent SDK that signs users in with their claude.ai account.
4. Bring-your-own API key.
5. A hosted app paying for the API itself.
6. A Claude Code mod or plugin distributed to others.

Note where the terms are unclear or would need Anthropic's approval.

## Answer

Findings: branch `research/product-terms`, file `.scratch/doubt-stack-v2/research/product-terms.md` (not merged). This is not legal advice.

1. **Shared artifact, paid by each viewer's plan: allowed, and promoted by Anthropic.** "Usage counts against each person's own plan limits rather than yours." Viewers must be signed in to Claude; share with "Anyone with the link".
2. **Local app driving the user's own `claude` CLI, the T3 Code way: a grey area.** Users may sign in to "the unmodified Claude Code binary with their own Claude subscription", but products "using the Agent SDK" (which per the docs includes `claude -p`) "should use API key authentication". A Usage Policy change taking effect on **12 Nov 2026** bans services that "route requests through consumer subscriptions". `--bare` is also set to become the default for `-p`, and it doesn't read the subscription login. Ask Anthropic before any public launch. (T3 Code actually uses the Agent SDK TypeScript package pointed at the user's installed `claude` binary, and shows no sign of approval.)
3. **Agent SDK app with claude.ai sign-in: not allowed** unless approved. An app may not "collect, store, or intermediate" claude.ai credentials.
4. **Bring your own API key: allowed.** Keep the key on the user's device.
5. **Hosted app paying for the API: allowed** under Commercial Terms A.1. It must disclose that users are talking to an AI, warn that outputs can be wrong, and follow the minors guidelines.
6. **Claude Code plugin or mod: allowed to distribute**, either through your own marketplace or Anthropic's directory (which reviews it). Usage bills to the user's plan or key.

- **Age:** Claude accounts require users to be 18+, which limits paths 1 and 2 for school students.
- **Unclear:** whether a shared artifact can be part of a paid offering; whether Free-plan viewers can use `sample`; whether a plugin can be sold.
- **Conflict to settle in the audience ticket:** this research says link-shared artifacts work for any signed-in viewer. [How does the artifact behave on a weak phone](02-artifact-on-phone.md) found that people outside Harsh's organization get view-only access and can't save. Both may hold, with asking working but saving not. Check this before relying on path 1.
