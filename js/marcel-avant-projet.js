'use strict';

(() => {
  const fields = [
    ['floor', 'Sol'],
    ['walls', 'Murs'],
    ['ceiling', 'Plafond et éclairage'],
    ['furniture', 'Mobilier'],
    ['notes', 'Autres consignes et références']
  ];
  const receiver = 'contact@scantorenov.com';

  function imageUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' ? url.href : '';
    } catch {
      return '';
    }
  }

  function buildPrompt(room, changes) {
    const edits = fields.filter(([key]) => changes[key])
      .map(([key, label]) => ({ zone: label, modification: changes[key] }));
    return JSON.stringify({
      task: 'Edit image 1 in place to visualize the described renovation. Produce one realistic photograph.',
      room,
      edits,
      constraints: [
        'Apply each edit to its named surface or object. Use left and right from the camera viewpoint.',
        'Preserve the camera position, framing, perspective, room proportions, doors, windows and openings.',
        'Preserve all surfaces and objects that are outside the requested edits.',
        'Do not add people, annotations, text or borders.'
      ]
    });
  }

  async function renderVariant(room, changes, photo, clientId) {
    const source = photo.src;
    const ratio = photo.naturalWidth && photo.naturalHeight
      ? photo.naturalWidth / photo.naturalHeight
      : 1;
    const size = value => Math.max(256, Math.round(value / 32) * 32);
    const token = await window.ensureIdentityAccessToken();
    if (!token) throw new Error('Reconnectez-vous pour générer un visuel.');
    const response = await fetch('/.netlify/functions/generate-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Scantorenov-Session': token },
      body: JSON.stringify({
        provider: 'together-flux2-pro',
        clientId,
        description: room,
        imageUrl: source,
        prompt: buildPrompt(room, changes),
        width: size(1024 * Math.min(1, ratio)),
        height: size(1024 * Math.min(1, 1 / ratio))
      })
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 429) throw new Error('Le service est très sollicité. Réessayez dans quelques instants.');
    if (response.status === 400 && /imageurl/i.test(data.error || '')) {
      throw new Error('Cette photo ne peut pas être traitée. Choisissez une autre photo du dossier.');
    }
    if (response.status === 401 || response.status === 403 || response.status === 404) {
      throw new Error('Impossible de vérifier votre dossier. Reconnectez-vous puis réessayez.');
    }
    if (response.status === 422) throw new Error('Le moteur n’a pas pu traiter cette photo ou ces consignes. Essayez une autre vue.');
    const result = imageUrl(data.imageUrl || data.url);
    if (!response.ok || !result) throw new Error('Le rendu est indisponible. Vos consignes sont conservées.');
    return result;
  }

  let dialog;
  let dossier;
  const dossiers = new Map();

  function buildDialog() {
    const modal = document.createElement('dialog');
    modal.className = 'marcel-project';
    modal.setAttribute('aria-labelledby', 'marcel-project-title');
    modal.innerHTML = `
      <div class="mp-heading"><h2 id="marcel-project-title">Imaginer ma pièce rénovée</h2>
      <button type="button" data-action="close" aria-label="Fermer">×</button></div>
      <div class="mp-columns">
        <div>
          <label>Photo du dossier<select name="photo"></select></label>
          <div class="mp-preview"><img class="mp-before" alt="Photo actuelle">
            <img class="mp-after" alt="Simulation après rénovation" hidden></div>
          <label class="mp-slider" hidden>Comparer Maintenant / Après
            <input name="compare" type="range" min="0" max="100" value="50">
          </label>
          <label class="mp-variants" hidden>Variante affichée<select name="variant"></select></label>
        </div>
        <form>
          <label>Nom de la pièce<input name="room" value="" maxlength="80" required></label>
          ${fields.map(([name, label]) => `<label>${label}<textarea name="${name}" rows="1" maxlength="${name === 'notes' ? 1000 : 240}"></textarea></label>`).join('')}
          <p class="mp-hint">Indiquez les changements souhaités et ce que vous voulez conserver. Pour un produit précis, ajoutez sa référence et décrivez sa teinte ou son motif.</p>
          <button type="submit" class="mp-primary">Générer le visuel</button>
          <button type="button" data-action="keep" disabled>Retenir cette version</button>
        </form>
      </div>
      <p class="mp-status" role="status" aria-live="polite"></p>
      <div class="mp-footer">
        <button type="button" data-action="pdf" disabled>Imprimer / Enregistrer en PDF</button>
        <a data-mission="Conception" hidden>Demander une mission de conception</a>
        <a data-mission="Conception et suivi de chantier jusqu’à la réception" hidden>Étudier mon accompagnement complet</a>
      </div>`;
    document.body.append(modal);
    modal.querySelector('[data-action="close"]').onclick = () => modal.close();
    modal.querySelector('[name="photo"]').onchange = selectPhoto;
    modal.querySelector('[name="compare"]').oninput = compare;
    modal.querySelector('[name="variant"]').onchange = () => {
      activeView().visible = Number(field('variant').value);
      showVariant();
    };
    modal.querySelector('form').oninput = () => captureDraft();
    modal.querySelector('form').onsubmit = generate;
    modal.querySelector('[data-action="keep"]').onclick = retain;
    modal.querySelector('[data-action="pdf"]').onclick = printDossier;
    return modal;
  }

  function field(name) {
    return dialog.querySelector('[name="' + name + '"]');
  }

  function activeView() {
    const url = field('photo').value;
    if (!dossier.views.has(url)) {
      dossier.views.set(url, { room: field('photo').selectedOptions[0].text, changes: {}, variants: [], visible: -1 });
    }
    return dossier.views.get(url);
  }

  function captureDraft() {
    const view = activeView();
    view.room = field('room').value.trim();
    view.changes = Object.fromEntries(fields.map(([key]) => [key, field(key).value.trim()]));
  }

  function selectPhoto() {
    const view = activeView();
    dialog.querySelector('.mp-before').src = field('photo').value;
    field('room').value = view.room;
    fields.forEach(([key]) => { field(key).value = view.changes[key] || ''; });
    updateVariants();
    updateActions();
    status('');
  }

  function compare() {
    dialog.querySelector('.mp-after').style.clipPath = 'inset(0 0 0 ' + field('compare').value + '%)';
  }

  function showVariant() {
    const view = activeView();
    const variant = view.variants[view.visible];
    const after = dialog.querySelector('.mp-after');
    if (variant) after.src = variant.url;
    else after.removeAttribute('src');
    after.hidden = !variant;
    dialog.querySelector('.mp-slider').hidden = !variant;
    const keep = dialog.querySelector('[data-action="keep"]');
    const retained = dossier.retained.get(field('photo').value) === variant;
    keep.disabled = !variant || retained;
    keep.textContent = variant && retained ? 'Version retenue' : 'Retenir cette version';
    compare();
  }

  function updateVariants() {
    const view = activeView();
    field('variant').replaceChildren(...view.variants.map((_, index) =>
      new Option('Variante ' + (index + 1), index)));
    field('variant').value = String(view.visible);
    dialog.querySelector('.mp-variants').hidden = view.variants.length < 2;
    showVariant();
  }

  function status(message) {
    dialog.querySelector('.mp-status').textContent = message;
  }

  async function generate(event) {
    event.preventDefault();
    if (dossier.pending) return;
    captureDraft();
    const current = dossier;
    const view = activeView();
    const { room, changes } = view;
    if (!room || !Object.values(changes).some(Boolean)) {
      status('Nommez la pièce et décrivez au moins un changement.');
      return;
    }
    const button = dialog.querySelector('[type="submit"]');
    current.pending = true;
    button.disabled = true;
    status('Marcel prépare votre visuel…');
    try {
      const url = await renderVariant(room, changes, dialog.querySelector('.mp-before'), current.id);
      view.variants.push({ url, room, changes });
      view.visible = view.variants.length - 1;
      if (current === dossier && view === activeView()) {
        field('compare').value = '0';
        updateVariants();
        status('Comparez la simulation à votre photo. Vérifiez le cadrage et les éléments à conserver.');
      }
    } catch (error) {
      if (current === dossier && view === activeView()) status(error.message);
    } finally {
      current.pending = false;
      button.disabled = dossier.pending;
    }
  }

  function retain() {
    const view = activeView();
    const variant = view.variants[view.visible];
    if (!variant) return;
    dossier.retained.set(field('photo').value, variant);
    updateActions();
    showVariant();
    status('Version retenue. Vous pouvez ajouter une autre pièce ou exporter le dossier.');
  }

  function updateActions() {
    const retained = [...dossier.retained.values()];
    dialog.querySelector('[data-action="pdf"]').disabled = !retained.length;
    dialog.querySelectorAll('[data-mission]').forEach(link => {
      link.hidden = !retained.length;
      const mission = link.dataset.mission;
      const subject = 'Scantorenov — demande de ' + mission.toLowerCase();
      const body = 'Bonjour,\n\nJe souhaite échanger au sujet d’une mission de ' + mission.toLowerCase()
        + '.\nPièces retenues dans mon avant-projet — ' + retained.map(item => item.room).join(', ')
        + '\n\nJe peux joindre mon dossier PDF.\n\nMerci.';
      link.href = 'mailto:' + receiver + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
    });
  }

  function printDossier() {
    const preview = window.open('', '_blank');
    if (!preview) {
      status('Autorisez l’ouverture d’une nouvelle fenêtre pour afficher le dossier.');
      return;
    }
    preview.opener = null;
    const doc = preview.document;
    doc.documentElement.lang = 'fr';
    doc.title = 'Scantorenov — Fiche de consultation';
    const style = doc.createElement('style');
    style.textContent = `
      @page { margin: 15mm; }
      body { font: 15px/1.5 system-ui, sans-serif; color: #233d31; max-width: 860px; margin: 30px auto; padding: 0 16px; }
      h1,h2 { font-family: Georgia, serif; } section { break-inside: avoid; border-top: 1px solid #aeb8af; }
      .views { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; }
      figure { margin: 0; } img { width: 100%; max-height: 62mm; object-fit: contain; }
      dt { font-weight: bold; } dd { margin: 0 0 8px; white-space: pre-wrap; overflow-wrap: anywhere; }
      @media print { button { display: none; } body { margin: 0; padding: 0; } }`;
    doc.head.append(style);
    function add(parent, tag, content) {
      const element = doc.createElement(tag);
      if (content) element.textContent = content;
      parent.append(element);
      return element;
    }
    const button = add(doc.body, 'button', 'Imprimer / Enregistrer en PDF');
    button.onclick = () => preview.print();
    add(doc.body, 'p', 'Scantorenov · Avant-projet');
    add(doc.body, 'h1', 'Fiche de consultation des artisans');
    if (dossier.address) add(doc.body, 'p', dossier.address);
    add(doc.body, 'p', 'Les visuels représentent des intentions. Vérifier les supports, les dimensions et les matériaux sur place. Joindre le relevé de surfaces disponible dans le rapport de propriété.');
    for (const [source, variant] of dossier.retained) {
      const section = add(doc.body, 'section');
      add(section, 'h2', variant.room);
      const views = add(section, 'div');
      views.className = 'views';
      for (const [caption, url] of [['Maintenant', source], ['Après · Simulation', variant.url]]) {
        const figure = add(views, 'figure');
        const image = add(figure, 'img');
        image.src = url;
        image.alt = caption;
        add(figure, 'figcaption', caption);
      }
      const list = add(section, 'dl');
      for (const [key, label] of fields) {
        if (!variant.changes[key]) continue;
        add(list, 'dt', label);
        add(list, 'dd', variant.changes[key]);
      }
    }
    add(doc.body, 'h2', 'Chiffrage demandé');
    add(doc.body, 'p', 'Préciser par poste les quantités, la préparation, les fournitures et la pose, le total TTC, les délais et les exclusions. Valider les références sur échantillon avant commande.');
  }

  window.openMarcelAvantProjet = ({ id, address, photos, preferredUrl, instructions }) => {
    if (!id) return;
    const available = new Map();
    for (const photo of photos) {
      const url = imageUrl(photo.url);
      if (url && !available.has(url)) available.set(url, photo.name);
    }
    if (!available.size) {
      window.showMarcelToast('Ajoutez d’abord une photo du dossier dans votre échange avec Marcel.');
      return;
    }
    if (!dialog) dialog = buildDialog();
    if (!dossiers.has(id)) dossiers.set(id, { id, views: new Map(), retained: new Map(), pending: false });
    dossier = dossiers.get(id);
    dossier.address = address;
    field('photo').replaceChildren(...[...available].map(([url, name]) => new Option(name, url)));
    const preferred = imageUrl(preferredUrl);
    if (available.has(preferred)) field('photo').value = preferred;
    selectPhoto();
    if (instructions && !field('notes').value) {
      field('notes').value = instructions.slice(0, 1000);
      captureDraft();
    }
    dialog.querySelector('[type="submit"]').disabled = dossier.pending;
    if (!dialog.open) dialog.showModal();
  };
})();
