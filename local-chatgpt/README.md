# Doubt Stack on Ubuntu

This is an independent Node project. With Node.js 22+ and npm installed, launch it from the repository root:

```bash
cd local-chatgpt && npm start
```

Once inside `local-chatgpt/`, use `npm start` for later launches. The launcher installs the locked dependencies if missing, then serves **http://127.0.0.1:3210**. Open that address in your usual browser. Choose **Continue with ChatGPT**, sign in, name/authorize Doubt Stack, and allow ChatGPT plan use. The browser returns to the local app automatically. Choose your lesson and doubt models in Settings. Use **Attach file** above the lesson composer to add PDFs, Office documents, images, text, or code before starting, or add them to the open lesson. `PORT=3212 npm start` selects another port. A `localhost` visit redirects to `127.0.0.1` so the OAuth callback and browser state use the same host.

Replies use the signed-in account's ChatGPT plan through OpenAI's documented OAuth flow. There is no API-key setup, manual token transfer, browser automation, session-cookie extraction, or alternate billing fallback. A Plus subscription's eligibility is determined by OpenAI during authorization and inference; installing this app does not guarantee the account is enabled for this preview.

## Folder layout

```text
local-chatgpt/
  package.json         Independent scripts and dependencies
  package-lock.json    Locked dependency versions
  start.sh             Launcher and first-run dependency installation
  src/                 Local server, OAuth, storage, files, and browser adapter
  tests/               OAuth/server tests, mock service, browser flows, and Python requirements
  README.md            Setup and verification
```

Dependencies install into `local-chatgpt/node_modules/`. No npm workspace or root package changes are required. The original root test entry point is unchanged.

## What is shared

The server wraps the repository’s shared `../src/doubt-stack.html` at runtime. This shared reader is the local app’s only source dependency outside this folder. That file is unchanged and remains publishable as a Claude artifact. Its styles, prompts, context construction, Markdown block anchoring, nested doubts, in-card follow-ups, folding, retry/stop behavior, revision-note export, and topic UI remain shared. `src/render.mjs` applies checked substitutions only to the local page for capabilities, model controls, errors, and browser settings. If a future artifact edit changes an integration marker, rendering fails visibly instead of silently using Claude or a mock.

Local model selectors show `display_name` and `slug` from the selected account's current `GET /v1/models` response, retaining only `visibility: "list"` in server order. Lesson and doubt selections are independent. Claude's Fast/Careful/Balanced/Deep tiers have no direct GPT equivalence; the local version chooses an available model and uses its default reasoning behavior. The first listed account model is the initial default. No unsupported reasoning, temperature, or output-limit overrides are sent.

The repository root keeps its original Node project: its `npm start` and `npm run dev` run the existing AI Studio prototype/mock server. Inside **`local-chatgpt/`**, `npm start` and `npm run dev` run the real local app. The local production entry point never imports test fixtures or `fake_claude.js`.

## Storage and OAuth

Data lives under `${XDG_CONFIG_HOME:-~/.config}/doubt-stack/` outside this repository:

- `host.json`: stable, opaque UUIDv4 host ID, chosen before sign-in.
- `accounts.json`: separate client/validated-subject registrations, tokens, grants, expiry, and active-account choice.
- `topics.json`: locally saved topic metadata and nodes.
- `files.json` and `attachments/`: lesson attachment metadata and protected file snapshots. Each file is at most 10 MiB; each lesson holds up to 10 files and 20 MiB total. Removing a source or deleting its lesson removes the local snapshot. Topics belong to this local installation and remain available when switching or signing out of ChatGPT accounts.
- `server.lock`: process ownership of this directory, preventing rotating-token races between servers. An exited process's stale lock is removed on next launch.

The directory has Unix mode `0700`; files are atomically replaced with mode `0600`. Files are readable by your Ubuntu user and are not encrypted. OAuth credentials never enter browser storage or application logs. Browser storage contains only UI/model preferences, the last topic ID, and the first-use confirmation. The server binds to IPv4 loopback, validates Host and Origin, rejects cross-site API calls, and serves dependencies locally with a same-origin CSP. Keep the storage directory private and do not commit or share it.

Each sign-in creates fresh state, nonce, and S256 PKCE. The callback validates state against a server-side expiring attempt and an HttpOnly browser cookie. Dynamic registration uses `client_id=dynamic_agent_client`, `agent_name_hint=Doubt Stack`, and the persisted host ID. Code exchange uses the issued client ID, the exact `http://127.0.0.1:<port>/auth/callback`, and the verifier. `jose` validates ID-token signature using OpenAI's JWKS, issuer, issued-client audience, expiry, nonce, and subject consistency before activation. Only a token response granting `chatgpt.tokens.use.direct` enables inference.

