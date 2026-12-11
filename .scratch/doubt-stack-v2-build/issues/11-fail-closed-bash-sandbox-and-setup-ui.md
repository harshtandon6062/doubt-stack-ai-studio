# 11: Fail-closed Bash sandbox, package installs, Internet in Bash, and AppArmor setup UI

**What to build:** Allow the Tutor to run code and calculations safely inside Claude Code's bubblewrap sandbox (off by default) with fail-closed startup, confined reads, scratch-only host writes, optional PyPI/npm package installs, optional per-domain "Internet in Bash" approvals remembered across the Lesson, and a guided setup/diagnostics screen covering pinned `claude`, shortcuts, and one-time AppArmor profile installation.

**Blocked by:** 10: Lesson library, `@` references, cross-Lesson reading, privacy gating, and "What I did" trace

**Status:** resolved

**Spec:** [Doubt Stack v2 Specification](../../doubt-stack-v2/spec.md)

**Sandbox policy shape (from the Bash sandbox probe):**

```json
{
  "sandbox": {
    "enabled": true,
    "failIfUnavailable": true,
    "allowUnsandboxedCommands": false,
    "excludedCommands": [],
    "filesystem": {
      "denyRead": ["/", "**/.env", "**/.env.*", "**/*.pem", "**/*.key", "**/.ssh/**", "**/.aws/**", "**/.config/gh/**", "**/.git-credentials", "**/.netrc", "**/.npmrc"],
      "allowRead": ["<lessonDir>", "<shortTmpAliasParent>", "<attachedReadOnlyFolders...>", "/usr", "/bin", "/lib", "/lib64", "/etc/ssl", "/etc/resolv.conf", "/etc/nsswitch.conf", "/etc/hosts", "/etc/passwd", "/etc/group", "<pinnedNodeRoot>", "<explicitToolRuntimes...>"],
      "denyWrite": ["/tmp/claude-<uid>", "<lessonDir>/lesson.json", "<lessonDir>/lesson.json.bak", "<lessonDir>/source.txt"]
    },
    "network": {
      "strictAllowlist": true,
      "allowedDomains": [],
      "deniedDomains": [],
      "allowAllUnixSockets": false
    }
  }
}
```

- [x] Sandboxed Bash is a Setting (off by default) that launches fail-closed (`enabled: true`, `failIfUnavailable: true`, `allowUnsandboxedCommands: false`, `excludedCommands: []`, `--restricted --setting-sources ''`); if bubblewrap/AppArmor is unavailable, startup fails cleanly with guidance rather than running unsandboxed. (verified with fakes; manual check pending)
- [x] The CLI starts with `cwd` at `<lessonDir>/scratch/`, redirects parent `TMPDIR` and `CLAUDE_CODE_TMPDIR` through a short private symlink alias (`/tmp/ds-<rand>/t -> <lessonDir>/scratch/tmp`, cleaned up on exit) with runtime caches (`XDG_CACHE_HOME`, `GOCACHE`, `npm_config_cache`, `PIP_CACHE_DIR`) under `scratch/cache/`, sanitizes inherited environment variables to an explicit non-secret allowlist, and verifies canonical paths to reject outward symlinks.
- [x] When reads are confined to the Lesson, attached read-only folders (minus explicit secret patterns), and explicit runtime paths, Bash commands execute without per-command prompting (subject to timeout and memory limits) and record commands and `scratch/` writes in the "What I did" trace; if confinement cannot be guaranteed, every command prompts for panel approval.
- [x] "Package installs (PyPI / npm)" is a Setting (off by default) that allows `pypi.org`, `files.pythonhosted.org`, and `registry.npmjs.org` into `scratch/` while prompting approval in the panel for each install command.
- [x] "Internet in Bash" is a Setting (off by default) that handles `SandboxNetworkAccess` stdio approval requests in the extension panel, remembers **both allowed and denied** domain decisions per Lesson across all CLI processes, coalesces concurrent prompts for the same domain, shows a privacy warning in `private` Lessons, and logs blocked network attempts (e.g. `Network blocked: curl api.example.com (domain not approved)`) in "What I did".
- [x] A setup/diagnostics view checks pinned `claude` status, extension shortcut binding, and `/usr/bin/bwrap` user-namespace capability, inspects `/etc/apparmor.d` for conflicting attachments, and shows the exact profile and one-time root setup steps (plus rollback command) when AppArmor setup is needed. (verified with fakes; manual check pending)
- [x] Verified offline via the fake Tutor binary (testing `SandboxNetworkAccess` allowed/denied caching, concurrent coalescing, privacy warnings, fail-closed errors, and trace logging) plus an opt-in live host verification suite running the real pinned `claude` binary + AppArmor `bwrap` against temporary canary fixtures. (verified with fakes; manual check pending)


Implementation notes: host checks are injectable and offline verified with fakes;
manual pinned-Claude/AppArmor canary verification remains pending. Run the opt-in
`v2/test/bash-sandbox-live.test.mjs` as documented in `v2/README.md`. No root action
or system setting change was performed by the implementation agent. The exact
probe profile is bundled with the helper and shown with manual setup and rollback.
Package registry access requires approval for every Bash invocation (including
indirect installs). The probed CLI version confirms confinement automatically;
newer supported versions use per-command approval until separately verified.
