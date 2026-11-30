# Set up and check the Bash sandbox on Harsh's laptop

Type: task
Status: resolved
Label: ready-for-agent
Map: [Doubt Stack v2](../map.md)

## Question

v2's "running commands" feature runs the Tutor's Bash inside Claude Code's sandbox (bubblewrap on Linux), with `sandbox.failIfUnavailable` so it refuses to run unsandboxed. On 29 Nov the pinned `claude` 2.1.332 had the sandbox, but Ubuntu's AppArmor stopped bubblewrap from starting (unprivileged user namespaces are restricted), and without `failIfUnavailable` commands silently ran unsandboxed. See [ticket 10](10-feature-list.md).

Do:
1. Add a one-time AppArmor profile that lets `bwrap` create user namespaces. Prepare the profile, then ask Harsh for his `sudo` password once through the secret card (`sudo -S` with the password from a file) rather than handing him steps. Record the exact steps so the v2 setup screen can show them.
2. Check that the sandbox starts, and that with `failIfUnavailable` a command is refused when it can't (for example with the profile disabled).
3. Check what a sandboxed command can **read** by default. Can reads be confined to the Lesson folder plus the system and tool folders (`/usr`, `~/.local`, `~/.nvm`, `~/.pyenv`…), with the rest of the home folder denied? If not, which secrets must be denied by name (`~/.ssh`, `~/.aws`, `~/.config/gh`, `.env` files…)?
4. Check writes: only the Lesson's `scratch/` folder (not its saved Lesson files). Check that pointing caches there through environment variables (`XDG_CACHE_HOME`, `GOCACHE`, `npm_config_cache`, `PIP_CACHE_DIR`…) lets `go run`, `npx` and `pip` work.
5. Check network: none by default; and whether `allowedDomains` limited to package registries (pypi.org, files.pythonhosted.org, registry.npmjs.org) lets `pip install` / `npm install` into `scratch/` work while other hosts stay blocked.
6. Check whether the sandbox's network proxy can ask per new domain, for the "Internet in Bash" option: each new domain asks once, and it needs reads confined (step 3). See ticket 10, Q7–Q8.
7. Bonus, ticket 16: whether Codex's own sandbox starts after the same fix.

## Comments

## Answer

Completed 30 Nov 2026 on Harsh's laptop. Setup steps, exact policy, rejected configurations, reproducible probes and captured tool results are in [Bash sandbox findings](../probes/bash-sandbox/README.md).

- Installed `/etc/apparmor.d/bwrap`, granting user namespaces to `/usr/bin/bwrap`, and loaded it with `apparmor_parser -r`. The sudo password was collected once through the secret card, passed through a file to `sudo -S`, and the file deleted. The global AppArmor user-namespace restriction remains enabled.
- The pinned Claude 2.1.332 now starts its sandbox. `failIfUnavailable` refused startup before the fix and again with an unprofiled copy of bubblewrap: exit 1, no tool calls. Keep `allowUnsandboxedCommands: false` and an empty `excludedCommands` too.
- Reads can be confined: a root read deny plus explicit Lesson/system/tool allow paths worked. Outside-home and outside-temp canaries, an outward symlink, fake `.env*`, `.pem`, `.aws` and `.config/gh` secrets were unreadable; a host Unix socket was blocked. Credentials inside reopened folders still need explicit secret denies, and the helper must sanitize inherited environment variables.
- With cwd at `Lesson/scratch/`, saved Lesson files stayed read-only. Redirecting both parent TMPDIR and CLAUDE_CODE_TMPDIR through a short private alias into scratch also kept Claude's proxy/cwd bookkeeping there. Persistent host writes stayed in scratch; writes to masked paths can succeed only in private tmpfs. Do not use `--add-dir` for read-only attachments: it grants writes too. The helper's non-Bash read tools need their own boundary.
- With only PyPI's two hosts and npm's registry allowed, pip/npm installation, npx, cached offline npx and a standard-library `go run` passed, using scratch caches. Other hosts stayed blocked; empty-allowlist requests and direct proxy bypass were blocked. Uncached npx correctly failed offline. Go module downloads and arbitrary native package builds were not tested.
- New domains reach the helper as `SandboxNetworkAccess` stdio approval requests. Approving a session rule asked once for two requests to the same domain; denying another domain returned 403. Denials are not cached automatically: the helper must remember both decisions and carry them across the Lesson's CLI processes to implement “asks once”.
- Codex 0.172.0's sandbox also starts after the fix, with the tested read-only write and network blocks intact.

All **35 assertions over captured CLI/tool output and host checks pass**. These findings unblock the Bash/Internet options in ticket 10; product integration remains for the v2 spec/implementation.
