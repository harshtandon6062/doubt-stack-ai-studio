# How could each candidate platform do web search?

Type: research
Status: resolved
Map: [Doubt Stack v2](../map.md)

## Question

Harsh wants the tutor to be able to search the web. How would that work on each candidate platform, and what does it cost?

Background: inside an artifact, `sample` supports page-defined `tools` only (the page runs them, and the page can't fetch other sites), so search would have to come through the `mcp` capability using one of the viewer's claude.ai connectors. Mods have `$.model.complete` and `$.model.fork`, both tool-less.

For each platform, find from primary sources whether and how web search works, with limits and cost:
1. claude.ai artifact (`mcp` capability, connectors; is there a search connector available to every viewer?)
2. Claude API (the web search tool, pricing per search)
3. A local server driving `claude -p` (the WebSearch tool, permissions, plan usage)
4. A Claude Code mod
5. Agent SDK

Also note whether results come back with citations the reader could open.

## Answer

Findings: branch `research/web-search`, file `.scratch/doubt-stack-v2/research/web-search.md` (not merged).

- **Artifact:** possible but clumsy. No connector is available to every viewer, so each viewer must add a search connector themselves (Exa: no key needed, rate-limited; Tavily: 1,000 free credits a month). The page then defines a `sample` tool that calls `mcp.callTool`, and each tool round is another `sample` call on the viewer's plan. No citations come back, so the page has to pull the URLs from the connector results. Declaring `mcp` also prevents sharing the artifact publicly.
- **Claude API:** a built-in `web_search` tool at $10 per 1,000 searches plus tokens. It's the only option with per-sentence citations, and those citations must be shown to readers. Follow-up Turns must send the encrypted search blocks back unchanged, so stored Turns can't be plain markdown alone.
- **`claude -p` / Agent SDK:** the WebSearch tool, which must be allowed explicitly (`--allowedTools WebSearch`). It returns a list of `{title, url}` with no per-sentence citations, and it counts against the plan on Pro or Max. A product shipped to others would pay API rates.
- **Mods:** the ticket's premise was wrong. Besides the tool-less `$.model.*` calls, a mod has `$.tool.call({tool: "WebSearch"})` (seen only in the type definitions), `$.prompt.submit` (a full turn with tools), `$.mcp.call` (connectors) and `$.http.fetch`. The API is early access.
- **Not verified:** whether `claude -p` has a search cap; whether search costs plan usage differently from ordinary tokens; whether `$.tool.call` with WebSearch works live; Exa's output format. Nothing was run live.
- **Side fact:** the artifact contract is now 0.2.83.
