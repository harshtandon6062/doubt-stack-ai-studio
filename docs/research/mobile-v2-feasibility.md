# Doubt Stack v2 mobile feasibility

Verified against current primary documentation on **2026-12-05**. Documentation research only; no mobile build or device testing performed.

## Conclusion

**The current v2 package is not a supported, unchanged mobile deployment.** A browser accepting extensions does not establish compatibility with v2's desktop native host, Claude CLI, or Chrome side panel. Practical mobile products require a browser-specific port and a different backend connection. Remote desktop is the immediate workaround.

## What v2 requires today

Repository evidence: [README](../../v2/README.md), [manifest](../../v2/extension/manifest.json), [background](../../v2/extension/background.js), [installer](../../v2/helper/install.sh), and [Tutor backend](../../v2/helper/tutor-backend.mjs).

- Chrome MV3, minimum Chrome 128; background service worker; `nativeMessaging`, `sidePanel`, `scripting`, context menus, and broad content-script host access.
- `runtime.connectNative("com.doubtstack.helper")`; a separately installed Node host registered in Chrome/Chromium native-host directories, with a `stdio` launcher and pinned local `claude` executable. The backend spawns that executable and stores Lessons on the host filesystem.
- Alt+click / Alt+Shift+D initiation, inline Shadow DOM cards, and an extension-owned panel for fallback and tool approvals.

Installing only the extension supplies none of the external executable, native-host registration, login, filesystem, or backend runtime.

## Browser feasibility

### Chrome on Android and iOS

Treat normal mobile Chrome as **unavailable for this extension deployment**. Google's supported installation instructions describe desktop extensions; the phone flow is **Add to Desktop**, which installs/enables the extension on the computer later, not on the phone. This distinction applies to the documented mobile flow. [Google installation help](https://support.google.com/chrome_webstore/answer/2664769?hl=en)

Evidence limitation: that official help page does not provide an explicit Android/iOS API support matrix. No supported on-device installation route for either was established here. Do not treat experimental Android desktop builds, third-party Chromium browsers, or mobile desktop-site mode as verified Chrome support.

### Firefox on Android

**A credible extension port, but not the current native stack.** Mozilla documents installing add-ons in Firefox Android. Its development guide explicitly warns of incomplete desktop parity, recommends MV2 for Android currently, and says background service workers are unsupported: use event pages. V2's manifest/background therefore need adaptation. [Installation](https://support.mozilla.org/en-US/kb/find-and-install-add-ons-firefox-android), [Android development guide](https://extensionworkshop.com/documentation/develop/developing-extensions-for-firefox-for-android/)