Access tokens refresh near expiry. Refreshes are serialized and rotating token sets are saved together. Temporary errors preserve credentials; terminal refresh-token failures clear unusable tokens while retaining the client registration. Sign-out attempts remote revocation and clears local tokens. If revocation cannot be confirmed, the app says so and points to ChatGPT settings. Use Settings to select a saved registration, reauthorize it, or add another account/workspace.

Attachments stay with their lesson across reopening and restart and accompany its nested doubts and follow-ups. Text/code is included as labeled input text; documents use inline `input_file.file_data`; images use inline `input_image.image_url`. The Files upload API is not used. The selected GPT model must support the supplied file/image type; any OpenAI restriction is shown with its exact diagnostic.

Inference uses only `POST https://api.openai.com/v1/responses`, with the OAuth bearer credential, full input array, `store: false`, and `stream: true`. Each card owns its abort signal and stream callback. Stopping a card cancels upstream inference and keeps partial text. Only `response.completed` counts as success; failed/incomplete events and premature EOF keep partial text and show an error. No inference retry occurs automatically.

## If OpenAI blocks access

The account banner and affected card preserve HTTP status, error code, parameter, response body shape, and request ID when provided. A sign-in callback failure displays the returned OAuth error. Identity validation failures do not activate the account. Missing plan permission requires explicit re-consent from Settings.

For `subscription_sharing_user_not_eligible`, the selected account/workspace/policy is not eligible; repeated OAuth will not fix it. For usage limits, follow **Manage usage** to https://chatgpt.com/settings/usage. For routing/policy failures, retain the exact diagnostics. No alternative endpoint or billing route is attempted.

## Verification

Run inside `local-chatgpt/`:

```bash
npm run build
npm test
npm run test:browser
```

Run the original artifact checks separately from the repository root:

```bash
bash tests/run.sh
```

For browser tests, set up the optional Python environment inside `local-chatgpt/` once:

```bash
python3 -m venv .venv
.venv/bin/pip install -r tests/requirements.txt
.venv/bin/python -m playwright install chromium
source .venv/bin/activate
npm run test:browser
```

The local app itself needs only Node.js and npm. The original 57 checks use the existing Claude mock. Local browser tests use a separate Node fixture with a signed test identity and deterministic Responses stream, exercising the real local adapter and actual disk persistence through a server restart and a fresh browser context. Node tests cover OAuth validation, scope enforcement, refresh rotation, catalog filtering, streaming failures/cancellation, diagnostics, local request protection, and restart persistence. Fixtures are never used by `npm start`.

These automated tests do not prove ChatGPT account eligibility. A real verification requires completing OAuth in your browser, then receiving streamed model text and `response.completed` from OpenAI. Do not label fixture responses as real GPT replies.

## Official references

- [Overview](https://developers.openai.com/siwc/token-sharing-open-source)
- [Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)
- [Accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)
- [Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)
- [Errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery)
- [File inputs](https://developers.openai.com/api/docs/guides/file-inputs)
- [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
- [UI/UX guidelines](https://developers.openai.com/siwc/ui-ux-guidelines)

## Verified in this workspace — 4 December 2026

- Original artifact flow suite: **57/57**.
- Existing extension reliability and offline panel suites: **17/17**.
- Local OAuth/server/file suites: **15/15**.
- Local browser flows, including attachment persistence across a server restart and fresh browser context: **21/21**.
- Build/syntax checks and dependency audit passed; the audit reported no vulnerabilities.

The owner completed Sign in with ChatGPT in their browser and granted plan access. Real `gpt-6.2-sol` requests completed for an attached-text lesson, a doubt, and a nested doubt, producing 149, 41, and 23 text-delta events respectively. The nested answer correctly used the attached source's value of 73. After restarting the real local server, the account, lesson, three nodes, and source file remained available. An inline PDF test also completed successfully and read the W3C dummy PDF's text, “Dummy PDF file.” The temporary PDF attachment was removed afterward. A saved `[Verification]` topic remains available as a working example.

After moving this project into `local-chatgpt/`, its 15 server tests and 21 browser checks passed again, along with the original reader's 57 checks. Both projects passed their build checks. The root package configuration, ignore rules, original test entry point, and shared HTML match their original versions. The local app was restarted from this folder and retained the saved account and topics.
