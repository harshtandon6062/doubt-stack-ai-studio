// Loaded on demand for explicit full-Chat fetches. No background conversation syncing.
(() => {
  function platformFor(url) {
    try {
      const host = new URL(url).hostname;
      if (host === 'claude.ai') return 'claude';
      if (['chatgpt.com', 'chat.openai.com'].includes(host)) return 'chatgpt';
      if (['gemini.google.com', 'aistudio.google.com'].includes(host)) return 'lazy';
      if (host === 'app.t3.codes') return 't3';
    } catch {}
    return null;
  }
  function citationsFrom(value, insideCitation = false, result = new Set()) {
    if (insideCitation && typeof value === 'string' && /^https?:\/\//.test(value)) result.add(value);
    if (Array.isArray(value)) for (const item of value) citationsFrom(item, insideCitation, result);
    else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) {
      const citation = insideCitation || /citation|sources|search_result|source_attribution|content_references/i.test(key);
      if (citation && typeof item === 'string' && /^(url|uri|href)$/.test(key) && /^https?:\/\//.test(item)) result.add(item);
      else citationsFrom(item, citation, result);
    }
    return [...result];
  }
  async function loadFullChat({ url = location.href, platform = platformFor(url), allowFixtureOrigin = false } = {}) {
    const source = new URL(url);
    if (source.origin !== location.origin) throw new Error('Open a Chat on the same site to use its login.');
    if (!allowFixtureOrigin && platform !== platformFor(source.href)) throw new Error('This Chat platform is not supported.');
    const headers = {};
    async function json(endpoint) {
      const response = await fetch(new URL(endpoint, source.origin), { credentials: 'include', headers, cache: 'no-store', signal: AbortSignal.timeout(30000) });
      if ([401, 403].includes(response.status)) throw new Error('Could not load this Chat. Sign in on this site, then try again.');
      if (!response.ok) throw new Error(`Could not load the full Chat (${response.status}). Keep studying the saved page or try again.`);
      try { return await response.json(); } catch { throw new Error('The Chat API changed or returned a login page. Keep studying the page snapshot.'); }
    }
    let data, title;
    const documents = [], documentWarnings = [];
    if (platform === 'chatgpt') {
      const id = /^\/c\/([\w-]+)/.exec(source.pathname)?.[1];
      if (!id) throw new Error('Open a saved ChatGPT conversation first.');
      const session = await json('/api/auth/session');
      if (!session.accessToken) throw new Error('Sign in to ChatGPT, then try again.');
      headers.Authorization = `Bearer ${session.accessToken}`;
      data = await json(`/backend-api/conversation/${encodeURIComponent(id)}`);
      if (!data.mapping || typeof data.mapping !== 'object') throw new Error('The ChatGPT conversation format changed. Keep studying the page snapshot.');
      title = data.title;
      const attachments = new Map();
      const visit = (value, inFiles = false) => {
        if (Array.isArray(value)) { for (const item of value) visit(item, inFiles); return; }
        if (!value || typeof value !== 'object') return;
        const id = value.file_id || value.id;
        if (inFiles && typeof id === 'string' && /^file-[\w-]+$/.test(id) &&
            !['extracted_text', 'extracted_content', 'text'].some(key => typeof value[key] === 'string' && value[key])) attachments.set(id, value);
        for (const [key, item] of Object.entries(value)) visit(item, inFiles || /^(attachments|files)$/.test(key));
      };
      visit(data);
      for (const [id, attachment] of attachments) {
        // Images are preserved in the API's multimodal tree; download document text
        // only when the conversation did not already supply its extracted content.
        const name = attachment.name || attachment.filename || id;
        if (/^image\//.test(attachment.mime_type || attachment.mimeType || '')) continue;
        try {
          const download = await json(`/backend-api/files/${encodeURIComponent(id)}/download`);
          const endpoint = new URL(download.download_url || download.url);
          if (endpoint.protocol !== 'https:' && !(allowFixtureOrigin && endpoint.origin === source.origin)) throw new Error('Invalid file URL');
          // A signed file URL may use a different host. Never send the session bearer
          // token or cross-site credentials to it, and never persist the signed URL.
          const response = await fetch(endpoint, { credentials: endpoint.origin === source.origin ? 'include' : 'omit', signal: AbortSignal.timeout(30000) });
          if (!response.ok) throw new Error('File download failed');
          const type = response.headers.get('content-type') || attachment.mime_type || '';
          if (!/^text\/|json|xml|javascript/.test(type) && !/\.(txt|md|csv|tsv|json|xml|html?|js|ts|py|java|c|cpp|rs|go)$/i.test(name)) throw new Error('No extracted document text');
          const text = await response.text();
          const body = /html/i.test(type) ? new DOMParser().parseFromString(text, 'text/html').body.textContent : text;
          documents.push({ name, text: body });
        } catch { documentWarnings.push(name); }
      }
    } else if (platform === 'claude') {
      const id = /^\/chat\/([\w-]+)/.exec(source.pathname)?.[1];
      if (!id) throw new Error('Open a saved Claude conversation first.');
      const organizations = await json('/api/organizations');
      const cookieOrg = /(?:^|;\s*)lastActiveOrg=([^;]+)/.exec(document.cookie)?.[1];
      const orgs = Array.isArray(organizations) ? organizations : [];
      const ordered = [...orgs].sort((a, b) => Number(b.uuid === cookieOrg) - Number(a.uuid === cookieOrg));
      let lastError;
      for (const org of ordered) {
        if (!org.uuid) continue;
        try {
          data = await json(`/api/organizations/${encodeURIComponent(org.uuid)}/chat_conversations/${encodeURIComponent(id)}?tree=True&render_all_tools=true&render_all_messages=true`);
          break;
        } catch (error) { lastError = error; }
      }
      if (!data) throw lastError || new Error('Sign in to Claude, then try again.');
      if (!Array.isArray(data.chat_messages)) throw new Error('The Claude conversation format changed. Keep studying the page snapshot.');
      title = data.name;
    } else throw new Error('Use Load the full chat on Claude, ChatGPT or T3.');
    // Preserve every branch, tool/connector output and extracted attachment field, including
    // unknown fields. A DOM-only transcript would drop unmounted and non-current branches.
    const documentText = documents.map(d => `# Uploaded document: ${d.name}\n\n${d.text}`).join('\n\n');
    const warning = documentWarnings.length ? `Some uploaded files did not provide readable text: ${documentWarnings.join(', ')}. Their names are saved in the Chat copy.` : null;
    return { url: source.href, title: title || document.title,
      text: `# ${title || document.title}\n\n${JSON.stringify(data, null, 2)}` + (documentText ? '\n\n' + documentText : '') + (warning ? '\n\n' + warning : ''),
      citations: citationsFrom(data), warning };
  }

  async function captureLazy({ root = document.body, extractText = () => root.innerText, settleMs = 300, maxPasses = 30 } = {}) {
    const candidates = [document.scrollingElement, ...root.querySelectorAll('*')].filter(el => el && el.scrollHeight > el.clientHeight + 1 &&
      (el === document.scrollingElement || /auto|scroll/.test(getComputedStyle(el).overflowY)));
    const positions = candidates.map(el => [el, el.scrollTop, el.scrollHeight]);
    const chunks = [], seen = new Set(), images = new Map();
    const collect = () => {
      const text = extractText();
      if (text && !seen.has(text)) { seen.add(text); chunks.unshift(text); }
      for (const img of root.querySelectorAll('img')) {
        if (img.closest('[data-doubt-stack-host]')) continue;
        const url = img.currentSrc || img.src;
        if (!url) continue;
        const picture = images.get(url) || { url, alt: img.alt || '' };
        if (!picture.dataUrl) {
          try {
            if (/^data:image\/png;base64,/.test(url)) picture.dataUrl = url;
            else if (img.complete && img.naturalWidth) {
              const canvas = document.createElement('canvas'); canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
              canvas.getContext('2d').drawImage(img, 0, 0); picture.dataUrl = canvas.toDataURL('image/png');
            }
          } catch {} // The background can fetch an image blocked by canvas origin rules.
        }
        images.set(url, picture);
      }
    };
    let stable = 0, previous = '';
    try {
      collect();
      for (let pass = 0; pass < maxPasses; pass++) {
        for (const el of candidates) { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')); }
        await new Promise(resolve => setTimeout(resolve, settleMs));
        collect();
        const signature = candidates.map(el => el.scrollHeight).join(',') + ':' + chunks[0];
        stable = signature === previous ? stable + 1 : 0; previous = signature;
        if (stable >= 3) break;
      }
      // A lazy view can also virtualize the bottom when loading earlier turns. Keep all
      // observed text, coalescing cumulative snapshots without a separate size cutoff.
      const text = chunks.filter((chunk, i) => !chunks.some((other, j) => i !== j && other.length > chunk.length && other.includes(chunk))).join('\n\n');
      const pictures = await Promise.all([...images.values()].map(async picture => {
        if (picture.dataUrl) return picture;
        try {
          const img = [...root.querySelectorAll('img')].find(el => (el.currentSrc || el.src) === picture.url);
          if (!img?.complete || !img.naturalWidth) return picture;
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
          canvas.getContext('2d').drawImage(img, 0, 0);
          return { ...picture, dataUrl: canvas.toDataURL('image/png') };
        } catch { return picture; } // Cross-origin images still retain their original URL and alt text.
      }));
      return { text, pictures, incomplete: stable < 3 };
    } finally { for (const [el, top, height] of positions) el.scrollTop = top + Math.max(0, el.scrollHeight - height); }
  }
  globalThis.DSChatSources = { platformFor, loadFullChat, captureLazy };
})();