Both `runtime.connectNative` and `runtime.sendNativeMessage` are marked unsupported for ordinary Firefox Android extensions in Mozilla's compatibility data. The exception is privileged GeckoView extensions; it is not general native-host support for installed Firefox add-ons. GeckoView's documented native messaging reaches a Java message delegate in the embedding Android app, rather than launching the desktop `stdio` helper. Building that embedding browser is a separate app project. [Runtime compatibility data](https://raw.githubusercontent.com/mdn/browser-compat-data/main/webextensions/api/runtime.json), [GeckoView messaging](https://firefox-source-docs.mozilla.org/mobile/android/geckoview/consumer/web-extensions.html)

### Safari on iOS/iPadOS

**A credible Safari Web Extension port.** Apple supports these from iOS 15 and packages them as app extensions distributed with an iOS app. Existing web-extension resources can be packaged into an Xcode project. Current Apple docs also describe an App Store Connect web packager, so a Mac/Xcode is not universally required for packaging a web-only extension. Developer Program membership, packaging, testing, and distribution remain necessary. [Safari overview](https://developer.apple.com/documentation/safariservices/safari-web-extensions), [Command-line packager](https://developer.apple.com/documentation/safariservices/packaging-a-web-extension-for-safari), [Web packaging/distribution](https://developer.apple.com/documentation/safariservices/packaging-and-distributing-safari-web-extensions-with-app-store-connect)

Safari native messaging is **not the desktop host protocol**. Background/extension pages can call `browser.runtime.sendNativeMessage`; injected content scripts cannot call it directly. Safari ignores the supplied application identifier and routes to the containing app's native app extension (`NSExtensionRequestHandling`). App Groups support shared data. Apple explicitly disallows containing-iOS-app-to-extension-JavaScript push messaging; its `connectNative` port flow is described for macOS. Do not equate a generic compatibility-table “Safari iOS supported” entry with v2's persistent native port working. A native companion needs Apple-native code; the existing Node installer is not a substitute. [Apple native messaging](https://developer.apple.com/documentation/safariservices/messaging-between-the-app-and-javascript-in-a-safari-web-extension)

### Optional: Edge Android

Microsoft's mobile product page advertises extensions with OS-dependent availability, and its mobile stable release notes explicitly document Android extension-install policy support. This verifies some Android extension capability, **not arbitrary v2 sideloading or API parity**. No primary Android guarantee for v2's `nativeMessaging`, side panel, or unpacked-extension workflow was established. Keep Edge an investigation candidate, not a supported v2 target. Desktop-oriented native-messaging instructions do not establish mobile support. [Mobile product](https://explore.microsoft.com/en-us/edge/mobile), [Mobile release notes](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-relnote-mobile-stable-channel), [Native messaging](https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/native-messaging)

## Practical product paths

These are engineering recommendations inferred from the verified constraints, not implemented features.

1. **Android: Firefox port plus remote bridge.** Reuse sentence extraction and inline cards where supported; adapt manifest/background APIs. Replace native messaging with an authenticated HTTPS/WSS bridge to an always-available desktop/server running the helper/backend and Claude. Keep lesson storage there or explicitly design synchronization. Replace keyboard gestures with selection plus a visible touch action; use an extension-owned full-page/tab surface for fallback and approvals. Preserve sender/session binding and the existing approval boundary when transporting requests over the network. Remote connectivity, reconnection, cancellation, and authorization require new work.
2. **iOS: Safari port plus remote bridge.** Package a Safari Web Extension and use the same remote backend approach. If native integration is needed, add a Swift/Objective-C app extension using Apple's request/reply mechanism. Rework background lifecycle and touch UI. Neither Firefox Android nor Safari iOS supports Chrome's `sidePanel` API according to current compatibility data; replace the fallback explicitly. [Side-panel compatibility](https://raw.githubusercontent.com/mdn/browser-compat-data/main/webextensions/api/sidePanel.json)
3. **Standalone app/PWA: reduced scope, or own browser.** A PWA can receive pasted/shared text and present lessons, but its origin cannot inspect or modify arbitrary other sites' DOMs/tabs. Embedding another site does not remove same-origin restrictions and may be blocked from framing. CORS permission to fetch data is not permission to inject into an existing browser tab. [Same-origin policy](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Same-origin_policy) A native app can instead host its own browsing view and inject there—Apple documents this for `WKUserContentController`, Android documents WebView integration, and GeckoView supports embedded extensions. This means browsing inside Doubt Stack; it does not modify pages already open in another browser. [Apple WebView scripts](https://developer.apple.com/documentation/webkit/wkusercontentcontroller), [Android WebView](https://developer.android.com/develop/ui/views/layout/webapps/webview)
4. **Remote desktop: use existing v2 on the host.** Run desktop Chrome, native helper, and Claude on a reachable computer; control it from the phone. Google documents mobile remote access for Android and iOS. This preserves desktop execution; it does not inject cards into the phone's local browser. Keyboard modifiers and small-screen usability still need checking. [Android access](https://support.google.com/chrome/answer/1649523?co=GENIE.Platform%3DAndroid&hl=en), [iOS access](https://support.google.com/chrome/answer/1649523?co=GENIE.Platform%3DiOS&hl=en)

## Remaining uncertainties and acceptance checks

- Anthropic's supported Claude Code systems list desktop OSes/Linux distributions, not Android or iOS. Do not promise supported local CLI operation on either phone OS; unofficial terminal environments were not assessed. A remote bridge keeps the CLI on a supported machine. [Claude Code system requirements](https://code.claude.com/docs/en/setup#system-requirements)
- Verify each target browser/version on real devices: content-script injection and permission prompts; iframe/restricted-page behavior; touch selection; viewport/keyboard layout; extension-owned approvals; streaming during navigation, suspension, and reconnection. “Any website” must still respect browser-protected pages and access permissions.
- Validate Safari manifest/API warnings and minimum supported iOS version, Firefox background/event-page behavior, store eligibility, and authenticated remote transport before committing mobile compatibility. No claim here establishes a ready-to-ship mobile build.
