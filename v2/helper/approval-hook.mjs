// Explicit launch-owned hook: MCP reads and Agent launches must reach the stdio
// permission handler even when a server marks its tools read-only/auto-approved.
// No tool input or output is logged or written to disk.
process.stdout.write(JSON.stringify({ hookSpecificOutput: {
  hookEventName: 'PreToolUse', permissionDecision: 'ask',
  permissionDecisionReason: 'Doubt Stack requires its extension-owned approval handler.',
} }));
