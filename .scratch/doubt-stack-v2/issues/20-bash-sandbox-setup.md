# Set up and check the Bash sandbox on Harsh's laptop

Type: task
Status: claimed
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
