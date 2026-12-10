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
    if (Array.isArray(value)) for (const item of value) citationsFrom(item, insideCitation, result);
    else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) {
      const citation = insideCitation || /citation|sources|search_result|source_attribution/i.test(key);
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
      const response = await fetch(new URL(endpoint, source.origin), { credentials: 'include', headers, cache: 'no-store' });
      if ([401, 403].includes(response.status)) throw new Error('Could not load this Chat. Sign in on this site, then try again.');
      if (!response.ok) throw new Error(`Could not load the full Chat (${response.status}). Keep studying the saved page or try again.`);
      try { return await response.json(); } catch { throw new Error('The Chat API changed or returned a login page. Keep studying the page snapshot.'); }
    }
    let data, title;
    if (platform === 'chatgpt') {
      const id = /^\/c\/([\w-]+)/.exec(source.pathname)?.[1];
      if (!id) throw new Error('Open a saved ChatGPT conversation first.');
      const session = await json('/api/auth/session');
      if (!session.accessToken) throw new Error('Sign in to ChatGPT, then try again.');
      headers.Authorization = `Bearer ${session.accessToken}`;
      data = await json(`/backend-api/conversation/${encodeURIComponent(id)}`);
      if (!data.mapping || typeof data.mapping !== 'object') throw new Error('The ChatGPT conversation format changed. Keep studying the page snapshot.');
      title = data.title;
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
    return { url: source.href, title: title || document.title, text: `# ${title || document.title}\n\n${JSON.stringify(data, null, 2)}`, citations: citationsFrom(data) };
  }

  async function captureLazy({ root = document.body, extractText = () => root.innerText, settleMs = 300, maxPasses = 30 } = {}) {
    const candidates = [document.scrollingElement, ...root.querySelectorAll('*')].filter(el => el && el.scrollHeight > el.clientHeight + 80 &&
      (el === document.scrollingElement || /auto|scroll/.test(getComputedStyle(el).overflowY)));
    const positions = candidates.map(el => [el, el.scrollTop]);
    const chunks = [], seen = new Set(), images = new Map();
    const collect = () => {
      const text = extractText();
      if (text && !seen.has(text)) { seen.add(text); chunks.unshift(text); }
      for (const img of root.querySelectorAll('img')) {
        if (img.closest('[data-doubt-stack-host]')) continue;
        const url = img.currentSrc || img.src;
        if (url && !images.has(url)) images.set(url, { url, alt: img.alt || '' });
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
      return { text, pictures: [...images.values()], incomplete: stable < 3 };
    } finally { for (const [el, top] of positions) el.scrollTop = top; }
  }
  globalThis.DSChatSources = { platformFor, loadFullChat, captureLazy };
})();
