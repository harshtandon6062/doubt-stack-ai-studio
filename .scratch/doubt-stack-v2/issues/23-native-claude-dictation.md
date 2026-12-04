# Can Claude Code dictation fill a Doubt Stack draft?

Type: prototype
Status: open
Map: [Doubt Stack v2](../map.md)

## Question

Can Harsh dictate a Doubt or Follow-up into the Chrome side panel on his Linux laptop using Claude Code's native speech recognition and his Claude subscription? Is the experience reliable enough to keep as an optional input in Doubt Stack?

## Evidence so far

- Claude Code's interactive `/voice` uses a local microphone and sends audio to Anthropic for transcription. It requires a Claude.ai sign-in. Transcription uses none of the message or token allowance and requires no separate API billing. The documented interface is interactive dictation. [Claude Code voice docs](https://code.claude.com/docs/en/voice-dictation#requirements)
- The Windows `claude-dictate` project captures the transcript with a `UserPromptSubmit` hook, stops the normal model turn, and pastes the text into the focused app. Its author reports one Haiku call for a session title per launch. This is the precedent for the proposed Linux prototype. [claude-dictate implementation](https://github.com/android6/claude-dictate#how-it-works)

## Prototype

Use a dedicated interactive Claude Code session on Harsh's signed-in laptop. Return the captured text through the [first test version's native messaging connection](../../../first-test-version/README.md#how-it-fits-together) to the side panel. Keep the transcript editable in the draft. The existing `claude -p` Tutor answers when Harsh submits the draft.

1. Verify that the pinned Claude Code build can record and return a transcript using Harsh's subscription and microphone. Record the actual version and any startup model usage.
2. Try a short Follow-up and a longer Doubt with technical terms. Check that the text reaches the intended draft, that an existing draft can still be edited, and that canceling or switching tabs does not change another draft.
3. Verify that dictation and a failed transcript handoff leave the Tutor idle until Harsh submits a draft. Record the time from stopping to seeing the text and whether Harsh would use it while studying.

Resolve with the Linux results and a decision on whether to keep experimenting with native dictation. This optional prototype can run alongside or after `/to-spec`.
