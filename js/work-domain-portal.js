'use strict';

(() => {
  const work = window.WorkDomains;
  let scope = null;
  let selected = null;
  let focus = null;
  let clientId = null;
  const drafts = new Map();

  function tablist() {
    return document.getElementById('workDomainTabs');
  }

  function panel() {
    return document.getElementById('workDomainPanel');
  }

  function element(tag, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  }

  function renderPanel() {
    const domain = work.active(scope?.selection).find(item => item.id === selected);
    panel().replaceChildren();
    if (!domain) return;
    if (!drafts.has(domain.id)) drafts.set(domain.id, work.normalizeAnswers(domain, scope.answers[domain.id]));
    const draft = drafts.get(domain.id);
    panel().setAttribute('aria-labelledby', 'work-tab-' + domain.id);
    const form = element('form');
    form.className = 'work-domain-form';
    for (const [id, label, hint] of domain.fields) {
      const field = element('label', label);
      const help = element('small', hint);
      help.id = 'work-help-' + id;
      const input = element('textarea');
      input.value = draft[id];
      input.maxLength = 1000;
      input.setAttribute('aria-describedby', help.id);
      input.oninput = () => { draft[id] = input.value; };
      field.append(help, input);
      form.append(field);
    }
    const save = element('button', 'Enregistrer mes réponses');
    save.className = 'marcel-send';
    save.type = 'submit';
    const discuss = element('button', 'En parler avec Marcel');
    discuss.className = 'marcel-send';
    discuss.type = 'button';
    discuss.hidden = window.currentPhase !== 5 || !window.hasVirtualTourAccess();
    const status = element('output');
    status.setAttribute('role', 'status');
    discuss.onclick = () => {
      const input = document.getElementById('marcelInput');
      if (!input || input.disabled) return;
      focus = domain.id;
      if (!input.value.trim()) input.value = 'Aide-moi à préciser mon avant-projet pour le domaine « ' + domain.label + ' ».';
      input.focus();
    };
    form.append(save, discuss, status);
    form.onsubmit = async event => {
      event.preventDefault();
      const dossier = clientId;
      const savedDraft = { ...draft };
      save.disabled = true;
      status.textContent = 'Enregistrement en cours…';
      try {
        const token = await window.ensureIdentityAccessToken();
        if (!token || dossier !== clientId) throw new Error('Reconnectez-vous pour enregistrer vos réponses.');
        const response = await fetch('/.netlify/functions/save-work-brief', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Scantorenov-Session': token },
          body: JSON.stringify({ clientId: dossier, domain: domain.id, answers: savedDraft })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Enregistrement indisponible.');
        if (dossier !== clientId || scope?.selection?.[domain.id] !== true) return;
        scope.answers[domain.id] = data.answers;
        status.textContent = 'Réponses enregistrées. Marcel peut les utiliser dans vos échanges.';
      } catch (error) {
        status.textContent = error.message || 'Enregistrement indisponible.';
      } finally {
        save.disabled = false;
      }
    };
    panel().append(form);
  }

  function select(id, moveFocus) {
    selected = id;
    for (const tab of tablist().children) {
      const active = tab.dataset.domain === id;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      if (active && moveFocus) tab.focus();
    }
    renderPanel();
  }

  function mount(id, data) {
    if (id !== clientId) {
      drafts.clear();
      selected = null;
      focus = null;
    }
    clientId = id;
    scope = data;
    const active = work.active(scope?.selection);
    document.getElementById('workDomainSection').hidden = !active.length;
    tablist().replaceChildren();
    panel().replaceChildren();
    if (!active.length) return;
    for (const [index, domain] of active.entries()) {
      const tab = element('button', domain.label);
      tab.id = 'work-tab-' + domain.id;
      tab.type = 'button';
      tab.dataset.domain = domain.id;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', 'workDomainPanel');
      tab.onclick = () => select(domain.id, false);
      tab.onkeydown = event => {
        let next;
        if (event.key === 'Home') next = 0;
        if (event.key === 'End') next = active.length - 1;
        if (['ArrowDown', 'ArrowRight'].includes(event.key)) next = (index + 1) % active.length;
        if (['ArrowUp', 'ArrowLeft'].includes(event.key)) next = (index + active.length - 1) % active.length;
        if (next === undefined) return;
        event.preventDefault();
        select(active[next].id, true);
      };
      tablist().append(tab);
    }
    select(active.some(domain => domain.id === selected) ? selected : active[0].id, false);
  }

  function report() {
    if (!scope?.selection || Object.values(scope.selection).every(value => value === null)) return null;
    const root = element('div');
    const active = work.active(scope.selection);
    if (!active.length) root.append(element('p', 'Aucun domaine de travaux retenu à ce stade.'));
    for (const domain of active) {
      const section = element('section');
      section.className = 'rp-work-domain';
      section.append(element('h3', domain.label));
      const list = element('dl');
      for (const [id, label] of domain.fields) {
        list.append(element('dt', label), element('dd', scope.answers[domain.id]?.[id] || 'À préciser'));
      }
      section.append(list);
      root.append(section);
    }
    return root.innerHTML;
  }

  window.WorkDomainPortal = {
    mount,
    report,
    context() {
      if (!scope?.selection) return null;
      return { ...scope, focus: scope.selection[focus] === true ? focus : null };
    }
  };
})();
