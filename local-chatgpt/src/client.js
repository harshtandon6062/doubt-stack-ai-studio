(() => {
  'use strict';
  let answerPreferences = {}, savingModels = false;
  let accountStatus = null, catalog = [], errorText = '';
  let sessionId = null, draftId = 'draft-' + crypto.randomUUID(), attached = [], fileQueue = Promise.resolve(), fileFailure = null;
  let stable = fn => fn();
  function queueFiles(fn) {
    fileQueue = fileQueue.then(async () => { await fn(); fileFailure = null; }).catch(e => { fileFailure = e; report(e); });
    return fileQueue;
  }
  function home() {
    sessionId = null; attached = [];
    queueFiles(async () => { attached = await get('files', { op: 'list', sessionId: draftId }); paint(); });
  }
  function enterSession(sess) {
    sessionId = sess.id; const target = sess.id, draft = draftId; draftId = 'draft-' + crypto.randomUUID(); attached = [];
    queueFiles(async () => { const files = await get('files', { op: 'move', from: draft, to: target }); if (sessionId === target) { attached = files; paint(); } });
  }
  const activeStreams = new Set();
  async function api(path, data, signal) {
    const response = await fetch('/api/' + path, { method: data === undefined ? 'GET' : 'POST',
      headers: { 'X-Doubt-Stack': '1', 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data), signal });
    if (!response.ok) { const payload = await response.json(); throw payload.error; }
    return response;
  }
  const get = async (path, data) => (await api(path, data)).json();
  function describeError(e) {
    return [e?.message || 'The connection failed. Try again.', e?.status && 'HTTP ' + e.status, e?.code, e?.param && 'Parameter: ' + e.param,
      e?.requestId && 'Request ID: ' + e.requestId, e?.body && 'OpenAI response: ' + JSON.stringify(e.body)].filter(Boolean).join('\n');
  }
  function report(error) { errorText = describeError(error); paint(); }
  async function action(fn) { try { await fn(); } catch (e) { report(e); } }
  async function signIn(key, consent = false) {
    if (accountStatus?.access?.local === false) throw { message: 'Complete ChatGPT sign-in on your Ubuntu computer, then refresh this page.' };
    const data = await get('auth/start', { key, consent });
    location.assign(data.url); // Normal system-browser OAuth navigation; no automated login.
  }
  async function refresh() {
    accountStatus = await get('status');
    catalog = [];
    if (accountStatus.error) errorText = describeError(accountStatus.error);
    if (accountStatus.active?.planEnabled) {
      try { catalog = await get('models'); answerPreferences = await get('answer-settings'); errorText = ''; } catch (e) { errorText = describeError(e); }
    }
    paint();
  }
  function element(tag, text, className) {
    const e = document.createElement(tag); if (text) e.textContent = text; if (className) e.className = className; return e;
  }
  function button(text, fn, className = 'btn sm') {
    const e = element('button', text, className); e.type = 'button'; if (className.includes('chatgpt-signin')) e.setAttribute('data-oai-siwc-button', ''); e.onclick = () => action(fn); return e;
  }
  function usageLink() {
    const a = element('a', 'Manage usage'); a.href = 'https://chatgpt.com/settings/usage'; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a;
  }
  function modelSelection(kind) {
    const saved = answerPreferences.account === accountStatus?.active?.key ? answerPreferences[kind] : '';
    return catalog.find(m => m.slug === saved)?.slug || catalog[0]?.slug;
  }
  function syncModelControls() {
    for (const select of document.querySelectorAll('select[data-model-kind]')) {
      select.value = modelSelection(select.dataset.modelKind) || '';
      select.disabled = savingModels || !catalog.length;
    }
  }
  function modelControls(p, explain = true) {
    if (explain) p.append(element('p', 'Choose GPT models available to this ChatGPT account. Claude’s Fast, Careful, Balanced, and Deep modes select Claude tiers; they have no direct GPT equivalent. These controls choose models and use each model’s default reasoning behavior.', 'muted'));
    for (const [kind, label] of [['lesson','Lesson model'],['doubt','Doubt model']]) {
      const wrap = element('label', '', 'set-col'), select = element('select', '', 'local-select'); select.setAttribute('aria-label', label);
      select.dataset.modelKind = kind;
      if (!catalog.length) { select.append(new Option('Sign in with plan access to load models', '')); select.disabled = true; }
      for (const model of catalog) select.append(new Option(model.display_name + ' (' + model.slug + ')', model.slug));
      select.value = modelSelection(kind) || '';
      select.disabled = savingModels || !catalog.length;
      select.onchange = () => action(async () => {
        const model = select.value; savingModels = true;
        for (const control of document.querySelectorAll('select[data-model-kind]')) control.disabled = true;
        try { answerPreferences = await get('answer-settings', { [kind]: model }); errorText = ''; }
        finally { savingModels = false; syncModelControls(); paint(); }
      });
      wrap.append(element('b', label), select); p.append(wrap);
    }
    p.append(element('small', 'Saved on Ubuntu for both devices. Changes apply to new replies.'));
  }
  function paint() { stable(paintPanel); }
  function paintPanel() {
    const panel = document.getElementById('local-account'); if (!panel) return;
    panel.replaceChildren();
    const account = accountStatus?.active;
    panel.append(element('strong', account?.planEnabled ? 'Using ChatGPT plan' : 'Use your ChatGPT plan'));
    panel.append(element('span', account?.signedIn ? account.label : 'Sign in in your browser and allow Doubt Stack to use your plan for replies. Topics are saved on this computer.'));
    if (account?.planEnabled) panel.append(element('small', 'Lesson: ' + (modelSelection('lesson') || 'No models available') + ' · Doubts: ' + (modelSelection('doubt') || 'No models available')));
    const actions = element('div', '', 'local-actions');
    const local = accountStatus?.access?.local !== false;
    if (!local) actions.append(element('small', account?.planEnabled ? 'Private phone access · Account managed on Ubuntu' : 'Complete ChatGPT sign-in and grant plan access on Ubuntu, then refresh here.'));
    else if (!account?.signedIn) actions.append(button('Continue with ChatGPT', () => signIn(account?.key), 'btn chatgpt-signin'));
    else if (!account.planEnabled) actions.append(button('Continue with ChatGPT', () => signIn(account.key, true), 'btn chatgpt-signin'), element('span', 'Plan access was not granted. Continue to enable it.'));
    if (account?.signedIn && local) actions.append(button('Sign out', async () => {
      for (const c of activeStreams) c.abort();
      const result = await get('signout', {}); await refresh();
      if (!result.revoked) report({ message: 'Signed out locally. Remote revocation was not confirmed. Disconnect Doubt Stack in ChatGPT settings.', code: 'revocation_unconfirmed' });
    }));
    const usage = usageLink(); if (errorText.includes('subscription_sharing_usage_limit_exceeded')) usage.className = 'btn primary';
    actions.append(usage); panel.append(actions);
    if (account?.planEnabled) modelControls(panel, false);
    attachmentControls(panel);
    if (errorText) { const text = element('div', errorText); text.id = 'local-error'; text.setAttribute('role', 'alert'); panel.append(text); }
  }
  function attachmentControls(panel) {
    const section = element('div', '', 'set-col'), picker = element('input');
    picker.type = 'file'; picker.multiple = true; picker.hidden = true; picker.id = 'local-file-input';
    picker.setAttribute('aria-label', 'Attach lesson files');
    picker.accept = '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.rtf,.txt,.md,.csv,.tsv,.json,.yaml,.yml,.py,.js,.ts,.java,.c,.cpp,.go,.rs,.html,.css,.png,.jpg,.jpeg,.webp,.gif';
    picker.onchange = () => {
      const files = [...picker.files], target = sessionId || draftId;
      queueFiles(async () => {
        for (const file of files) {
          if (file.size > 10 * 1024 * 1024) throw { code: 'file_too_large', message: 'Each file must be at most 10 MiB.' };
          const dataURL = await new Promise((resolve,reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject({ message: 'Could not read ' + file.name }); r.readAsDataURL(file); });
          const files = await get('files', { op: 'add', sessionId: target, name: file.name, data: dataURL.slice(dataURL.indexOf(',') + 1) });
          if ((sessionId || draftId) === target) { attached = files; paint(); }
        }
      });
    };
    const attach = button('Attach file', () => picker.click()); attach.id = 'local-attach';
    section.append(element('b', sessionId ? 'Lesson files' : 'Files for your next lesson'), attach, picker,
      element('small', 'PDF, Office documents, images, text or code. Up to 10 MiB per file, 20 MiB per lesson. Files are sent with this lesson’s questions.'));
    const list = element('div'); list.id = 'local-files'; list.setAttribute('aria-live', 'polite');
    for (const file of attached) {
      const row = element('div', '', 'local-actions');
      const name = element('span', file.name + ' · ' + Math.ceil(file.size / 1024) + ' KiB'); name.style.cssText = 'flex:1;min-width:0;overflow-wrap:anywhere';
      row.append(name,
        button('Remove', () => {
          const target = sessionId || draftId;
          return queueFiles(async () => { attached = await get('files', { op: 'delete', sessionId: target, id: file.id }); paint(); });
        })); row.querySelector('button').setAttribute('aria-label', 'Remove ' + file.name); list.append(row);
    }
    section.append(list); panel.append(section);
  }
  function settings(p, _h, learnerSettings, saveLearnerSettings, defaultProfile) {
    modelControls(p);
    const profileLabel = element('label', '', 'set-col');
    profileLabel.htmlFor = 'set-tutor-profile';
    const profile = element('textarea'); profile.id = 'set-tutor-profile'; profile.rows = 9;
    profile.value = typeof learnerSettings.tutorProfile === 'string' ? learnerSettings.tutorProfile : defaultProfile;
    profile.oninput = () => { learnerSettings.tutorProfile = profile.value; saveLearnerSettings(); };
    profileLabel.append(element('b', 'How I learn'), element('small', 'Saved in this browser and sent with every lesson, follow-up, and nested doubt. Edit these preferences to suit you.'), profile);
    p.append(profileLabel, button('Restore learning preferences', () => {
      profile.value = defaultProfile; learnerSettings.tutorProfile = defaultProfile; saveLearnerSettings();
    }));
    const phoneOrigin = accountStatus?.access?.phoneOrigin;
    if (phoneOrigin) {
      const phone = element('div', '', 'set-col');
      phone.append(element('b', 'Private phone access'));
      const link = element('a', phoneOrigin); link.href = phoneOrigin; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.style.overflowWrap = 'anywhere'; phone.append(link);
      phone.append(element('small', 'Connect Tailscale on Android and open this address in Chrome. Ubuntu must stay awake and online.'));
      if (accountStatus.access.local) phone.append(button('Disable phone access', async () => { await get('phone-access', { enabled: false }); await refresh(); document.querySelector('#sheet .ibtn')?.click(); }));
      p.append(phone);
    }
    if (accountStatus?.access?.local === false) {
      p.append(element('p', 'Manage ChatGPT accounts on Ubuntu. Model choices are shared; learning preferences are saved in this browser.', 'muted'));
      return;
    }
    const label = element('label', '', 'set-col'), picker = element('select', '', 'local-select'); picker.setAttribute('aria-label', 'ChatGPT account');
    for (const a of accountStatus?.accounts || []) picker.append(new Option(a.label + (a.signedIn ? '' : ' (signed out)'), a.key));
    if (!picker.options.length) picker.append(new Option('No saved accounts', ''));
    picker.value = accountStatus?.active?.key || '';
    picker.onchange = () => action(async () => {
      const a = accountStatus.accounts.find(a => a.key === picker.value);
      if (!a.signedIn) return signIn(a.key);
      for (const c of activeStreams) c.abort();
      await get('account', { key: a.key }); await refresh();
      document.querySelector('#sheet .ibtn')?.click(); document.getElementById('b-settings').click();
    });
    label.append(element('b', 'ChatGPT account'), picker); p.append(label);
    p.append(button('Add ChatGPT account or workspace', () => signIn(), 'btn chatgpt-signin'));
    if (accountStatus?.active) p.append(button('Continue with ChatGPT', () => signIn(accountStatus.active.key, !accountStatus.active.planEnabled), 'btn chatgpt-signin'));
    p.append(button('Refresh available GPT models', async () => { await refresh(); document.querySelector('#sheet .ibtn')?.click(); document.getElementById('b-settings').click(); }), usageLink());
  }
  function snapshot(item) { return { ...item, data: () => item.data }; }
  function doc(path) {
    return { path, id: path.split('/').pop(), get: async () => snapshot(await get('db', { op: 'get', path })),
      set: data => get('db', { op: 'set', path, data }), delete: () => get('db', { op: 'delete', path }), collection: sub => collection(path + '/' + sub) };
  }
  function collection(path, order, limit) {
    return { path, doc: id => doc(path + '/' + id), orderBy: (key, direction) => collection(path, [key, direction], limit), limit: n => collection(path, order, n),
      get: async () => { const data = await get('db', { op: 'list', path, order, limit }); const docs = data.docs.map(snapshot); return { docs, size: docs.length, empty: !docs.length }; } };
  }
  async function sample(input, options) {
    await ready;
    await fileQueue;
    if (fileFailure) throw fileFailure;
    if (!accountStatus?.active?.planEnabled) throw { code: 'sign_in_required', message: 'Continue with ChatGPT and grant plan access above, then try again.' };
    const ctl = new AbortController(); activeStreams.add(ctl);
    const cancel = () => ctl.abort(); options.signal?.addEventListener('abort', cancel, { once: true });
    if (options.signal?.aborted) cancel();
    let text = '', completed = false;
    try {
      answerPreferences = await (await api('answer-settings', undefined, ctl.signal)).json(); syncModelControls(); paint();
      const model = modelSelection(options.kind);
      if (!model) throw { code: 'model_unavailable', message: 'No GPT models are available. Refresh the model list in Settings.' };
      const response = await api('reply', { input, model, kind: options.kind, sessionId: options.sessionId }, ctl.signal);
      let pending = ''; const decoder = new TextDecoder();
      for await (const chunk of response.body) {
        pending += decoder.decode(chunk, { stream: true });
        let end;
        while ((end = pending.indexOf('\n')) >= 0) {
          const line = pending.slice(0, end); pending = pending.slice(end + 1); if (!line) continue;
          const event = JSON.parse(line);
          if (event.type === 'delta') { text += event.delta; options.onText?.({ text, delta: event.delta }); }
          if (event.type === 'done') completed = true;
          if (event.type === 'error') throw event.error;
        }
      }
      if (!completed) throw { code: 'stream_interrupted', message: 'The reply ended before completion. Partial text was kept.' };
      return { text, truncated: false };
    } catch (e) {
      if (ctl.signal.aborted) throw { code: 'cancelled', text };
      report(e); throw { ...e, message: e.message, text };
    } finally { activeStreams.delete(ctl); options.signal?.removeEventListener('abort', cancel); }
  }
  const ready = new Promise(resolve => document.addEventListener('DOMContentLoaded', () => action(async () => {
    await refresh();
    const a = accountStatus.active;
    if (a?.planEnabled) {
      let seen; try { seen = localStorage.getItem('ds.local.welcome.' + a.key); } catch {}
      if (!seen) {
        const dialog = element('dialog', '', 'local-dialog');
        dialog.append(element('h2', 'You’re using your ChatGPT plan'), element('p', 'Eligible replies in Doubt Stack use your ChatGPT plan. Review limits and manage access in ChatGPT settings.'), usageLink(), button('Got it', () => {
          try { localStorage.setItem('ds.local.welcome.' + a.key, '1'); } catch {} dialog.close(); dialog.remove();
        })); document.body.append(dialog); dialog.showModal();
      }
    }
  }).finally(resolve), { once: true }));
  const downloads = { save: async ({ filename, data }) => {
    const url = URL.createObjectURL(new Blob([data], { type: 'text/markdown;charset=utf-8' }));
    const a = element('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { status: 'saved' };
  } };
  window.doubtStackLocal = { describeError, settings, enterSession, home, setStableScroll(fn) { stable = fn; }, use: async name => {
    // Saving is available even before sign-in and during temporary auth failures.
    return { sample, db: { doc, collection }, user: { id: async () => 'local' }, downloads }[name] || null;
  } };
})();
