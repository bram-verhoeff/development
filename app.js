/* SharePoint Oefentool
 * Een nagebootste SharePoint-omgeving met begeleide lessen voor beginners.
 * Alles draait in de browser; er wordt niets echt opgeslagen of verstuurd.
 */
(() => {
  'use strict';

  /* ---------- Hulpjes ---------- */
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const strip = h => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const pickOne = arr => arr[Math.floor(Math.random() * arr.length)];

  const KEY_PROGRESS = 'spOefentool.voortgang';
  const KEY_SIZE = 'spOefentool.tekstgrootte';
  const KEY_SPEAK = 'spOefentool.voorlezen';
  const load = (k, f) => { try { const v = localStorage.getItem(k); return v == null ? f : JSON.parse(v); } catch { return f; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* niet erg */ } };

  const speechOK = 'speechSynthesis' in window;
  const PRAISE = ['Goed zo! ✓', 'Prima! ✓', 'Heel goed! ✓', 'Netjes gedaan! ✓', 'Top! ✓'];

  /* ---------- Nepgegevens ---------- */
  const PEOPLE = [
    { name: 'Petra de Vries', email: 'petra@teamkantoor.example' },
    { name: 'Jan Jansen', email: 'jan@teamkantoor.example' },
    { name: 'Fatima El Amrani', email: 'fatima@teamkantoor.example' },
    { name: 'Kees Bakker', email: 'kees@teamkantoor.example' },
    { name: 'Priya Ramdin', email: 'priya@teamkantoor.example' },
  ];

  const PICKER_FILES = [
    { name: 'Boodschappenlijst.docx', date: '2 december' },
    { name: 'Verjaardagsfoto.jpg', date: '28 november' },
    { name: 'Recept appeltaart.pdf', date: '15 oktober' },
  ];

  function kindFromName(n) {
    const ext = n.split('.').pop().toLowerCase();
    return { docx: 'word', xlsx: 'excel', pptx: 'ppt', pdf: 'pdf', jpg: 'image', jpeg: 'image', png: 'image' }[ext] || 'file';
  }

  let uid = 100;
  function freshState() {
    const items = [
      { id: 1, name: 'Archief', kind: 'folder', parent: null, modified: '3 november', by: 'Petra de Vries' },
      { id: 2, name: 'Vergaderverslag maart.docx', parent: null, modified: 'Gisteren', by: 'Jan Jansen' },
      { id: 3, name: 'Begroting 2027.xlsx', parent: null, modified: '28 november', by: 'Fatima El Amrani' },
      { id: 4, name: 'Presentatie nieuwe klanten.pptx', parent: null, modified: '25 november', by: 'Kees Bakker' },
      { id: 5, name: 'Oude offerte.xlsx', parent: null, modified: '14 maart', by: 'Jan Jansen' },
      { id: 6, name: 'Teamuitje foto.jpg', parent: null, modified: '2 oktober', by: 'Petra de Vries' },
      { id: 7, name: 'Vakantierooster.docx', parent: null, modified: '1 december', by: 'Kees Bakker' },
      { id: 8, name: 'Contract schoonmaak.pdf', parent: 1, modified: '10 januari', by: 'Fatima El Amrani' },
      { id: 9, name: 'Begroting 2026.xlsx', parent: 1, modified: '30 november 2025', by: 'Fatima El Amrani' },
    ];
    items.forEach(i => { i.kind = i.kind || kindFromName(i.name); });
    return {
      page: 'docs', folder: null, items, recycle: [], selected: new Set(),
      query: '', queryDraft: '', openDoc: null, menu: null, dialog: null,
      toast: null, focus: null, lastCreated: null,
    };
  }

  /* ---------- Lessen ---------- */
  // Geeft een CSS-selector terug voor een onderdeel van de rij met deze bestandsnaam.
  const T = (name, part) => S => {
    const it = S.items.find(i => i.name === name) || S.recycle.find(i => i.name === name);
    return it ? `[data-id="${it.id}"] ${part}` : null;
  };

  const LESSONS = [
    {
      id: 'rondleiding', icon: '🧭', title: 'Rondleiding', minutes: 3,
      short: 'Bekijk wat je allemaal op het scherm ziet.',
      done: 'Je weet nu waar alles zit op een SharePoint-site.',
      real: 'Je opent SharePoint meestal via een link die je van je werk krijgt. Of je gaat naar <b>office.com</b>, klikt linksboven op de 9 puntjes en kiest <b>SharePoint</b>.',
      steps: [
        { next: true, text: 'In het oefenscherm zie je een <b>SharePoint-site</b>. Zie het als een gedeelde kast op internet, waarin je hele team bestanden bewaart.<br><br>Klik op de blauwe knop <b>Volgende</b>.' },
        { next: true, target: '.sp-header', text: 'Bovenaan staat de <b>naam van de site</b>: "Team Kantoor". Zo weet je altijd in welke kast je zit.' },
        { next: true, target: '.sp-nav', text: 'Dit is het <b>menu</b>. Hiermee ga je naar de verschillende onderdelen, zoals <b>Documenten</b> en de <b>Prullenbak</b>.' },
        { next: true, target: '.sp-commandbar', text: 'Dit is de <b>knoppenbalk</b>. Hiermee maak je iets nieuws, zet je bestanden erop of deel je ze met anderen.' },
        { next: true, target: '.sp-list', text: 'Hier staan alle <b>bestanden en mappen</b>.<br><br>Het gele icoon is een <b>map</b>: een soort lade met meer bestanden erin. Het blauwe <b>W</b> is een Word-bestand, het groene <b>X</b> een Excel-bestand.' },
        { next: true, target: '.sp-search', text: 'Bovenaan zit het <b>zoekvak</b>. Hiermee vind je snel een bestand als je (een deel van) de naam weet.' },
      ],
    },
    {
      id: 'openen', icon: '📂', title: 'Bestanden en mappen openen', minutes: 3,
      short: 'Een bestand bekijken en in een map kijken.',
      done: 'Je kunt nu bestanden openen en weer sluiten, en in mappen kijken.',
      real: 'Een Word- of Excel-bestand opent in je internetbrowser. Wil je het liever in het programma op je computer? Klik dan in het bestand op <b>Bewerken</b> en kies <b>Openen in bureaublad-app</b>.',
      steps: [
        { target: T('Vergaderverslag maart.docx', '.sp-name'), text: 'Je wilt een bestand lezen. Klik <b>één keer</b> op de naam <b>Vergaderverslag maart</b>.', until: (e, d) => e === 'open' && d.name.startsWith('Vergaderverslag') },
        { target: '[data-action="close-doc"]', text: 'Het document is open. Je kunt het rustig lezen.<br><br>Klaar? Klik bovenaan op <b>✕ Sluiten</b>.', until: e => e === 'close-doc' },
        { target: T('Archief', '.sp-name'), text: 'Nu een map. Een map is als een lade: er zitten bestanden in.<br><br>Klik op de map <b>Archief</b>.', until: (e, d) => e === 'open-folder' && d.name === 'Archief' },
        { target: '[data-action="crumb-root"]', text: 'Je bent nu in de map Archief. Bovenaan zie je waar je bent: <b>Documenten › Archief</b>.<br><br>Klik op het woord <b>Documenten</b> om terug te gaan.', until: e => e === 'nav-root' || e === 'nav-docs' },
      ],
    },
    {
      id: 'map', icon: '🗂️', title: 'Een nieuwe map maken', minutes: 3,
      short: 'Maak een map om je bestanden netjes op te bergen.',
      done: 'Je kunt nu zelf mappen maken om alles overzichtelijk te houden.',
      real: 'Wil je de naam van een map later veranderen? Selecteer de map (klik op het rondje) en kies <b>Naam wijzigen</b>.',
      steps: [
        { target: '[data-action="new"]', text: 'Klik in de knoppenbalk op <b>+ Nieuw</b>.', until: e => e === 'menu-new' },
        { target: '[data-action="new-folder"]', rewind: 0, text: 'Er klapt een lijstje open. Klik op <b>Map</b>.', until: e => e === 'dialog-folder' },
        { target: '.sp-folder-input', rewind: 0, text: 'Typ een naam voor de map, bijvoorbeeld <b>Vakantie</b>.<br><br>Klik daarna op de blauwe knop <b>Maken</b>.', until: e => e === 'folder-created' },
        { target: S => S.lastCreated ? `[data-id="${S.lastCreated}"] .sp-name` : null, text: 'Je nieuwe map staat in de lijst! Klik op de naam van je map om hem te openen.', until: (e, d, S) => e === 'open-folder' && d.id === S.lastCreated },
        { target: '[data-action="crumb-root"]', text: 'De map is nog leeg. Dat klopt, je hebt hem net gemaakt.<br><br>Klik bovenaan op <b>Documenten</b> om terug te gaan.', until: e => e === 'nav-root' || e === 'nav-docs' },
      ],
    },
    {
      id: 'uploaden', icon: '⬆️', title: 'Een bestand uploaden', minutes: 3,
      short: 'Zet een bestand van je eigen computer op SharePoint.',
      done: 'Je kunt nu bestanden van je computer op SharePoint zetten.',
      real: 'Het kan ook makkelijker: <b>sleep</b> een bestand met de muis vanaf je computer naar de lijst in SharePoint. Laat de muisknop los en het bestand wordt geüpload.',
      steps: [
        { next: true, text: '<b>Uploaden</b> betekent: een bestand van je eigen computer op SharePoint zetten. Dan kan je team er ook bij.<br><br>Klik op de blauwe knop <b>Volgende</b>.' },
        { target: '[data-action="upload"]', text: 'Klik in de knoppenbalk op <b>Uploaden</b> (met het pijltje omhoog).', until: e => e === 'menu-upload' },
        { target: '[data-action="upload-files"]', rewind: 1, text: 'Kies <b>Bestanden</b>.', until: e => e === 'dialog-upload' },
        { target: '[data-pick="Boodschappenlijst.docx"]', rewind: 1, text: 'Er gaat een venster open met de bestanden op <b>jouw eigen computer</b>.<br><br>Klik op <b>Boodschappenlijst.docx</b>.', until: e => e === 'pick' },
        { target: '[data-action="upload-confirm"]', rewind: 1, text: 'Het bestand is nu blauw gemaakt (gekozen). Klik op de blauwe knop <b>Openen</b>.', until: e => e === 'uploaded' },
        { next: true, target: S => S.lastCreated ? `[data-id="${S.lastCreated}"] .sp-name` : null, text: 'Klaar! Het bestand staat nu in de lijst, met de tekst <b>Zojuist</b> erachter.<br><br>Iedereen in je team kan het nu zien.' },
      ],
    },
    {
      id: 'zoeken', icon: '🔍', title: 'Een bestand zoeken', minutes: 3,
      short: 'Snel een bestand vinden met het zoekvak.',
      done: 'Je kunt nu snel bestanden vinden, ook als ze diep in een map zitten.',
      real: 'Weet je de naam niet precies? Typ dan een deel van de naam, of een woord dat in het bestand staat. SharePoint zoekt ook <i>in</i> de bestanden.',
      steps: [
        { target: '.sp-search-input', text: 'Klik in het <b>zoekvak</b> bovenaan (waar "Zoeken in deze site" staat).<br><br>Typ het woord <b>begroting</b> en druk op de <b>Enter</b>-toets van je toetsenbord.', until: (e, d) => e === 'search' && d.q.toLowerCase().includes('begr') },
        { target: T('Begroting 2027.xlsx', '.sp-name'), text: 'Nu zie je alleen de bestanden met "begroting" in de naam. Er staat er zelfs één uit de map Archief bij!<br><br>Klik op <b>Begroting 2027</b> om het te openen.', until: (e, d) => e === 'open' && d.name.startsWith('Begroting') },
        { target: '[data-action="close-doc"]', text: 'Dit is een Excel-bestand: een tabel met cijfers.<br><br>Klik op <b>✕ Sluiten</b>.', until: e => e === 'close-doc' },
        { target: '[data-action="clear-search"]', skip: S => !S.query, text: 'Wil je weer alle bestanden zien? Klik op het <b>kruisje ✕</b> in het zoekvak.', until: e => e === 'clear-search' },
      ],
    },
    {
      id: 'delen', icon: '🤝', title: 'Een bestand delen', minutes: 4,
      short: 'Stuur een collega een bestand via een link.',
      done: 'Je kunt nu een bestand delen met een collega.',
      real: 'Delen met mensen <b>buiten</b> je organisatie mag soms niet. Twijfel je? Vraag het aan je leidinggevende of de ICT-afdeling.',
      steps: [
        { target: T('Presentatie nieuwe klanten.pptx', '.sp-check'), text: 'Eerst kies je welk bestand je wilt delen. Dat heet <b>selecteren</b>.<br><br>Klik op het <b>rondje</b> vóór <b>Presentatie nieuwe klanten</b>.', until: (e, d) => e === 'select' && d.name.startsWith('Presentatie') },
        { target: '[data-action="share"]', rewind: 0, ok: S => S.selected.size > 0, text: 'Er staat nu een vinkje. Het bestand is geselecteerd.<br><br>Klik in de knoppenbalk op <b>Delen</b>.', until: e => e === 'dialog-share' },
        { target: '.sp-people-input', rewind: 0, text: 'Typ <b>Petra</b> in het vak.<br><br>Er verschijnt een naam onder het vak. Klik op <b>Petra de Vries</b>.', until: e => e === 'person-added' },
        { target: '[data-action="share-send"]', rewind: 0, text: 'Petra staat erbij. Je mag een berichtje typen, maar dat hoeft niet.<br><br>Klik op <b>Verzenden</b>.', until: e => e === 'shared' },
        { next: true, text: 'Gelukt! Petra krijgt nu een <b>e-mail met een link</b>. Als ze daarop klikt, opent de presentatie.' },
      ],
    },
    {
      id: 'verplaatsen', icon: '📦', title: 'Een bestand verplaatsen', minutes: 4,
      short: 'Stop een bestand in een andere map.',
      done: 'Je kunt nu bestanden opruimen door ze in een map te zetten.',
      real: 'Er is ook <b>Kopiëren naar</b>. Dan blijft het origineel staan en komt er een kopie in de andere map.',
      steps: [
        { target: T('Oude offerte.xlsx', '.sp-check'), text: 'De oude offerte is niet meer nodig, maar je wilt hem wel bewaren. We stoppen hem in de map Archief.<br><br>Klik op het <b>rondje</b> vóór <b>Oude offerte</b>.', until: (e, d) => e === 'select' && d.name.startsWith('Oude offerte') },
        { target: '[data-action="move"]', rewind: 0, ok: S => S.selected.size > 0, text: 'Klik in de knoppenbalk op <b>Verplaatsen naar</b>.', until: e => e === 'dialog-move' },
        { target: '[data-dest="1"]', rewind: 0, text: 'Kies waar het bestand heen moet. Klik op de map <b>Archief</b>.', until: (e, d) => e === 'move-dest' && d.name === 'Archief' },
        { target: '[data-action="move-confirm"]', rewind: 0, text: 'Klik op de blauwe knop <b>Hierheen verplaatsen</b>.', until: e => e === 'moved' },
        { target: T('Archief', '.sp-name'), text: 'De offerte is weg uit de lijst. Hij zit nu in de map Archief.<br><br>Klik op <b>Archief</b> om te kijken.', until: (e, d) => e === 'open-folder' && d.name === 'Archief' },
        { next: true, target: T('Oude offerte.xlsx', '.sp-name'), text: 'Daar is hij! Netjes opgeruimd.' },
      ],
    },
    {
      id: 'prullenbak', icon: '🗑️', title: 'Verwijderen en terughalen', minutes: 4,
      short: 'Iets weggooien, en het daarna weer terugzetten.',
      done: 'Je weet nu dat je een verwijderd bestand altijd nog uit de prullenbak kunt halen.',
      real: 'Verwijderde bestanden blijven <b>93 dagen</b> in de prullenbak. Daarna zijn ze echt weg.',
      steps: [
        { target: T('Teamuitje foto.jpg', '.sp-check'), text: 'Klik op het <b>rondje</b> vóór <b>Teamuitje foto</b>.', until: (e, d) => e === 'select' && d.name.startsWith('Teamuitje') },
        { target: '[data-action="delete"]', rewind: 0, ok: S => S.selected.size > 0, text: 'Klik in de knoppenbalk op <b>Verwijderen</b>.', until: e => e === 'dialog-delete' },
        { target: '[data-action="delete-confirm"]', rewind: 0, text: 'SharePoint vraagt of je het zeker weet. Klik op <b>Verwijderen</b>.', until: e => e === 'deleted' },
        { target: '[data-nav="recycle"]', text: 'Oeps, je had die foto toch nog nodig! Geen paniek.<br><br>Klik in het menu op <b>Prullenbak</b>.', until: e => e === 'nav-recycle' },
        { target: T('Teamuitje foto.jpg', '.sp-check'), rewind: 3, text: 'Hier staat de foto nog. Klik op het <b>rondje</b> ervoor.', until: (e, d) => e === 'select' && d.name.startsWith('Teamuitje') },
        { target: '[data-action="restore"]', rewind: 3, ok: S => S.page === 'recycle' && S.selected.size > 0, text: 'Klik bovenaan op <b>Terugzetten</b>.', until: e => e === 'restored' },
        { target: '[data-nav="docs"]', text: 'Ga nu terug: klik in het menu op <b>Documenten</b>.', until: e => e === 'nav-docs' },
        { next: true, target: T('Teamuitje foto.jpg', '.sp-name'), text: 'Kijk, de foto staat er weer! Precies op dezelfde plek.' },
      ],
    },
  ];

  const FREE = { id: 'vrij', icon: '🎨', title: 'Vrij oefenen', free: true };

  /* ---------- Toestand ---------- */
  let S = freshState();
  let L = null;          // huidige les
  let queue = [];        // gebeurtenissen uit het oefenscherm
  const emit = (n, d = {}) => queue.push([n, d]);

  const sim = $('#sim');
  const coach = $('#coach');
  const modal = $('#modal');

  /* ---------- Oefenscherm: berekeningen ---------- */
  const findItem = id => S.items.find(i => i.id === id);
  function visible(it) {
    let p = it.parent;
    while (p != null) { const f = findItem(p); if (!f) return false; p = f.parent; }
    return true;
  }
  function pathOf(it) {
    const parts = [];
    let p = it.parent;
    while (p != null) { const f = findItem(p); if (!f) break; parts.unshift(f.name); p = f.parent; }
    return ['Documenten', ...parts].join(' › ');
  }
  const sortItems = arr => arr.slice().sort((a, b) =>
    (a.kind === 'folder' ? 0 : 1) - (b.kind === 'folder' ? 0 : 1) || a.name.localeCompare(b.name, 'nl'));
  function listItems() {
    if (S.query) {
      const q = S.query.toLowerCase();
      return sortItems(S.items.filter(i => visible(i) && i.name.toLowerCase().includes(q)));
    }
    return sortItems(S.items.filter(i => i.parent === S.folder));
  }
  function uniqueName(name, parent) {
    const taken = n => S.items.some(i => i.parent === parent && i.name.toLowerCase() === n.toLowerCase());
    if (!taken(name)) return name;
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
    for (let n = 2; ; n++) { const c = `${base} (${n})${ext}`; if (!taken(c)) return c; }
  }
  const displayName = n => n.replace(/\.(docx|xlsx|pptx|pdf|jpg|jpeg|png)$/i, '');
  const selectedItems = () => (S.page === 'recycle' ? S.recycle : S.items).filter(i => S.selected.has(i.id));

  /* ---------- Oefenscherm: tekenen ---------- */
  function icon(kind) {
    const letter = { word: 'W', excel: 'X', ppt: 'P', pdf: 'PDF', image: '', file: '' }[kind] || '';
    return `<span class="ic ic-${kind}" aria-hidden="true">${letter}</span>`;
  }

  function renderSim() {
    sim.innerHTML = `
      <div class="sp-top">
        <span class="sp-waffle" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>
        <span class="sp-brand">SharePoint <small>oefenversie</small></span>
        <form class="sp-search" data-form="search" role="search">
          <input class="sp-search-input" type="text" autocomplete="off" placeholder="Zoeken in deze site" aria-label="Zoeken in deze site" value="${esc(S.queryDraft)}">
          ${S.query ? '<button type="button" class="sp-search-clear" data-action="clear-search" aria-label="Zoekopdracht wissen">✕</button>' : ''}
          <button type="submit" class="sp-search-go" aria-label="Zoeken">🔍</button>
        </form>
        <span class="sp-avatar" title="Dit ben jij">JIJ</span>
      </div>
      <div class="sp-header">
        <span class="sp-sitelogo" aria-hidden="true">TK</span>
        <div><div class="sp-sitename">Team Kantoor</div><div class="sp-sitesub">Teamsite</div></div>
      </div>
      <div class="sp-body">
        <nav class="sp-nav" aria-label="Menu van de site">
          ${navLink('home', '🏠', 'Startpagina')}
          ${navLink('docs', '📄', 'Documenten')}
          ${navLink('recycle', '🗑️', 'Prullenbak')}
        </nav>
        <div class="sp-main">${S.page === 'home' ? renderHomePage() : S.page === 'recycle' ? renderRecycle() : renderDocs()}</div>
      </div>
      ${S.openDoc != null ? renderViewer() : ''}
      ${S.dialog ? renderDialog() : ''}
      ${S.toast ? `<div class="sp-toast" role="status">${S.toast}</div>` : ''}
    `;
    if (S.focus) {
      const f = $(S.focus, sim);
      if (f) { f.focus(); if (f.setSelectionRange && f.value != null) f.setSelectionRange(f.value.length, f.value.length); }
      S.focus = null;
    }
  }

  function navLink(page, ico, label) {
    const cur = S.page === page && !(page === 'docs' && S.query);
    return `<button type="button" class="sp-navlink${cur ? ' is-current' : ''}" data-action="nav" data-nav="${page}" ${cur ? 'aria-current="page"' : ''}><span aria-hidden="true">${ico}</span> ${label}</button>`;
  }

  function renderHomePage() {
    return `
      <div class="sp-home">
        <h2>Welkom bij Team Kantoor 👋</h2>
        <p>Dit is de startpagina van onze teamsite. Hier staat nieuws en vind je snel de belangrijkste dingen.</p>
        <div class="sp-news">
          <div class="sp-newscard"><div class="sp-newsimg n1">☕</div><h3>Nieuwe koffieautomaat</h3><p>Vanaf maandag staat er een nieuwe automaat in de kantine.</p></div>
          <div class="sp-newscard"><div class="sp-newsimg n2">🎉</div><h3>Teamuitje 14 juni</h3><p>Zet de datum alvast in je agenda!</p></div>
        </div>
        <button type="button" class="sp-btn sp-btn-primary" data-action="nav" data-nav="docs">📄 Naar Documenten</button>
      </div>`;
  }

  function cmd(action, label, ico, needsSel) {
    const off = needsSel && !S.selected.size;
    return `<button type="button" class="sp-cmd${off ? ' is-off' : ''}" data-action="${action}" ${off ? 'aria-disabled="true"' : ''}><span class="sp-cmd-ico" aria-hidden="true">${ico}</span>${label}</button>`;
  }

  function renderDocs() {
    const rows = listItems();
    let heading;
    if (S.query) {
      heading = `<h2 class="sp-h2">Zoekresultaten voor “${esc(S.query)}”</h2>`;
    } else {
      const chain = [];
      let p = S.folder;
      while (p != null) { const f = findItem(p); if (!f) break; chain.unshift(f); p = f.parent; }
      heading = `<nav class="sp-crumbs" aria-label="Je bent hier">${
        chain.length ? `<button type="button" class="sp-crumb" data-action="crumb-root">Documenten</button>` : '<span class="sp-crumb-cur">Documenten</span>'
      }${chain.map((f, idx) => ` <span class="sp-crumb-sep" aria-hidden="true">›</span> ${
        idx === chain.length - 1 ? `<span class="sp-crumb-cur">${esc(f.name)}</span>` : `<button type="button" class="sp-crumb" data-action="crumb" data-folder="${f.id}">${esc(f.name)}</button>`
      }`).join('')}</nav>`;
    }

    return `
      <div class="sp-commandbar" role="toolbar" aria-label="Knoppenbalk">
        <span class="sp-menuwrap">
          <button type="button" class="sp-cmd sp-cmd-new" data-action="new" aria-expanded="${S.menu === 'new'}"><span class="sp-cmd-ico" aria-hidden="true">＋</span>Nieuw</button>
          ${S.menu === 'new' ? `<div class="sp-menu" role="menu">
            <button type="button" role="menuitem" data-action="new-folder">${icon('folder')} Map</button>
            <button type="button" role="menuitem" data-action="new-word">${icon('word')} Word-document</button>
            <button type="button" role="menuitem" data-action="new-excel">${icon('excel')} Excel-werkmap</button>
          </div>` : ''}
        </span>
        <span class="sp-menuwrap">
          ${cmd('upload', 'Uploaden', '⭱', false)}
          ${S.menu === 'upload' ? `<div class="sp-menu" role="menu">
            <button type="button" role="menuitem" data-action="upload-files">📄 Bestanden</button>
            <button type="button" role="menuitem" data-action="upload-folder">${icon('folder')} Map</button>
          </div>` : ''}
        </span>
        <span class="sp-cmd-sep" aria-hidden="true"></span>
        ${cmd('share', 'Delen', '↗', true)}
        ${cmd('move', 'Verplaatsen naar', '➜', true)}
        ${cmd('delete', 'Verwijderen', '🗑', true)}
      </div>
      ${heading}
      ${rows.length ? `
      <table class="sp-list">
        <thead><tr><th class="c-check"><span class="sr">Selecteren</span></th><th class="c-icon"><span class="sr">Soort</span></th><th>Naam</th><th class="c-hide">Gewijzigd</th><th class="c-hide">Gewijzigd door</th>${S.query ? '<th class="c-hide">Locatie</th>' : ''}</tr></thead>
        <tbody>${rows.map(it => {
          const sel = S.selected.has(it.id);
          return `<tr data-id="${it.id}" data-action="row" class="${sel ? 'is-selected' : ''}">
            <td class="c-check"><button type="button" class="sp-check" data-action="toggle" aria-pressed="${sel}" aria-label="Selecteer ${esc(it.name)}">${sel ? '✓' : ''}</button></td>
            <td class="c-icon">${icon(it.kind)}</td>
            <td><button type="button" class="sp-name" data-action="open">${esc(it.name)}</button></td>
            <td class="c-hide">${esc(it.modified)}</td>
            <td class="c-hide">${esc(it.by)}</td>
            ${S.query ? `<td class="c-hide">${esc(pathOf(it))}</td>` : ''}
          </tr>`;
        }).join('')}</tbody>
      </table>` : `<div class="sp-empty">${S.query
        ? `<p>Niets gevonden voor “${esc(S.query)}”.</p><p>Controleer of het goed gespeld is, of klik op ✕ in het zoekvak.</p>`
        : '<div class="sp-empty-ico" aria-hidden="true">📭</div><p><b>Deze map is leeg.</b></p><p>Gebruik <b>Uploaden</b> om er een bestand in te zetten.</p>'}</div>`}
    `;
  }

  function renderRecycle() {
    const rows = S.recycle;
    return `
      <div class="sp-commandbar" role="toolbar" aria-label="Knoppenbalk">
        ${cmd('restore', 'Terugzetten', '↶', true)}
        ${cmd('purge', 'Verwijderen', '🗑', true)}
      </div>
      <h2 class="sp-h2">Prullenbak</h2>
      <p class="sp-note">Verwijderde bestanden blijven hier 93 dagen staan. Daarna worden ze echt verwijderd.</p>
      ${rows.length ? `
      <table class="sp-list">
        <thead><tr><th class="c-check"><span class="sr">Selecteren</span></th><th class="c-icon"><span class="sr">Soort</span></th><th>Naam</th><th class="c-hide">Verwijderd op</th><th class="c-hide">Oorspronkelijke locatie</th></tr></thead>
        <tbody>${rows.map(it => {
          const sel = S.selected.has(it.id);
          return `<tr data-id="${it.id}" data-action="row" class="${sel ? 'is-selected' : ''}">
            <td class="c-check"><button type="button" class="sp-check" data-action="toggle" aria-pressed="${sel}" aria-label="Selecteer ${esc(it.name)}">${sel ? '✓' : ''}</button></td>
            <td class="c-icon">${icon(it.kind)}</td>
            <td><span class="sp-name is-plain">${esc(it.name)}</span></td>
            <td class="c-hide">Vandaag</td>
            <td class="c-hide">${esc(it.from)}</td>
          </tr>`;
        }).join('')}</tbody>
      </table>` : '<div class="sp-empty"><div class="sp-empty-ico" aria-hidden="true">✨</div><p><b>De prullenbak is leeg.</b></p></div>'}
    `;
  }

  function renderViewer() {
    const it = findItem(S.openDoc);
    if (!it) return '';
    return `
      <div class="sp-viewer" role="dialog" aria-label="${esc(it.name)}">
        <div class="sp-viewer-bar">
          <span class="sp-viewer-title">${icon(it.kind)} ${esc(it.name)}</span>
          <button type="button" class="sp-btn sp-btn-close" data-action="close-doc">✕ Sluiten</button>
        </div>
        <div class="sp-viewer-body">${docContent(it)}</div>
      </div>`;
  }

  function docContent(it) {
    const title = esc(displayName(it.name));
    switch (it.kind) {
      case 'excel': {
        const rows = it.name.startsWith('Begroting')
          ? [['Onderdeel', 'Bedrag'], ['Huur kantoor', '€ 24.000'], ['Koffie en thee', '€ 1.200'], ['Teamuitje', '€ 2.500'], ['Printerpapier', '€ 300'], ['Totaal', '€ 28.000']]
          : it.name.startsWith('Oude offerte')
            ? [['Product', 'Prijs'], ['Bureaustoel (4x)', '€ 796'], ['Bureaulamp (4x)', '€ 156'], ['Totaal', '€ 952']]
            : [['', ''], ['', ''], ['', '']];
        return `<table class="xl"><thead><tr><th></th><th>A</th><th>B</th></tr></thead><tbody>${
          rows.map((r, i) => `<tr><th>${i + 1}</th>${r.map(c => `<td${i === 0 || r[0] === 'Totaal' ? ' class="b"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('')
        }</tbody></table>`;
      }
      case 'ppt':
        return `<div class="slide"><div class="slide-kicker">Team Kantoor</div><h1>${title}</h1><p>Wie zijn wij en wat kunnen we voor u doen?</p><div class="slide-num">1 / 12</div></div>`;
      case 'image':
        return `<div class="photo"><span aria-hidden="true">${it.name.startsWith('Teamuitje') ? '🚣' : '🎂'}</span><p>${title}</p></div>`;
      case 'pdf':
        return `<article class="page"><h1>${title}</h1><p>Dit is een PDF-bestand. Een PDF kun je lezen en printen, maar meestal niet aanpassen.</p><p>Artikel 1. De werkzaamheden worden elke werkdag na 18.00 uur uitgevoerd.</p></article>`;
      case 'word':
        if (it.name.startsWith('Vergaderverslag')) {
          return `<article class="page"><h1>Vergaderverslag maart</h1><p><b>Aanwezig:</b> Petra, Jan, Fatima en Kees</p>
            <h2>1. Opening</h2><p>Petra opent de vergadering om 10.00 uur en heet iedereen welkom.</p>
            <h2>2. Nieuwe printer</h2><p>De nieuwe printer staat op de eerste verdieping. Jan legt volgende week uit hoe hij werkt.</p>
            <h2>3. Teamuitje</h2><p>Het teamuitje is op 14 juni. We gaan kanoën. Opgeven kan bij Fatima.</p></article>`;
        }
        if (it.name.startsWith('Vakantierooster')) {
          return `<article class="page"><h1>Vakantierooster</h1><table class="plain"><tr><th>Naam</th><th>Weg van</th><th>Tot en met</th></tr>
            <tr><td>Petra</td><td>22 juli</td><td>9 augustus</td></tr><tr><td>Jan</td><td>29 juli</td><td>16 augustus</td></tr>
            <tr><td>Kees</td><td>5 augustus</td><td>23 augustus</td></tr></table></article>`;
        }
        return `<article class="page"><h1>${title}</h1><p>Dit is een oefenbestand. In het echt zie je hier de tekst van het document.</p></article>`;
      default:
        return `<article class="page"><h1>${title}</h1><p>Dit is een oefenbestand.</p></article>`;
    }
  }

  function renderDialog() {
    const d = S.dialog;
    const err = d.error ? `<p class="sp-error" role="alert">${d.error}</p>` : '';
    const sel = selectedItems();
    const what = sel.length === 1 ? `“${esc(sel[0].name)}”` : `${sel.length} bestanden`;
    let body = '';

    if (d.type === 'folder') {
      body = `
        <h2 id="dlg-title">Een map maken</h2>
        <form data-form="folder">
          <label class="sp-label" for="folder-name">Naam van de map</label>
          <input id="folder-name" class="sp-input sp-folder-input" type="text" autocomplete="off" placeholder="Typ hier de naam" value="${esc(d.draft)}">
          ${err}
          <div class="sp-dlg-actions">
            <button type="submit" class="sp-btn sp-btn-primary" data-action="folder-create">Maken</button>
            <button type="button" class="sp-btn" data-action="dialog-cancel">Annuleren</button>
          </div>
        </form>`;
    } else if (d.type === 'upload') {
      body = `
        <h2 id="dlg-title">Openen</h2>
        <p class="sp-picker-path">💻 Deze computer › Documenten</p>
        <div class="sp-picker" role="listbox" aria-label="Bestanden op je computer">
          ${PICKER_FILES.map(f => `<button type="button" role="option" aria-selected="${d.pick === f.name}" class="sp-pick${d.pick === f.name ? ' is-picked' : ''}" data-action="pick" data-pick="${esc(f.name)}">${icon(kindFromName(f.name))}<span class="sp-pick-name">${esc(f.name)}</span><span class="sp-pick-date">${f.date}</span></button>`).join('')}
        </div>
        ${err}
        <div class="sp-dlg-actions">
          <button type="button" class="sp-btn sp-btn-primary" data-action="upload-confirm">Openen</button>
          <button type="button" class="sp-btn" data-action="dialog-cancel">Annuleren</button>
        </div>`;
    } else if (d.type === 'share') {
      body = `
        <h2 id="dlg-title">${what} delen</h2>
        <form data-form="share-person" class="sp-people">
          <label class="sp-label" for="share-to">Met wie wil je het delen?</label>
          <div class="sp-chips">${d.people.map((p, i) => `<span class="sp-chip">${esc(p.name)} <button type="button" data-action="share-remove" data-idx="${i}" aria-label="${esc(p.name)} weghalen">✕</button></span>`).join('')}</div>
          <input id="share-to" class="sp-input sp-people-input" type="text" autocomplete="off" placeholder="Typ een naam of e-mailadres" value="${esc(d.draft)}">
          <div class="sp-suggest">${suggestHTML()}</div>
        </form>
        <label class="sp-label" for="share-msg">Bericht (hoeft niet)</label>
        <textarea id="share-msg" class="sp-input sp-msg" rows="2" placeholder="Bijvoorbeeld: Hoi, kun je hier even naar kijken?">${esc(d.msg || '')}</textarea>
        ${err}
        <div class="sp-dlg-actions">
          <button type="button" class="sp-btn sp-btn-primary" data-action="share-send">Verzenden</button>
          <button type="button" class="sp-btn" data-action="copy-link">🔗 Link kopiëren</button>
          <button type="button" class="sp-btn" data-action="dialog-cancel">Annuleren</button>
        </div>`;
    } else if (d.type === 'move') {
      const folders = S.items.filter(i => i.kind === 'folder' && visible(i) && !S.selected.has(i.id));
      const dests = [{ id: 'root', label: 'Documenten', sub: 'Bovenste niveau' }, ...folders.map(f => ({ id: f.id, label: f.name, sub: pathOf(f) }))];
      body = `
        <h2 id="dlg-title">${what} verplaatsen naar…</h2>
        <p>Klik op de map waar het naartoe moet.</p>
        <div class="sp-picker" role="listbox" aria-label="Mappen">
          ${dests.map(x => `<button type="button" role="option" aria-selected="${d.dest === x.id}" class="sp-pick${d.dest === x.id ? ' is-picked' : ''}" data-action="move-dest" data-dest="${x.id}">${icon('folder')}<span class="sp-pick-name">${esc(x.label)}</span><span class="sp-pick-date">${esc(x.sub)}</span></button>`).join('')}
        </div>
        ${err}
        <div class="sp-dlg-actions">
          <button type="button" class="sp-btn sp-btn-primary" data-action="move-confirm">Hierheen verplaatsen</button>
          <button type="button" class="sp-btn" data-action="dialog-cancel">Annuleren</button>
        </div>`;
    } else if (d.type === 'delete' || d.type === 'purge') {
      const purge = d.type === 'purge';
      body = `
        <h2 id="dlg-title">${purge ? 'Definitief verwijderen?' : 'Verwijderen?'}</h2>
        <p>Weet je zeker dat je ${what} wilt verwijderen?</p>
        <p class="sp-note">${purge ? '⚠️ Let op: dit kun je <b>niet</b> meer terugdraaien.' : 'Het gaat naar de prullenbak. Daar kun je het nog terughalen.'}</p>
        <div class="sp-dlg-actions">
          <button type="button" class="sp-btn sp-btn-danger" data-action="${purge ? 'purge-confirm' : 'delete-confirm'}">Verwijderen</button>
          <button type="button" class="sp-btn" data-action="dialog-cancel">Annuleren</button>
        </div>`;
    }
    return `<div class="sp-scrim"><div class="sp-dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title">${body}</div></div>`;
  }

  function peopleMatches() {
    const q = (S.dialog?.draft || '').trim().toLowerCase();
    if (!q) return [];
    return PEOPLE.map((p, i) => ({ ...p, i }))
      .filter(p => !S.dialog.people.includes(PEOPLE[p.i]) && (p.name.toLowerCase().includes(q) || p.email.includes(q)));
  }
  function suggestHTML() {
    const m = peopleMatches();
    if (!(S.dialog?.draft || '').trim()) return '';
    if (!m.length) return '<p class="sp-suggest-none">Geen collega gevonden met die naam.</p>';
    return m.map(p => `<button type="button" class="sp-person" data-action="share-person" data-person="${p.i}">
      <span class="sp-person-av" aria-hidden="true">${p.name.split(' ').map(w => w[0]).filter(c => c === c.toUpperCase()).slice(0, 2).join('')}</span>
      <span><b>${esc(p.name)}</b><br><small>${esc(p.email)}</small></span></button>`).join('');
  }

  /* ---------- Oefenscherm: acties ---------- */
  let toastTimer = null;
  function toast(html) {
    S.toast = html;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { S.toast = null; const t = $('.sp-toast', sim); if (t) t.remove(); }, 5000);
  }
  const NEED_SELECT = 'Kies eerst een bestand: klik op het <b>rondje</b> vóór de naam.';

  function addFile(name, by) {
    const it = { id: ++uid, name: uniqueName(name, S.folder), kind: kindFromName(name), parent: S.folder, modified: 'Zojuist', by };
    S.items.push(it);
    S.lastCreated = it.id;
    return it;
  }

  function act(a, el) {
    const row = el && el.closest('[data-id]');
    const id = row ? Number(row.dataset.id) : null;
    const d = S.dialog;

    switch (a) {
      case 'nav': {
        const p = el.dataset.nav;
        S.page = p; S.folder = null; S.query = ''; S.queryDraft = ''; S.selected.clear();
        emit('nav-' + p);
        break;
      }
      case 'crumb-root': S.folder = null; S.selected.clear(); emit('nav-root'); break;
      case 'crumb': S.folder = Number(el.dataset.folder); S.selected.clear(); emit('open-folder', { id: S.folder, name: findItem(S.folder)?.name }); break;

      case 'new': S.menu = S.menu === 'new' ? null : 'new'; if (S.menu) emit('menu-new'); break;
      case 'upload': S.menu = S.menu === 'upload' ? null : 'upload'; if (S.menu) emit('menu-upload'); break;
      case 'new-folder': S.menu = null; S.dialog = { type: 'folder', draft: '' }; S.focus = '.sp-folder-input'; emit('dialog-folder'); break;
      case 'new-word': case 'new-excel': {
        S.menu = null;
        const it = addFile(a === 'new-word' ? 'Document.docx' : 'Werkmap.xlsx', 'Jij');
        toast(`<b>${esc(it.name)}</b> is gemaakt.`);
        emit('file-created');
        break;
      }
      case 'upload-files': S.menu = null; S.dialog = { type: 'upload', pick: null }; emit('dialog-upload'); break;
      case 'upload-folder': S.menu = null; toast('In deze oefening kun je alleen losse bestanden uploaden. Kies <b>Bestanden</b>.'); break;

      case 'folder-create': {
        const name = (d.draft || '').trim();
        if (!name) { d.error = 'Typ eerst een naam voor de map.'; S.focus = '.sp-folder-input'; break; }
        if (/[\\/:*?"<>|]/.test(name)) { d.error = 'Deze tekens mogen niet in een naam: \\ / : * ? " < > |'; S.focus = '.sp-folder-input'; break; }
        if (S.items.some(i => i.parent === S.folder && i.name.toLowerCase() === name.toLowerCase())) { d.error = 'Er is al iets met deze naam. Kies een andere naam.'; S.focus = '.sp-folder-input'; break; }
        const f = { id: ++uid, name, kind: 'folder', parent: S.folder, modified: 'Zojuist', by: 'Jij' };
        S.items.push(f); S.lastCreated = f.id; S.dialog = null;
        toast(`De map <b>${esc(name)}</b> is gemaakt.`);
        emit('folder-created', { name });
        break;
      }

      case 'pick': d.pick = el.dataset.pick; d.error = null; emit('pick', { name: d.pick }); break;
      case 'upload-confirm': {
        if (!d.pick) { d.error = 'Klik eerst op een bestand.'; break; }
        const it = addFile(d.pick, 'Jij');
        S.dialog = null;
        toast(`<b>${esc(it.name)}</b> is geüpload.`);
        emit('uploaded', { name: it.name });
        break;
      }

      case 'dialog-cancel': S.dialog = null; emit('dialog-closed'); break;

      case 'open': {
        const it = findItem(id);
        if (!it) break;
        if (it.kind === 'folder') {
          S.folder = it.id; S.query = ''; S.queryDraft = ''; S.selected.clear();
          emit('open-folder', { id: it.id, name: it.name });
        } else {
          S.openDoc = it.id;
          emit('open', { name: it.name });
        }
        break;
      }
      case 'close-doc': S.openDoc = null; emit('close-doc'); break;

      case 'toggle': case 'row': {
        const list = S.page === 'recycle' ? S.recycle : S.items;
        const it = list.find(i => i.id === id);
        if (!it) break;
        if (S.selected.has(id)) S.selected.delete(id);
        else { S.selected.add(id); emit('select', { name: it.name }); }
        break;
      }

      case 'share': case 'move': case 'delete': case 'purge':
        if (!S.selected.size) { toast(NEED_SELECT); emit('need-select'); break; }
        S.dialog = { type: a, people: [], draft: '', dest: null };
        if (a === 'share') S.focus = '.sp-people-input';
        emit('dialog-' + a);
        break;

      case 'share-person': {
        const p = PEOPLE[Number(el.dataset.person)];
        if (p && !d.people.includes(p)) d.people.push(p);
        d.draft = ''; d.error = null; S.focus = '.sp-people-input';
        emit('person-added', { name: p.name });
        break;
      }
      case 'share-remove': d.people.splice(Number(el.dataset.idx), 1); break;
      case 'share-send': {
        if (!d.people.length) { d.error = 'Typ eerst een naam en klik dan op de persoon die verschijnt.'; S.focus = '.sp-people-input'; break; }
        const names = d.people.map(p => p.name.split(' ')[0]).join(' en ');
        S.dialog = null; S.selected.clear();
        toast(`Verzonden! ${esc(names)} krijgt een e-mail met een link.`);
        emit('shared');
        break;
      }
      case 'copy-link': toast('De link is gekopieerd. In het echt kun je hem nu plakken, bijvoorbeeld in een e-mail.'); break;

      case 'move-dest': {
        d.dest = el.dataset.dest === 'root' ? 'root' : Number(el.dataset.dest);
        d.error = null;
        emit('move-dest', { name: d.dest === 'root' ? 'Documenten' : findItem(d.dest)?.name });
        break;
      }
      case 'move-confirm': {
        if (d.dest == null) { d.error = 'Klik eerst op een map.'; break; }
        const destId = d.dest === 'root' ? null : d.dest;
        const destName = destId == null ? 'Documenten' : findItem(destId).name;
        selectedItems().forEach(it => {
          if (it.parent === destId) return;
          it.name = uniqueName(it.name, destId);
          it.parent = destId;
        });
        S.dialog = null; S.selected.clear();
        toast(`Verplaatst naar <b>${esc(destName)}</b>.`);
        emit('moved', { dest: destName });
        break;
      }
      case 'delete-confirm': {
        const gone = selectedItems();
        gone.forEach(it => { it.from = pathOf(it); });
        S.items = S.items.filter(i => !S.selected.has(i.id));
        S.recycle.push(...gone);
        S.dialog = null; S.selected.clear();
        toast(gone.length === 1 ? `<b>${esc(gone[0].name)}</b> staat nu in de prullenbak.` : `${gone.length} bestanden staan nu in de prullenbak.`);
        emit('deleted');
        break;
      }
      case 'restore': {
        if (!S.selected.size) { toast(NEED_SELECT); break; }
        const back = selectedItems();
        S.recycle = S.recycle.filter(i => !S.selected.has(i.id));
        back.forEach(it => {
          if (it.parent != null && !findItem(it.parent)) it.parent = null;
          it.name = uniqueName(it.name, it.parent);
          S.items.push(it);
        });
        S.selected.clear();
        toast(back.length === 1 ? `<b>${esc(back[0].name)}</b> is teruggezet.` : `${back.length} bestanden zijn teruggezet.`);
        emit('restored');
        break;
      }
      case 'purge-confirm': {
        S.recycle = S.recycle.filter(i => !S.selected.has(i.id));
        S.dialog = null; S.selected.clear();
        toast('Definitief verwijderd.');
        emit('purged');
        break;
      }
      case 'clear-search': S.query = ''; S.queryDraft = ''; S.selected.clear(); emit('clear-search'); break;
    }
  }

  const MENU_KEEP = new Set(['new', 'upload', 'new-folder', 'new-word', 'new-excel', 'upload-files', 'upload-folder']);

  sim.addEventListener('click', e => {
    const el = e.target.closest('[data-action]');
    const a = el ? el.dataset.action : null;
    if (!a && !S.menu) return; // klik op lege ruimte of in een tekstvak: niets doen
    if (a) countWrong(e);
    if (S.menu && !MENU_KEEP.has(a)) S.menu = null;
    if (a) act(a, el);
    after();
  });

  sim.addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target.dataset.form;
    if (f === 'search') {
      const q = S.queryDraft.trim();
      if (!q) return;
      S.query = q; S.page = 'docs'; S.folder = null; S.selected.clear(); S.menu = null; S.openDoc = null;
      emit('search', { q });
    } else if (f === 'folder') {
      act('folder-create');
    } else if (f === 'share-person') {
      const m = peopleMatches();
      if (m.length === 1) act('share-person', { dataset: { person: String(m[0].i) }, closest: () => null });
      else return;
    }
    after();
  });

  sim.addEventListener('input', e => {
    const t = e.target;
    if (t.matches('.sp-search-input')) S.queryDraft = t.value;
    else if (t.matches('.sp-folder-input')) S.dialog.draft = t.value;
    else if (t.matches('.sp-msg')) S.dialog.msg = t.value;
    else if (t.matches('.sp-people-input')) {
      S.dialog.draft = t.value;
      const box = $('.sp-suggest', sim);
      if (box) box.innerHTML = suggestHTML();
      applyHighlights();
    }
  });

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !L) return;
    if (!modal.hidden) return;
    if (S.openDoc != null) act('close-doc');
    else if (S.dialog) act('dialog-cancel');
    else if (S.menu) S.menu = null;
    else return;
    after();
  });

  /* ---------- Lesbegeleiding ---------- */
  const step = () => (L && !L.lesson.free && !L.finished ? L.lesson.steps[L.i] : null);
  function resolveTarget(st) {
    if (!st || !st.target) return null;
    const s = typeof st.target === 'function' ? st.target(S) : st.target;
    return s ? $(s, sim) : null;
  }

  function after() {
    renderSim();
    const evts = queue; queue = [];
    if (step()) {
      for (const [n, d] of evts) {
        const st = step();
        if (st && st.until && st.until(n, d, S)) { advance(false); break; }
      }
      checkStep();
    }
    applyHighlights();
    followStep();
  }

  function countWrong(e) {
    const st = step();
    if (!st || !st.until) return;
    const t = resolveTarget(st);
    if (t && t.contains(e.target)) return;
    L.wrong++;
    if (L.wrong >= 3 && !L.hint) {
      L.hint = true;
      L.msg = { kind: 'nudge', text: 'Lukt het niet? Kijk in het oefenscherm naar de <b>knipperende gele rand</b>. Daar moet je klikken.' };
      renderCoach();
      lastShown = null;
    }
  }

  function advance(byButton) {
    L.i++; L.wrong = 0; L.hint = false;
    if (L.i >= L.lesson.steps.length) { finishLesson(); return; }
    L.msg = byButton ? null : { kind: 'good', text: pickOne(PRAISE) };
    renderCoach();
    autoSpeak();
  }

  function checkStep() {
    for (let guard = 0; guard < 6; guard++) {
      const st = step();
      if (!st) return;
      if (st.skip && st.skip(S)) { advance(true); continue; }
      if (st.rewind != null && ((st.target && !resolveTarget(st)) || (st.ok && !st.ok(S)))) {
        L.i = st.rewind; L.wrong = 0; L.hint = false;
        L.msg = { kind: 'nudge', text: 'Geen probleem! We doen het gewoon nog een keer vanaf hier.' };
        renderCoach();
        continue;
      }
      return;
    }
  }

  function applyHighlights() {
    sim.querySelectorAll('.hint-ring, .tour-ring').forEach(x => x.classList.remove('hint-ring', 'tour-ring'));
    const st = step();
    if (!st) return;
    const el = resolveTarget(st);
    if (!el) return;
    if (st.next) el.classList.add('tour-ring');
    else if (L.hint) el.classList.add('hint-ring');
  }

  /* Op een aanraakscherm zeggen we "tik" in plaats van "klik". */
  const touch = window.matchMedia('(pointer: coarse)').matches;
  const isPhone = () => window.matchMedia('(max-width: 760px)').matches;
  function say(html) {
    if (!touch || !html) return html;
    return html
      .replace(/druk op de <b>Enter<\/b>-toets van je toetsenbord/g, 'tik op het <b>vergrootglas 🔍</b>')
      .replace(/\bKlikken\b/g, 'Tikken').replace(/\bklikken\b/g, 'tikken')
      .replace(/\bKlik\b/g, 'Tik').replace(/\bklik\b/g, 'tik')
      .replace(/\bgeklikt\b/g, 'getikt');
  }

  function renderCoach() {
    const les = L.lesson;
    const idx = LESSONS.indexOf(les);
    const mhead = (label, restartLabel) => `
      <div class="coach-mhead">
        <button type="button" class="mh-btn" data-coach="home" aria-label="Terug naar alle lessen">← Lessen</button>
        <span class="mh-step">${label}</span>
        <button type="button" class="mh-btn" data-coach="restart" aria-label="${restartLabel}">↺ Opnieuw</button>
      </div>`;

    if (les.free) {
      coach.innerHTML = `
        ${mhead(`${les.icon} ${les.title}`, 'Alles terugzetten')}
        <div class="desk-only">
          <button type="button" class="btn-link" data-coach="home">← Terug naar alle lessen</button>
          <h2>${les.icon} ${les.title}</h2>
        </div>
        <div class="instruction">${say('Hier kun je <b>alles</b> uitproberen wat je hebt geleerd. Er zijn geen opdrachten.')}
          <div class="desk-only"><br>Ideeën:<ul><li>Maak een map en zet er een bestand in.</li><li>Zoek een bestand op.</li><li>Gooi iets weg en haal het terug.</li></ul></div></div>
        <div class="desk-only">
          <p class="coach-tip">${say('Is het een rommeltje geworden? Geen probleem. Klik op <b>Alles terugzetten</b>.')}</p>
          <div class="coach-actions"><button type="button" class="btn" data-coach="restart">↺ Alles terugzetten</button></div>
        </div>`;
      return;
    }
    if (L.finished) {
      coach.innerHTML = `
        ${mhead(`${les.icon} Les ${idx + 1}`, 'Nog een keer doen')}
        <div class="desk-only">
          <button type="button" class="btn-link" data-coach="home">← Terug naar alle lessen</button>
          <h2>${les.icon} ${les.title}</h2>
        </div>
        <div class="instruction">Deze les is klaar! 🎉</div>
        <div class="coach-actions desk-only"><button type="button" class="btn" data-coach="restart">↺ Nog een keer doen</button></div>`;
      return;
    }

    const st = les.steps[L.i];
    const n = les.steps.length;
    const speakOn = load(KEY_SPEAK, false);
    coach.innerHTML = `
      ${mhead(`Les ${idx + 1} · Stap ${L.i + 1} van ${n}`, 'Begin deze les opnieuw')}
      <div class="desk-only">
        <button type="button" class="btn-link" data-coach="home">← Terug naar alle lessen</button>
        <p class="lesson-kicker">Les ${idx + 1} van ${LESSONS.length}</p>
        <h2>${les.icon} ${les.title}</h2>
      </div>
      <div class="dots" aria-hidden="true">${les.steps.map((_, i) => `<span class="dot${i < L.i ? ' done' : i === L.i ? ' now' : ''}"></span>`).join('')}</div>
      <p class="step-count desk-only">Stap ${L.i + 1} van ${n}</p>
      <div class="instruction" aria-live="polite">${say(st.text)}</div>
      <div class="feedback ${L.msg ? 'fb-' + L.msg.kind : ''}" role="status">${L.msg ? say(L.msg.text) : ''}</div>
      <div class="coach-actions">
        ${st.next
          ? '<button type="button" class="btn btn-primary btn-big" data-coach="next">Volgende →</button>'
          : `<button type="button" class="btn btn-hint" data-coach="hint">💡 <span class="lbl-long">${say('Laat zien waar ik moet klikken')}</span><span class="lbl-short">Waar moet ik ${touch ? 'tikken' : 'klikken'}?</span></button>`}
        ${speechOK ? '<button type="button" class="btn btn-speak" data-coach="speak" aria-label="Lees voor">🔊 <span class="lbl-long">Lees voor</span></button>' : ''}
        <button type="button" class="btn btn-quiet desk-only" data-coach="restart">↺ Begin deze les opnieuw</button>
      </div>
      ${speechOK ? `<label class="speak-toggle desk-only"><input type="checkbox" data-coach="autospeak" ${speakOn ? 'checked' : ''}> Lees elke stap automatisch voor</label>` : ''}
      <p class="coach-tip desk-only">Je kunt niets kapotmaken. Alles hier is nep.</p>`;
  }

  /* Zorg dat het onderdeel van de huidige stap in beeld staat (boven de opdrachtbalk op de telefoon). */
  function bringIntoView(el, smooth) {
    if (!el) return;
    const bar = $('.app-bar').getBoundingClientRect().bottom;
    const sheet = isPhone() ? coach.getBoundingClientRect().height : 0;
    const top = bar + 8, bottom = window.innerHeight - sheet - 8;
    const r = el.getBoundingClientRect();
    if (r.top >= top && r.bottom <= bottom) return;
    if (getComputedStyle(el.closest('.sp-scrim, .sp-viewer') || document.body).position === 'fixed') return;
    const delta = r.height > bottom - top ? r.top - top : r.top - (top + (bottom - top - r.height) / 2);
    window.scrollBy({ top: delta, behavior: smooth ? 'smooth' : 'auto' });
  }
  let lastShown = null;
  let followTimer = null;
  function followStep() {
    if (!L || L.lesson.free) return;
    const key = `${L.lesson.id}:${L.i}:${L.hint}`;
    if (key === lastShown) return;
    // even wachten tot de opdrachtbalk zijn nieuwe hoogte heeft
    clearTimeout(followTimer);
    followTimer = setTimeout(() => {
      const t = resolveTarget(step());
      if (!t) return; // onderdeel nog niet zichtbaar: later opnieuw proberen
      lastShown = key;
      bringIntoView(t, true);
    }, 80);
  }

  coach.addEventListener('click', e => {
    const b = e.target.closest('[data-coach]');
    if (!b) return;
    const what = b.dataset.coach;
    if (what === 'home') goHome();
    else if (what === 'next') { advance(true); checkStep(); applyHighlights(); followStep(); }
    else if (what === 'hint') {
      L.hint = true;
      const t = resolveTarget(step());
      L.msg = t
        ? { kind: 'nudge', text: isPhone() ? 'Kijk naar de <b>knipperende gele rand</b> hierboven.' : 'Kijk in het oefenscherm: klik op het onderdeel met de <b>knipperende gele rand</b>.' }
        : { kind: 'nudge', text: 'Lees de opdracht nog eens rustig. Klik daarna in het oefenscherm.' };
      renderCoach();
      applyHighlights();
      lastShown = null;
      followStep();
    } else if (what === 'restart') startLesson(L.lesson.id);
    else if (what === 'speak') speak(step() ? say(step().text) : '');
  });
  coach.addEventListener('change', e => {
    if (e.target.dataset.coach === 'autospeak') {
      save(KEY_SPEAK, e.target.checked);
      if (e.target.checked && step()) speak(say(step().text));
    }
  });

  /* Hoogte van de opdrachtbalk doorgeven aan de opmaak, zodat niets erachter verdwijnt. */
  let sheetH = 0;
  function updateSheet() {
    const h = isPhone() && !$('#lesson').hidden ? coach.offsetHeight : 0;
    document.documentElement.style.setProperty('--sheet-h', `${h}px`);
    // wordt de balk hoger, houd dan het juiste onderdeel in beeld
    if (h > sheetH && step()) bringIntoView(resolveTarget(step()), false);
    sheetH = h;
  }
  if ('ResizeObserver' in window) new ResizeObserver(updateSheet).observe(coach);
  window.addEventListener('resize', updateSheet);
  /* Als het toetsenbord van de telefoon open is, maken we de opdrachtbalk kleiner. */
  sim.addEventListener('focusin', e => { if (e.target.matches('input, textarea')) document.body.classList.add('kb-open'); });
  sim.addEventListener('focusout', () => document.body.classList.remove('kb-open'));

  function speak(html) {
    if (!speechOK || !html) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(strip(html).replace(/[✕✓→←]/g, ''));
    u.lang = 'nl-NL';
    const v = speechSynthesis.getVoices().find(x => x.lang && x.lang.toLowerCase().startsWith('nl'));
    if (v) u.voice = v;
    u.rate = 0.9;
    speechSynthesis.speak(u);
  }
  const autoSpeak = () => { if (load(KEY_SPEAK, false) && step()) speak(say(step().text)); };

  function finishLesson() {
    L.finished = true;
    const done = new Set(load(KEY_PROGRESS, []));
    done.add(L.lesson.id);
    save(KEY_PROGRESS, [...done]);
    renderCoach();
    const idx = LESSONS.indexOf(L.lesson);
    const next = LESSONS[idx + 1];
    modal.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="m-title">
        <div class="big-emoji" aria-hidden="true">🎉</div>
        <h2 id="m-title">Goed gedaan!</h2>
        <p>Je hebt de les <b>${L.lesson.title}</b> afgerond.</p>
        <p>${L.lesson.done}</p>
        ${L.lesson.real ? `<div class="real-tip"><b>💼 Handig om te weten:</b><br>${L.lesson.real}</div>` : ''}
        <div class="modal-actions">
          ${next ? `<button type="button" class="btn btn-primary btn-big" data-modal="next">Volgende les: ${next.title} →</button>` : `<button type="button" class="btn btn-primary btn-big" data-modal="free">Alle lessen klaar! Ga vrij oefenen →</button>`}
          <button type="button" class="btn" data-modal="home">Terug naar het overzicht</button>
        </div>
      </div>`;
    modal.hidden = false;
    $('[data-modal]', modal).focus();
    if (load(KEY_SPEAK, false)) speak(`Goed gedaan! ${L.lesson.done}`);
  }

  modal.addEventListener('click', e => {
    const b = e.target.closest('[data-modal]');
    if (!b) return;
    const idx = LESSONS.indexOf(L.lesson);
    modal.hidden = true;
    if (b.dataset.modal === 'next') startLesson(LESSONS[idx + 1].id);
    else if (b.dataset.modal === 'free') startLesson('vrij');
    else goHome();
  });

  /* ---------- Schermen wisselen ---------- */
  function startLesson(id) {
    const lesson = id === 'vrij' ? FREE : LESSONS.find(l => l.id === id);
    if (!lesson) return;
    if (speechOK) speechSynthesis.cancel();
    S = freshState();
    L = { lesson, i: 0, wrong: 0, hint: false, msg: null, finished: false };
    $('#home').hidden = true;
    $('#lesson').hidden = false;
    modal.hidden = true;
    lastShown = null;
    window.scrollTo(0, 0);
    renderCoach();
    updateSheet();
    after();
    autoSpeak();
  }

  function goHome() {
    if (speechOK) speechSynthesis.cancel();
    L = null;
    modal.hidden = true;
    $('#lesson').hidden = true;
    $('#home').hidden = false;
    renderHome();
    window.scrollTo(0, 0);
  }

  function renderHome() {
    const done = new Set(load(KEY_PROGRESS, []));
    const count = LESSONS.filter(l => done.has(l.id)).length;
    const nextLesson = LESSONS.find(l => !done.has(l.id));
    $('#progress-text').innerHTML = count === LESSONS.length
      ? `<b>Alle ${count} lessen gedaan!</b> Knap hoor 🎉`
      : `Je hebt <b>${count} van de ${LESSONS.length}</b> lessen gedaan.`;
    $('#progress-fill').style.width = `${(count / LESSONS.length) * 100}%`;

    const card = (l, num) => {
      const isDone = done.has(l.id);
      const isNext = nextLesson === l;
      return `
        <article class="card${isDone ? ' is-done' : ''}${isNext ? ' is-next' : ''}">
          ${isNext ? '<span class="ribbon">Begin hier</span>' : ''}
          <div class="card-top"><span class="card-ico" aria-hidden="true">${l.icon}</span>${num ? `<span class="card-num">Les ${num}</span>` : ''}</div>
          <h3>${l.title}</h3>
          <p>${l.short}</p>
          <p class="card-meta">${l.minutes ? `⏱ ongeveer ${l.minutes} minuten` : '⏱ zo lang als je wilt'}${isDone ? ' · <span class="done-label">✓ Gedaan</span>' : ''}</p>
          <button type="button" class="btn ${isNext || (!nextLesson && !num) ? 'btn-primary' : ''} btn-wide" data-start="${l.id}">${isDone ? '↺ Nog een keer' : 'Begin →'}</button>
        </article>`;
    };
    $('#cards').innerHTML = LESSONS.map((l, i) => card(l, i + 1)).join('') +
      card({ ...FREE, short: 'Probeer alles uit, zonder opdrachten.', minutes: 0 }, 0);
  }

  $('#cards').addEventListener('click', e => {
    const b = e.target.closest('[data-start]');
    if (b) startLesson(b.dataset.start);
  });
  $('[data-home]').addEventListener('click', goHome);
  $('#reset-progress').addEventListener('click', () => {
    if (confirm('Weet je zeker dat je opnieuw wilt beginnen? Je vinkjes bij de lessen worden gewist.')) {
      save(KEY_PROGRESS, []);
      renderHome();
    }
  });

  /* ---------- Tekstgrootte ---------- */
  function setSize(n) {
    document.documentElement.dataset.size = n;
    document.querySelectorAll('[data-size]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.size === String(n))));
    save(KEY_SIZE, n);
  }
  document.querySelectorAll('[data-size]').forEach(b => b.addEventListener('click', () => setSize(b.dataset.size)));
  setSize(load(KEY_SIZE, '1'));
  if (speechOK) speechSynthesis.getVoices(); // stemmen alvast laden

  renderHome();
})();
