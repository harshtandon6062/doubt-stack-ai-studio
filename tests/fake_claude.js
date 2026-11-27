(() => {
  const store = JSON.parse(localStorage.getItem('fakedb') || '{}');
  const persist = () => localStorage.setItem('fakedb', JSON.stringify(store));
  const clone = (x) => JSON.parse(JSON.stringify(x));
  function docRef(path) {
    return {
      id: path.split('/').pop(), path,
      async get() { const d = store[path]; return { id: path.split('/').pop(), exists: !!d, data: () => d ? Object.freeze(clone(d)) : undefined, metadata: {} }; },
      async set(data) { if (path.split('/').length % 2) throw { code: 'invalid_argument', message: 'odd path' }; store[path] = clone(data); persist(); },
      async update(data) { Object.assign(store[path], clone(data)); persist(); },
      async delete() { delete store[path]; persist(); },
      collection(sub) { return colRef(path + '/' + sub); },
    };
  }
  function colRef(path, order, lim) {
    if (path.split('/').length % 2 === 0) throw new TypeError('collection path must be odd: ' + path);
    return {
      path,
      doc(id) { return docRef(path + '/' + (id || Math.random().toString(36).slice(2))); },
      orderBy(f, dir) { return colRef(path, [f, dir || 'asc'], lim); },
      limit(n) { return colRef(path, order, n); },
      async get() {
        const segs = path.split('/').length;
        let docs = Object.keys(store).filter(k => k.startsWith(path + '/') && k.split('/').length === segs + 1)
          .map(k => ({ id: k.split('/').pop(), exists: true, data: () => Object.freeze(clone(store[k])), metadata: {} }));
        if (order) docs.sort((a, b) => ((a.data()[order[0]] || 0) - (b.data()[order[0]] || 0)) * (order[1] === 'desc' ? -1 : 1));
        if (lim) docs = docs.slice(0, lim);
        return { docs, size: docs.length, empty: !docs.length };
      },
    };
  }
  const db = { doc: docRef, collection: (p) => colRef(p) };
  window.__inputs = []; window.__opts = []; window.__delay = 20;
  async function sample(input, opts = {}) {
    window.__inputs.push(input); window.__opts.push({ modelTier: opts.modelTier, cache: opts.cache });
    const isDoubt = Array.isArray(input) && input[0].content.includes('paused on one passage');
    const text = isDoubt
      ? "Short answer: it **depends on the passage**. Here is a tiny example that makes it concrete for you.\n\nSecond paragraph of the doubt answer, with more detail so there is something to tap on. It has a second sentence too, which is useful for testing taps."
      : "# Overview\n\nThis is the first paragraph of the main answer. It has a couple of sentences that are long enough to tap. Here is another sentence to tap on, and it keeps going a little.\n\n- First point in a list\n- Second point with `code`\n\n```js\nconst x = 1;\nconsole.log(x);\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\nFinal paragraph of the main answer, long enough to be split into sentences by the segmenter. It keeps going for a while longer than that. And it ends here.";
    const chunks = text.match(/[\s\S]{1,14}/g);
    let acc = '';
    await new Promise(r => setTimeout(r, 40));
    for (const c of chunks) {
      if (opts.signal && opts.signal.aborted) throw { code: 'cancelled', message: 'aborted', text: acc };
      acc += c; if (opts.onText) opts.onText({ text: acc, delta: c });
      await new Promise(r => setTimeout(r, window.__delay));
    }
    if (opts.signal && opts.signal.aborted) throw { code: 'cancelled', message: 'aborted', text: acc };
    return { text: acc, truncated: false, modelTierApplied: opts.modelTier || 'default' };
  }
  const user = { id: async () => 'u_test', isOwner: async () => true, canEdit: async () => true, can: async () => true, me: async () => ({ id: 'u_test' }) };
  const downloads = { save: async (r) => { window.__download = { filename: r.filename, size: String(r.data).length }; return { status: 'saved' }; } };
  const permissions = { state: async () => 'granted', request: async () => ({}), manage: async () => {} };
  const map = { sample, db, user, downloads, permissions };
  window.claude = { use: (n) => new Promise(r => setTimeout(() => r(map[n] || null), 15)) };
})();
