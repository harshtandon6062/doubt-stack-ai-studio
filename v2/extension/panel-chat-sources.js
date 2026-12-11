(() => {
  globalThis.DSPanelChatSources = { install({ send, getPayload, getTabId }) {
    const root = document.createElement('section'); root.className = 'stack'; root.id = 'chat-source-controls';
    const load = document.createElement('button'); load.type = 'button'; load.className = 'btn-chip'; load.id = 'load-full-chat'; load.textContent = 'Load the full chat';
    const add = document.createElement('button'); add.type = 'button'; add.className = 'btn-chip'; add.id = 'add-another-chat'; add.textContent = 'Add another chat';
    const form = document.createElement('form'); form.hidden = true;
    const input = document.createElement('input'); input.type = 'url'; input.required = true; input.placeholder = 'Claude or ChatGPT conversation URL'; input.setAttribute('aria-label', 'Another chat URL');
    const attach = document.createElement('button'); attach.type = 'submit'; attach.className = 'btn-chip'; attach.textContent = 'Snapshot chat';
    const status = document.createElement('span'); status.className = 'hint'; status.setAttribute('role', 'status');
    form.append(input, attach); root.append(load, add, form, status); document.getElementById('lesson-topic-row').after(root);
    let busy = false;
    async function capture(additional) {
      if (busy) return; busy = true; load.disabled = add.disabled = attach.disabled = true;
      status.textContent = 'Loading the full chat…';
      const tabId = getTabId();
      try {
        const res = await send({ type: additional ? 'panel.addAnotherChat' : 'panel.loadFullChat', tabId, ...(additional ? { url: input.value } : {}) });
        status.textContent = res?.ok ? (res.warning || (additional ? 'Chat saved in the Lesson library.' : 'Full chat saved. Earlier Doubts keep their saved copy.')) : res?.error || 'Could not load the Chat. Try again.';
        if (res?.ok && additional) { form.hidden = true; input.value = ''; }
      } catch (e) { status.textContent = e.message; }
      finally { busy = false; load.disabled = add.disabled = attach.disabled = false; }
    }
    load.onclick = () => void capture(false);
    add.onclick = () => { form.hidden = !form.hidden; if (!form.hidden) input.focus(); };
    form.onsubmit = event => { event.preventDefault(); void capture(true); };
    return { update(payload) {
      const platform = globalThis.DSChatSources?.platformFor(payload?.tab?.url);
      if (payload?.sourceCaptureWarning && !busy) status.textContent = payload.sourceCaptureWarning;
      load.hidden = !['claude', 'chatgpt', 't3'].includes(platform);
      add.hidden = !payload?.lesson;
      root.hidden = load.hidden && add.hidden;
      // Keep an unsent URL intact during streaming and Topic updates.
    } };
  } };
})();
