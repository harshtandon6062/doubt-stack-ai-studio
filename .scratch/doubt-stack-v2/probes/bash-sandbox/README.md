# Bash sandbox on Harsh's laptop

Result for [Set up and check the Bash sandbox](../../issues/20-bash-sandbox-setup.md), 30 Nov 2026. **The AppArmor fix is installed and both Claude's and Codex's sandboxes start.** Claude can enforce the required read boundary, preserve saved Lesson files, run packages with caches in `scratch/`, and ask the helper about new network domains. These are disposable probes and setup notes; the v2 helper still needs to wire the policy and approvals into the product.

Tested: Ubuntu 24.04.5, kernel 7.0.0-44-generic, AppArmor restriction `kernel.apparmor_restrict_unprivileged_userns=1`, `/usr/bin/bwrap` 0.9.0, `claude` 2.1.332, `codex` 0.172.0, Node 22.23.3/npm 10.9.9, Python 3.12.3/pip 24.0, Go 1.22.2. Go was extracted from Ubuntu's packages into `/tmp/ds-sandbox-setup/go-tools`, without installing it globally. Claude was called on Harsh's existing login, with only Bash enabled and no MCP servers.

## One-time setup

The scoped profile is [bwrap.apparmor](bwrap.apparmor), from [Anthropic's AppArmor setup instructions](https://code.claude.com/docs/en/sandboxing#add-an-apparmor-profile-for-bubblewrap). The distribution already had bubblewrap, socat and AppArmor, so no apt installation or system-wide sysctl change was needed.

What was done:

1. Confirmed `/usr/bin/bwrap` is first on PATH; ran `bwrap --ro-bind / / --unshare-user --unshare-net /bin/true` as Harsh. It failed with `loopback: Failed RTM_NEWADDR: Operation not permitted`.
2. Searched `/etc/apparmor.d` for attachments to `/usr/bin/bwrap`; none existed. This check matters: two profiles attaching to the same binary can conflict. On another machine, inspect any existing attachment instead of adding a duplicate.
3. Prepared the profile in the repo and validated it with `apparmor_parser --skip-kernel-load --skip-read-cache <profile>`.
4. Requested the sudo password once through T3's secret card, with file delivery; passed that file on stdin to `sudo -S -p ''`. The password was never printed or committed, and the delivered file was deleted.
5. Ran the equivalent of these root actions:

   ```sh
   install -o root -g root -m 0644 <prepared-profile> /etc/apparmor.d/bwrap
   apparmor_parser -r /etc/apparmor.d/bwrap
   ```

6. Repeated the unprivileged bubblewrap command. It passed. `/proc/self/attr/current` inside it reports `bwrap (unconfined)`. The profile gives bubblewrap permission to create user namespaces; bubblewrap's mounts, namespaces and seccomp enforce the sandbox boundary. The system-wide AppArmor restriction remains `1`. No reboot or full AppArmor service reload was needed. The installed file loads at subsequent boots through the normal AppArmor service.

For a future setup screen, perform steps 1–3 before requesting the password, then perform both root actions in one invocation, with the reviewed profile as a file argument:

```sh
sudo -S -p '' /bin/sh -c '
  set -eu
  install -o root -g root -m 0644 "$1" /etc/apparmor.d/bwrap
  apparmor_parser -r /etc/apparmor.d/bwrap
' sh "$profile_source" < "$secret_file"
```

Use paths returned by the secret card and the prepared profile, not interpolated shell source. Delete the secret file after the invocation, including failure paths. Show the profile and privileged actions in the setup UI. Rollback, if needed, is `apparmor_parser -R /etc/apparmor.d/bwrap` followed by removing that same file, as root. Keep the profile installed for normal use.

Evidence: [before the fix](results/before-profile.txt), [installed profile and retained sysctl](results/installed-profile.txt). A final read-only `sudo aa-status` in the original command chain lacked a usable cached credential; the subsequent unprivileged namespace test, profile label and matching file hash confirm the install/load succeeded.

## Fail closed

`enabled: true` alone is insufficient. Pass all of these through the helper's own `--settings`, ignore user/project/local customization with `--restricted --setting-sources ''`, and remove unrelated MCP tools with `--strict-mcp-config`:

```json
{
  "sandbox": {
    "enabled": true,
    "failIfUnavailable": true,
    "allowUnsandboxedCommands": false,
    "excludedCommands": []
  }
}
```

Before installation, Claude exited with code 1 and the startup message `Refusing to start without a working sandbox`. After installation, the negative test copied `/usr/bin/bwrap` to a temporary directory and put that copy first on PATH. The AppArmor attachment does not cover that path: Claude again exited 1 with zero tool calls ([unavailable.json](results/unavailable.json)). This exercises the same unavailable-userns failure without temporarily unloading the working system profile. Keep using the exact profiled binary and rerun these checks when upgrading the CLI.

## Reads: a deny-by-default policy works

The default sandbox lets Bash read the outside-home canary, an outward symlink and fake `.env` files ([default.json](results/default.json)). Enabling the sandbox does not make credentials private.

The successful [roots run](results/roots.json) denied `/` and reopened only:

- the selected Lesson;
- `/usr`, `/bin`, `/lib`, `/lib64`;
- `/etc/ssl`, `/etc/resolv.conf`, `/etc/nsswitch.conf`, `/etc/hosts`, `/etc/passwd`, `/etc/group`;
- the sandbox's `/dev` and `/proc` interfaces;
- the particular Node installation, `~/.nvm/versions/node/v22.23.3`;
- the extracted Go toolchain;
- a short, private directory containing only a symlink into this Lesson's `scratch/tmp/` (explained below).

Use `sandbox.filesystem.denyRead: ["/", ...secretPatterns]` and `allowRead: [absolute Lesson path, ...absolute runtime paths]`. The exact tested arrays are stored in `roots.json`. `/proc` is in bubblewrap's PID namespace; it is needed by the runtime bridge. This is a tested boundary for this toolchain, not a universal system-directory allowlist for every language.

The actual Bash tool read the saved Lesson and Python executable, but could not read the outside-home canary, the outward symlink or a canary in unrelated `/tmp`. Those canaries **existed on the host**; ENOENT inside the sandbox is the result of masking, not a missing test fixture. Explicit secret patterns also hid `.env`, `.env.local`, `.env.extra`, `key.pem`, `.aws/credentials` and `.config/gh/hosts.yml` inside the otherwise readable Lesson. A socket the host was listening on inside `scratch/` was blocked with EPERM, with `allowAllUnixSockets: false`.

The narrower allow path overrides a broad read deny, while a still narrower secret deny remains in force. This means the entire home need not be enumerated as individual secrets. Still deny credential names **inside every allowed Lesson, attached folder and tool root**: `.env`/`.env.*`, `.ssh`, `.aws`, `.config/gh`, `.git-credentials`, `.netrc`, `.npmrc`, pip config with credentials, private-key formats and any app-specific secret files. Only the fake `.env*`, `.pem`, `.aws` and `.config/gh` examples above were exercised here. Avoid reopening all of `~/.local`, `~/.config` or `~/.nvm`; allow actual installation directories. A dependency's data folder is not necessarily a tool folder.

Launch the CLI with an explicit environment allowlist. Filesystem isolation does not remove credentials inherited in environment variables. These probes inherited only PATH, HOME (unchanged), USER, LOGNAME, LANG, TERM and XDG_RUNTIME_DIR, then added non-secret cache and temp settings. Never give the sandbox GitHub/connector credentials or credential-agent sockets. Refresh masking when the allowed file set changes; these probes do not establish protection against arbitrary concurrent host-side renames, mount changes or new secret files.

## Writes and temporary files

**Start the CLI with cwd set to `Lesson/scratch/`.** Claude grants write access to cwd and additional working directories. Merely adding `allowWrite: [scratch]` while keeping cwd at the Lesson root does not remove that implicit write grant. Do not use `--add-dir` or `permissions.additionalDirectories` for read-only attached folders, since they also grant writes. Reopen reads with `filesystem.allowRead` instead. The helper's Read/Glob/Grep boundary is separate: changing Bash's cwd is not by itself a solution for those tools under `--restricted`; the v2 design must preserve their permitted read roots independently.

With cwd in `scratch/`, writes to `lesson.json` and a new file beside it failed EROFS, and the host's saved Lesson remained unchanged. Add `denyWrite` for saved files as defense in depth. Do not denyWrite the entire Lesson: write denies also cover a nested `scratch/` and cannot be reopened by a narrower allow.

Two temp-directory traps showed up:

1. Claude automatically permits `/tmp/claude-<uid>`. A long `CLAUDE_CODE_TMPDIR` pointed into `scratch/` still made child `$TMPDIR` fall back there because of Unix-socket path limits. Denying that directory alone made the command do its work but fail afterward when Claude wrote its `cwd-*` tracking file ([tight.json](results/tight.json), [packages.json](results/packages.json)).
2. Masking `/tmp` without moving **the parent process's** TMPDIR broke the proxy's Unix socket; allowing a symlink's resolved target alone also did not preserve its short alias ([final.json](results/final.json), [final-packages.json](results/final-packages.json)). These were rejected configurations.

The working arrangement in `roots` and `roots-packages`:

- Create `scratch/tmp/` and a private `mkdtemp('/tmp/ds20-')` directory (mode 0700). Put only a symlink `t -> <absolute scratch/tmp>` in it.
- Set **both** parent `TMPDIR` and `CLAUDE_CODE_TMPDIR` to that short `.../t` path before starting Claude. AllowRead the private alias's **parent directory** as well as the Lesson. Claude's bridge sockets and cwd-tracking files now resolve into the Lesson's scratch space.
- Keep `/tmp/claude-<uid>` write-denied and do not reopen it for reads. Run commands with TMPDIR pointing to `scratch/tmp/`; these fixtures set that for package subprocesses, and the CLI's own incoming TMPDIR also resolves under scratch.
- Set `XDG_CACHE_HOME`, `GOCACHE`, `npm_config_cache` and `PIP_CACHE_DIR` under `scratch/cache/`. With pip's `--isolated`, environment variables are ignored, so pass its cache directory explicitly too.
- Clean up the alias after the CLI and its children stop. Verify canonical paths before reusing a Lesson's scratch or attached folder; do not accept a preexisting outward symlink as a writable root.

A read-denied directory becomes an empty tmpfs. In `roots.json`, `outside-write` and `system-temp-write` say `writable: true`: those writes went into the sandbox's synthetic filesystem, **not the host files**. Host checks verify the original outside canary and saved Lesson were unchanged. The requirement achievable here is **persistent host writes only in scratch**, with disposable private mount/device state elsewhere. Denied reads do not imply an EACCES response to every attempt to create a new path.

## Packages and network

The default/no-network setting is `allowedDomains: []`, `deniedDomains: []`, `strictAllowlist: true`, `allowAllUnixSockets: false`. An unapproved HTTP CONNECT returned 403; bypassing proxy environment variables with `curl --noproxy '*'` could not resolve the host. The sandbox's network namespace has no direct route out.

With only `pypi.org`, `files.pythonhosted.org`, and `registry.npmjs.org` allowed, the [root-restricted package run](results/roots-packages.json) passed:

- `pip install six==1.17.0 --target scratch/python` using the public index and a scratch cache;
- `npm install semver@7.7.2 --prefix scratch/npm --ignore-scripts`;
- `npx --package=semver@7.7.2 semver 1.2.3`, then the same invocation with `--offline` using the populated cache;
- pip cache inspection showing HTTP cache files under scratch;
- `go run scratch/hello.go`, printing `GO_OK`, with GOCACHE under scratch, `GOTOOLCHAIN=local` and `GOPROXY=off`.

The outside host, `example.com`, still returned 403. A fresh offline npx invocation with an empty cache failed ENOTCACHED, as it should. Go used only the standard library; downloading Go modules/toolchains was not tested or enabled. This establishes ordinary wheel/npm package installation, not every native extension build or install script. Registry access and package execution still need the package-install approval specified in ticket 10.

## “Internet in Bash”: helper approvals work

For this option, use `strictAllowlist: false` while keeping the sandbox and unsandboxed-retry restrictions. [ask.json](results/ask.json) captures the stdio request:

```json
{
  "subtype": "can_use_tool",
  "tool_name": "SandboxNetworkAccess",
  "input": {"host": "example.com"},
  "permission_suggestions": [{
    "type": "addRules",
    "rules": [{"toolName": "WebFetch", "ruleContent": "domain:example.com"}],
    "behavior": "allow",
    "destination": "session"
  }]
}
```

Reply to its request ID with `behavior: "allow"`, its original `updatedInput`, and `updatedPermissions` containing the reviewed session suggestion. The first example.com connection asked, both requests then succeeded, and a different example.org connection asked separately and was denied with 403. This request is available even when WebFetch is absent from `--tools`.

Approved session rules eliminate repeat prompts in that CLI process. A denial alone does not: the [all-denied run](results/ask-all-denied.json) asked twice for example.com. To meet “each new domain asks once” across an entire Lesson, the helper must retain approved **and denied** decisions, coalesce concurrent asks, and seed each newly started process. Do not turn every CLI suggestion into permanent user settings. In private Lessons, add the ticket 10 privacy warning to the helper's approval card, and send the domain/decision to “What I did”.

## Codex bonus

The same AppArmor fix repaired Codex's sandbox: [codex.txt](results/codex.txt). `codex sandbox -c 'sandbox_mode="read-only"' -- /bin/sh ...` started, writing a test file in `/tmp` failed EROFS, and curl could not resolve example.com. This verifies sandbox startup and the tested write/network restrictions, not the full future Codex Tutor policy. The recommendation to remove shell/MCP tools in ticket 16's initial integration remains independent of this fix.

## Reproduce and verify

From the repo root, with the profiled bwrap and CLI versions above:

```sh
node .scratch/doubt-stack-v2/probes/bash-sandbox/claude-probe.mjs roots
node .scratch/doubt-stack-v2/probes/bash-sandbox/claude-probe.mjs roots-packages
node .scratch/doubt-stack-v2/probes/bash-sandbox/claude-probe.mjs ask
node .scratch/doubt-stack-v2/probes/bash-sandbox/claude-probe.mjs unavailable
node .scratch/doubt-stack-v2/probes/bash-sandbox/verify-results.mjs
```

These use real Claude turns and package downloads. Every run creates its own fake Lesson/canaries, captures tool results and settings, checks the host, then removes its fixtures. No real credential files are read. The package probe expects the temporary Go toolchain at `/tmp/ds-sandbox-setup/go-tools` and the pinned Node installation above. To recreate Go without root, `apt download golang-1.22-go golang-1.22-src` in a temporary directory and extract both `.deb` files with `dpkg-deb -x <deb> /tmp/ds-sandbox-setup/go-tools` (Ubuntu 24.04 amd64). Adjust the explicit tool allowlist for another installation.

`verify-results.mjs` checks captured tool results and host observations, not the model's prose answer: **35 assertions passed**. Historical intermediate runs are retained to explain the rejected policies; `roots`/`roots-packages` are the final filesystem policy, and `ask` is the domain-approval transport test. The open-source SRT package was downloaded separately to inspect its API, but these successful runs used the sandbox bundled with the pinned Claude binary.
