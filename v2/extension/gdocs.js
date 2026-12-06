// Source fetching runs in the service worker, using Chrome's authenticated session.
// Kept separate from the page/card engine and reusable by offline boundary fixtures.
(() => {
  function docUrl(value) {
    const u = new URL(value);
    const match = /^\/document\/(?:u\/\d+\/)?d\/([\w-]+)/.exec(u.pathname);
    return u.origin === 'https://docs.google.com' && match
      ? `https://docs.google.com/document/d/${match[1]}/edit` : null;
  }

  function sourceUrl(value) {
    const u = new URL(value);
    if (!['https:', 'http:', 'file:'].includes(u.protocol)) throw new Error('Open an HTTP, HTTPS, or local file PDF.');
    return docUrl(value) || u.href;
  }

  function encode(bytes) {
    let text = '';
    for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(text);
  }

  async function fetchSource(value, format = 'pdf', deps = {}) {
    const url = sourceUrl(value);
    if (!['pdf', 'html'].includes(format) || (format === 'html' && !docUrl(url))) throw new Error('HTML reader mode is available for Google Docs.');
    if (url.startsWith('file:') && !(await deps.fileAccess?.())) {
      throw new Error('To read this local PDF, open chrome://extensions, choose Doubt Stack → Details, enable “Allow access to file URLs”, then retry.');
    }
    const endpoint = docUrl(url) ? url.replace(/\/edit$/, `/export?format=${format}`) : url;
    const response = await (deps.fetch || fetch)(endpoint, { credentials: 'include', redirect: 'follow', cache: 'no-store' });
    if (!response.ok) throw new Error(`Export failed (${response.status}). Sign in to Google Docs and check that you can open the Source, then retry.`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (format === 'pdf' && new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') {
      throw new Error('The export did not return a PDF. Sign in to Google Docs in this Chrome profile, then retry.');
    }
    if (format === 'html' && /accounts\.google\.com|ServiceLogin/.test(response.url)) {
      throw new Error('Sign in to Google Docs in this Chrome profile, then retry.');
    }
    return { type: format, data: encode(bytes), url };
  }

  function viewerUrl(runtime, url, format = 'pdf') {
    return `${runtime.getURL('pdf-viewer.html')}?source=${encodeURIComponent(sourceUrl(url))}&mode=${format}`;
  }

  // Only our own viewer may request credentialed exports or rewrite its tab identity.
  function isViewer(sender, runtime) {
    return sender?.id === runtime.id && (sender.frameId ?? 0) === 0 &&
      sender.url?.startsWith(runtime.getURL('pdf-viewer.html') + '?');
  }

  function canonicalSender(sender, runtime) {
    if (!isViewer(sender, runtime)) return sender;
    const url = sourceUrl(new URL(sender.url).searchParams.get('source'));
    return { ...sender, reader: true, tab: { ...sender.tab, url }, url };
  }

  function install({ coordinator, openPanelSync }) {
    const runtime = chrome.runtime;
    const prefix = runtime.getURL('pdf-viewer.html');
    const readerTabs = new Set();
    chrome.tabs.onRemoved.addListener(id => readerTabs.delete(id));
    const route = async (msg, sender) => {
      if (msg.type === 'panel.readerOpen') {
        if (!sender.url?.startsWith(runtime.getURL('panel.html'))) throw new Error('Open the reader from Doubt Stack.');
        const tab = await chrome.tabs.get(msg.tabId);
        await chrome.tabs.create({ url: viewerUrl(runtime, tab.url) });
        return { ok: true };
      }
      if (isViewer(sender, runtime)) {
        const tab = sender.tab || await chrome.tabs.get(msg.readerTabId);
        if (tab.url !== sender.url) throw new Error('Reader tab does not match.');
        readerTabs.add(tab.id);
        sender = canonicalSender({ ...sender, tab }, runtime);
      }
      if (msg.type.startsWith('reader.') || msg.type.startsWith('cs.reader')) {
        if (!sender.reader) throw new Error('This action requires the Doubt Stack reader.');
      }
      if (msg.type === 'reader.fetch') {
        return { ok: true, asset: await fetchSource(sender.tab.url, msg.format, {
          fileAccess: () => chrome.extension.isAllowedFileSchemeAccess(),
        }) };
      }
      if (sender.reader && msg.type === 'cs.openPanel') {
        await openPanelSync(sender.tab.id, sender.tab.windowId);
        return { ok: true };
      }
      if (sender.reader) msg = { ...msg, source: { ...msg.source, url: sender.tab.url }, url: sender.tab.url };
      if (msg.type === 'panel.getState' && msg.tabInfo?.url?.startsWith(prefix)) {
        msg = { ...msg, tabInfo: { ...msg.tabInfo, url: sourceUrl(new URL(msg.tabInfo.url).searchParams.get('source')) } };
      }
      return coordinator.handleMessage(msg, sender);
    };
    chrome.action.onClicked.addListener(tab => {
      if (tab.url && (docUrl(tab.url) || /\.pdf(?:[?#]|$)/i.test(tab.url))) {
        chrome.tabs.create({ url: viewerUrl(runtime, tab.url) }).catch(console.warn);
      }
    });
    return {
      handleMessage: route,
      deliver(tabId, msg) { if (!readerTabs.has(tabId)) return; runtime.sendMessage({ ...msg, readerTabId: tabId }).catch(() => {}); },
      tabInfo(tab) {
        if (!tab.url?.startsWith(prefix)) { readerTabs.delete(tab.id); return tab; }
        readerTabs.add(tab.id);
        try { return { ...tab, url: sourceUrl(new URL(tab.url).searchParams.get('source')) }; }
        catch { return tab; }
      },
    };
  }

  globalThis.DSReader = { install, docUrl, sourceUrl, encode, fetchSource, viewerUrl, isViewer, canonicalSender };
})();
