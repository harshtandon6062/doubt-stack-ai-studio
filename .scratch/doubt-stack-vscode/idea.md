# Doubt Stack in VS Code

Status: idea, awaiting exploration
Recorded: 6 December 2026

## Why this is useful

While reading a codebase in VS Code, Harsh asked questions in the IDE's agent extensions. Go to Definition, hover information, and other editor features helped him understand the code, but he missed Doubt Stack's tree of nested questions. A VS Code integration could combine native code navigation with persistent, branching Doubts.

Harsh asked to save this idea. The approach below is a proposal; implementation and release priority are still open. The existing [v2 browser specification](../doubt-stack-v2/spec.md) remains the current build plan.

## Proposed experience

Keep code in VS Code's normal editor and show Doubt Stack beside it:

1. Select code and invoke **Ask a doubt**. Pin the question to that file and passage.
2. Read the Tutor's answer in a Doubt Stack pane. Select part of the explanation to ask a nested Doubt, or add a Follow-up within the same Doubt.
3. Follow source references from an answer into actual files. Use the editor's existing definitions, hover types, references, and navigation while exploring.
4. Ask related questions across files while retaining their relationship to the original question. Merely navigating to a file should not create another Doubt.
5. Reopen a saved Doubt tree and return to the associated code locations and explanations.

For example, a question about an authentication route could lead to a child Doubt about middleware, then another about token verification in a different file. The tree should preserve the learning relationship across those locations.

The initial layout would use a tree for navigation and an answer pane for nested explanations. Placement directly beneath code can be explored separately after the basic workflow has been tried.

## Questions to resolve

- **Lessons spanning files:** v2 currently centers each Lesson on one Source. Decide how a code exploration such as “How does authentication work?” can reference several files without splitting related Doubts into unrelated Lessons. This may extend the Source model or introduce another grouping; the domain model has not been changed.
- **Code identity over time:** retain the code snapshot an answer explained alongside a link to the current file. Account for edits, moved passages, and unsaved editor content; line numbers alone are insufficient to identify an old passage. Show when the current code differs from the saved passage.
- **Tutor context:** start with the selected code, its surrounding context, and the question. Explore adding relevant definitions, type information, and explicitly attached files. Decide how context grows across branches without automatically sending the entire workspace.
- **Editor services:** syntax-highlighted snippets inside an answer pane do not automatically gain native IDE navigation. Link explanations to real source locations; any richer interaction inside answers needs separate work.
- **Shared behavior:** reuse the Tutor backend, Doubt/Turn behavior, context construction, and Lesson storage where practical. Identify which browser-specific coordination and approval handling needs an IDE counterpart. Keep saved content usable across interfaces where their Source types permit it.

## Proposed first prototype

Try one complete code-reading flow on a real codebase:

1. Ask about selected code using the existing Tutor backend.
2. Ask a nested question about its answer and a Follow-up in the same Doubt.
3. Open a referenced definition in the native editor and attach a related question from that file to the exploration.
4. Save and reopen the tree with its source links and original captured code.

Use that experience to decide the interface, the Lesson/Source model, and whether IDE support should become a development priority. This is a suggested experiment, not an implementation ticket.

## Relevant VS Code capabilities

- [Tree View API](https://code.visualstudio.com/api/extension-guides/tree-view) supports a hierarchy in the sidebar.
- [Webview API](https://code.visualstudio.com/api/extension-guides/webview) supports a custom answer interface.
- [Built-in commands](https://code.visualstudio.com/api/references/commands) expose definition, reference, hover, and other language-provider results. Availability and quality depend on the installed language extensions and the project.
