// Reads the CLI's existing OAuth credential only to call Anthropic's own usage endpoint.
// Never prints or persists the credential, response headers, account identity or spend data.
import { readFileSync } from 'node:fs';
export async function meter() {
  const credentials = JSON.parse(readFileSync(`${process.env.HOME}/.claude/.credentials.json`, 'utf8'));
  const token = credentials.claudeAiOauth?.accessToken;
  if (!token) throw new Error('No existing CLI OAuth credential available.');
  const res = await fetch('https://api.anthropic.com/api/oauth/usage?skip_spend=1', {
    headers: { authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20' }, signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) {
    const retry = res.headers.get('retry-after');
    throw new Error(`Usage endpoint HTTP ${res.status}${retry && /^[0-9]+$/.test(retry) ? `; Retry-After ${retry}s` : ''}`);
  }
  const body = await res.json();
  return { at: new Date().toISOString(), windows: Object.fromEntries(Object.entries(body).filter(([k, v]) => /^(five_hour|seven_day)/.test(k) && v && typeof v === 'object').map(([k, v]) => [k, { utilizationPercent: v.utilization, resetsAt: v.resets_at }])) };
}
if (import.meta.url === `file://${process.argv[1]}`) console.log(JSON.stringify(await meter(), null, 2));
