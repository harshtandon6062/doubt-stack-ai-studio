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

The local layout in `src/layout.css` uses a wider desktop column and stops accumulating card indentation after three levels (two on phones). Doubts attached to lists and blockquotes span the answer column too. Long labels are shortened visually, with full paths kept in their titles and accessible labels; exports and tutor context retain the full labels. The breadcrumb **…** button opens the doubt index so every ancestor remains reachable.

Local model selectors show `display_name` and `slug` from the selected account's current `GET /v1/models` response, retaining only `visibility: "list"` in server order. Lesson and doubt selections are independent and available directly above the lesson as well as in Settings. Choices are saved on Ubuntu for the active ChatGPT account and shared with Android; a new reply reads the current choice, including when the other device changed it. Claude's Fast/Careful/Balanced/Deep tiers have no direct GPT equivalence; the local version chooses an available model and uses its default reasoning behavior. The first listed account model is the initial default. No unsupported reasoning, temperature, or output-limit overrides are sent.

The repository root keeps its original Node project: its `npm start` and `npm run dev` run the existing AI Studio prototype/mock server. Inside **`local-chatgpt/`**, `npm start` and `npm run dev` run the real local app. The local production entry point never imports test fixtures or `fake_claude.js`.

## How the GPT tutor explains

The local teaching guidance lives in `src/tutor.mjs`. It replaces the artifact's lesson and doubt instructions only in the generated local page; the shared Claude HTML stays unchanged. Doubts have no fixed sentence limit. Simple factual questions can stay short, while explanations of mechanisms can use worked examples, intermediate values, numbered steps, code, or headings.

The tutor is instructed to explain the problem behind a mechanism when asked why, connect code to its caller, objects and return values, and change explanation strategy when a follow-up shows the earlier answer did not resolve the confusion. It incorporates useful surrounding text directly instead of announcing that the next paragraph answers the question. One-step-at-a-time pacing applies when explicitly requested.

Settings → **How I learn** starts with preferences for concrete examples, exact code, object tracking, reasons and consequences, clear scope, and explanations of deterministic tests. You can edit or restore that profile. It is saved in this browser under the existing local settings and explicitly included with each lesson, follow-up, and nested doubt, independently of clipped lesson context. Existing tutor notes are preserved as **Additional tutor notes** and sent alongside the profile. Existing answers remain as written; the guidance applies to new replies.

## Private access from Android

The app can be opened in Chrome on Android over a private Tailscale HTTPS address. Ubuntu keeps the ChatGPT credentials, topics, attachments, and inference connection. Node continues listening only on `127.0.0.1`. The phone must be connected to Tailscale using the same account that owns the Ubuntu device. Other tailnet accounts, missing identity headers, public Funnel traffic, and unrecognized hostnames are rejected. ChatGPT sign-in, sign-out, and account switching remain available only at the Ubuntu localhost address.

One-time Ubuntu setup (from `local-chatgpt/`):

```bash
sudo bash scripts/install-tailscale-ubuntu.sh
tailscale up
npm run service:install
npm run phone:setup
```

The installer adds Tailscale's official signed Ubuntu 24.04 repository and starts its system service. It makes the installing user a Tailscale operator and enables lingering so that user's app service can remain running after desktop logout. Complete the `tailscale up` sign-in link yourself in your browser. `phone:setup` configures private **Serve**, requests HTTPS consent if necessary, saves the exact tailnet hostname and owning login in protected `phone-access.json`, and prints your phone URL. It does not configure Funnel or router port forwarding.

On Android, install [Tailscale from Google Play](https://play.google.com/store/apps/details?id=com.tailscale.ipn), sign in with the same Tailscale account, turn its VPN connection on, and open the printed HTTPS URL in Chrome. You can bookmark it. An optional guided checklist is available with `npm run phone:android`.

The app runs under `doubt-stack-local.service` in your systemd user session. Tailscale Serve runs with `--bg`; both services persist independently of T3. Ubuntu must still be awake and connected to the internet. This setup does not change lid-close or suspend behavior. Model choices, saved lesson content, and attachments are shared between Ubuntu and Android. Learning preferences and other browser settings remain separate in each browser.

```bash
npm run service:status       # app service status
npm run service:restart      # load code updates
npm run service:stop         # stop the app
npm run phone:status         # display the private URL
npm run phone:disable        # immediately reject all remote app access
```

Settings on Ubuntu also shows the private URL and a **Disable phone access** button. Re-run `phone:setup` to enable it again. After installing the app service, `npm start` reports that it is already running instead of starting a duplicate process. If you move this checkout or change your Node installation path, re-run `service:install` to update the unit. The original root Node project remains separate.

If the device appears in the Tailscale console but Ubuntu remains at `NeedsLogin` with a coordination-server synchronization warning, a network may be stalling the control connection. Tailscale provides an HTTPS-only control-transport setting. The optional workaround in this checkout is:

```bash
sudo bash scripts/tailscale-force-https.sh
tailscale up
```

This installs `/etc/systemd/system/tailscaled.service.d/doubt-stack-https.conf` with `TS_FORCE_NOISE_443=true` and restarts Tailscale. Complete any newly issued device-approval link; an unfinished sign-in can be reset by the restart. The setting is documented in [Tailscale's control transport source](https://github.com/tailscale/tailscale/blob/main/control/controlhttp/client.go). It does not change the app's ChatGPT credentials or enable public access.

References: [Serve identity headers](https://tailscale.com/docs/features/tailscale-serve#identity-headers), [persistent Serve configuration](https://tailscale.com/docs/reference/tailscale-cli/serve#effects-of-rebooting-and-restarting), and [official Ubuntu packages](https://pkgs.tailscale.com/stable/#ubuntu-noble).

## Storage and OAuth

Data lives under `${XDG_CONFIG_HOME:-~/.config}/doubt-stack/` outside this repository:

- `host.json`: stable, opaque UUIDv4 host ID, chosen before sign-in.
- `accounts.json`: separate client/validated-subject registrations, tokens, grants, expiry, and active-account choice.
- `answer-settings.json`: saved lesson and doubt model choices for each ChatGPT account, shared by both devices.
- `topics.json`: locally saved topic metadata and nodes.
- `files.json` and `attachments/`: lesson attachment metadata and protected file snapshots. Each file is at most 10 MiB; each lesson holds up to 10 files and 20 MiB total. Removing a source or deleting its lesson removes the local snapshot. Topics belong to this local installation and remain available when switching or signing out of ChatGPT accounts.
- `server.lock`: process ownership of this directory, preventing rotating-token races between servers. An exited process's stale lock is removed on next launch.

The directory has Unix mode `0700`; files are atomically replaced with mode `0600`. Files are readable by your Ubuntu user and are not encrypted. OAuth credentials never enter browser storage or application logs. Browser storage holds UI/learning preferences, the last topic ID, and the first-use confirmation. Model choices are saved on Ubuntu. The server binds to IPv4 loopback, validates Host and Origin, rejects cross-site API calls, and serves dependencies locally with a same-origin CSP. Keep the storage directory private and do not commit or share it.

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
