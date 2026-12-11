// Shared environment for all Claude CLI launches.
import { stripGitHubTokensFromEnv } from './github.mjs';

export function buildClaudeEnv(baseEnv = process.env) {
  return {
    ...stripGitHubTokensFromEnv(baseEnv),
    DISABLE_AUTOUPDATER: '1',
    DISABLE_COMPACT: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  };
}

