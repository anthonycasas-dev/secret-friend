// Amigo Secreto — todo corre en el navegador, la web es de SOLO LECTURA.
// Los datos viven en data/wishlists.enc.json cifrados con AES-256-GCM.
// La llave se deriva de la "clave del grupo" con PBKDF2 (SHA-256).
// Atajo: el enlace puede traer la clave así  https://tu-sitio/#clave=pino-rojo-2026

const STORE_KEY = 'amigo-secreto';
const $ = (sel) => document.querySelector(sel);

let participants = [];
let me = null;
let candidate = null; // persona elegida en "¿Quién eres?" antes de validar el PIN

// ---------- utilidades ----------
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const byName = (name) => participants.find((p) => p.name === name);
const sorted = (list) => [...list].sort((a, b) => a.name.localeCompare(b.name, 'es'));
const normalize = (s) =>
  String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');

const loadState = () => {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; }
};
const saveState = (patch) =>
  localStorage.setItem(STORE_KEY, JSON.stringify({ ...loadState(), ...patch }));

async function decrypt(pass) {
  const res = await fetch('data/wishlists.enc.json', { cache: 'no-store' });
  if (!res.ok) throw new Error('No se pudo cargar la información. Revisa tu internet.');
  const enc = await res.json();
  const baseKey = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']
  );
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: b64(enc.salt), iterations: enc.iter, hash: 'SHA-256' },
    baseKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt']
  );
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(enc.iv) }, key, b64(enc.data));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw new Error('Esa clave no es correcta. Revísala con calma y vuelve a intentar.');
  }
}

// El PIN nunca se guarda en claro: el JSON tiene solo un hash PBKDF2 con sal propia.
async function pinMatches(person, pin) {
  const p = person.pin;
  if (!p?.hash) return false;
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: b64(p.salt), iterations: p.iter, hash: 'SHA-256' }, k, 256
  );
  return btoa(String.fromCharCode(...new Uint8Array(bits))) === p.hash;
}

// ---------- Google Sheet (respuestas del Google Form) ----------
// Columnas: una que contenga "nombre" y otra "deseo" (o "regalo"). El resto se ignora.
// La ÚLTIMA fila de cada persona manda: para actualizar, se vuelve a enviar el formulario.
// En "deseos" va un deseo por línea; si una línea trae un enlace, se muestra como botón.

function parseCSV(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function parseWishLines(cell) {
  return cell.split('\n')
    .map((line) => line.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '').trim())
    .filter(Boolean)
    .map((line) => {
      const link = line.match(/https?:\/\/\S+/)?.[0];
      const item = link ? line.replace(link, '').replace(/[\s:,-]+$/, '').trim() : line;
      return { item: item || 'Mira el enlace 👇', link };
    });
}

async function applySheet(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Sheet HTTP ${res.status}`);
  const [header = [], ...rows] = parseCSV(await res.text());
  const col = (...keys) => header.findIndex((h) => keys.some((k) => normalize(h).includes(k)));
  const nameCol = col('nombre', 'quien');
  const wishCol = col('deseo', 'regalo', 'gustaria');
  if (nameCol < 0 || wishCol < 0) throw new Error('El Sheet necesita columnas "Nombre" y "Deseos".');

  const latest = new Map();
  rows.forEach((r) => { if (r[nameCol]?.trim()) latest.set(normalize(r[nameCol]), r[wishCol] || ''); });
  participants.forEach((p) => {
    const key = normalize(p.name);
    if (latest.has(key)) {
      p.sheetText = latest.get(key);
      p.wishes = parseWishLines(p.sheetText);
    }
  });
}

// ---------- Google Form: guardar desde la página ----------
// form = { id: "1FAIpQL...", nameEntry: "988582354", wishesEntry: "784726764" }
let form = null;
const PENDING_MS = 20 * 60 * 1000; // cuánto tiempo mostrar lo guardado mientras Google actualiza el Sheet

const formLink = (name, text = '') =>
  `https://docs.google.com/forms/d/e/${form.id}/viewform?usp=pp_url` +
  `&entry.${form.nameEntry}=${encodeURIComponent(name)}&entry.${form.wishesEntry}=${encodeURIComponent(text)}`;

async function submitWishes(name, text) {
  // no-cors: Google no deja leer la respuesta, pero el envío llega igual que desde el formulario.
  await fetch(`https://docs.google.com/forms/d/e/${form.id}/formResponse`, {
    method: 'POST',
    mode: 'no-cors',
    body: new URLSearchParams({ [`entry.${form.nameEntry}`]: name, [`entry.${form.wishesEntry}`]: text }),
  });
}

const wishesToText = (wishes = []) =>
  wishes.map((w) => {
    const item = typeof w === 'string' ? { item: w } : w;
    if (item.link && item.item === 'Mira el enlace 👇') return item.link;
    return [item.item, item.link].filter(Boolean).join(' ');
  }).join('\n');

const sameText = (a = '', b = '') => normalize(a.replace(/\s+/g, ' ')) === normalize(b.replace(/\s+/g, ' '));

// Mientras el Sheet publicado se pone al día, la persona ve en su teléfono lo que acaba de guardar.
function applyPending() {
  const { pending } = loadState();
  if (!pending || pending.name !== me.name) return;
  if (Date.now() - pending.at > PENDING_MS || sameText(me.sheetText, pending.text)) {
    saveState({ pending: null });
    return;
  }
  me.wishes = parseWishLines(pending.text);
}

function setMe(person) {
  me = person;
  applyPending();
}

async function unlock(pass) {
  const data = await decrypt(pass.trim());
  participants = data.participants || [];
  form = data.form?.id && data.form.nameEntry && data.form.wishesEntry ? data.form : null;
  if (data.sheetCsv) {
    // Si el Sheet falla, se muestran las listas del JSON (si las hay) en vez de romper la página.
    try { await applySheet(data.sheetCsv); } catch (e) { console.warn('No se pudo leer el Sheet:', e); }
  }
}

// ---------- vistas ----------
function show(view) {
  document.querySelectorAll('[data-view]').forEach((s) => { s.hidden = s.dataset.view !== view; });
  $('#logout').hidden = !me;
  window.scrollTo({ top: 0 });
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function safeUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch { return null; }
}

const COLORS = ['#c62828', '#1b5e20', '#1565c0', '#6a1b9a', '#ef6c00', '#00838f'];

function renderNames(container, people, onPick) {
  container.replaceChildren();
  sorted(people).forEach((p, i) => {
    const avatar = el('span', { className: 'avatar', textContent: p.name.trim()[0]?.toUpperCase() || '?' });
    avatar.style.background = COLORS[i % COLORS.length];
    const btn = el('button', { type: 'button', className: 'name-btn' }, avatar, el('span', { textContent: p.name }));
    btn.addEventListener('click', () => onPick(p));
    container.append(btn);
  });
}

const SPIDER_SVG = `
<svg class="spider" viewBox="0 0 140 170" width="140" height="170" aria-hidden="true">
  <g class="dangle">
    <line x1="70" y1="0" x2="70" y2="74" stroke="#b9b2a4" stroke-width="1.5"/>
    <g transform="translate(70 104)">
      <g class="legs" stroke="#2b2b2b" stroke-width="3.5" fill="none" stroke-linecap="round">
        <g>
          <path d="M-9 -8 Q-28 -26 -40 -12"/>
          <path d="M-12 -2 Q-34 -12 -46 2"/>
          <path d="M-12 5 Q-34 8 -44 22"/>
          <path d="M-9 11 Q-26 24 -32 36"/>
        </g>
        <g transform="scale(-1 1)">
          <path d="M-9 -8 Q-28 -26 -40 -12"/>
          <path d="M-12 -2 Q-34 -12 -46 2"/>
          <path d="M-12 5 Q-34 8 -44 22"/>
          <path d="M-9 11 Q-26 24 -32 36"/>
        </g>
      </g>
      <ellipse cx="0" cy="8" rx="17" ry="19" fill="#2b2b2b"/>
      <ellipse cx="0" cy="-17" rx="12" ry="11" fill="#3a3a3a"/>
      <!-- gorrito navideño -->
      <path d="M-11 -24 Q0 -50 18 -40 L10 -26 Z" fill="#c62828"/>
      <rect x="-13" y="-28" width="25" height="6" rx="3" fill="#fff"/>
      <circle cx="19" cy="-40" r="4" fill="#fff"/>
      <!-- ojitos -->
      <g class="eyes">
        <circle cx="-5" cy="-16" r="4.2" fill="#fff"/>
        <circle cx="5" cy="-16" r="4.2" fill="#fff"/>
        <circle cx="-4.2" cy="-15" r="2" fill="#111"/>
        <circle cx="5.8" cy="-15" r="2" fill="#111"/>
      </g>
      <path d="M-4 -9 Q0 -6 4 -9" stroke="#fff" stroke-width="1.5" fill="none" stroke-linecap="round"/>
    </g>
  </g>
</svg>`;

function renderWishes(container, person, emptyMessage) {
  container.replaceChildren();
  const wishes = person?.wishes || [];
  if (!wishes.length) {
    const box = el('div', { className: 'empty' });
    box.innerHTML = SPIDER_SVG; // contenido fijo, sin datos del usuario
    box.append(
      el('p', { className: 'empty-title', textContent: 'Aquí solo hay telarañas… 🕸️' }),
      el('p', { textContent: emptyMessage })
    );
    container.append(box);
    return false;
  }
  const ul = el('ul', { className: 'wishes' });
  wishes.forEach((w, i) => {
    const item = typeof w === 'string' ? { item: w } : w;
    const body = el('div', { className: 'wish-body' }, el('h3', { textContent: item.item }));
    if (item.note) body.append(el('p', { textContent: item.note }));
    const href = item.link && safeUrl(item.link);
    if (href) {
      body.append(el('a', {
        href, target: '_blank', rel: 'noopener noreferrer', className: 'wish-link',
        textContent: '🔗 Ver foto o dónde comprarlo',
      }));
    }
    ul.append(el('li', { className: 'wish' }, el('span', { className: 'num', textContent: i + 1 }), body));
  });
  container.append(ul);
  return true;
}

// ---------- flujo ----------
function showWho() {
  renderNames($('#who-list'), participants, (p) => {
    candidate = p;
    $('#pin-name').textContent = p.name;
    $('#pin').value = '';
    $('#pin-error').textContent = '';
    show('pin');
    $('#pin').focus();
  });
  show('who');
}

function showPick() {
  renderNames($('#pick-list'), participants.filter((p) => p !== me), (p) => {
    saveState({ friend: p.name });
    showFriend(p);
  });
  show('pick');
}

function showFriend(friend) {
  $('#friend-name').textContent = `${friend.name} 🎁`;
  const hasWishes = renderWishes(
    $('#friend-list'), friend,
    `${friend.name} no pidió nada, así que tienes vía libre para sorprenderle con lo que quieras.`
  );
  $('#friend-intro').hidden = !hasWishes;
  show('friend');
}

function goHome() {
  const friend = byName(loadState().friend);
  if (friend && friend !== me) showFriend(friend);
  else showPick();
}

async function withBusy(form, errorEl, fn) {
  const btn = form.querySelector('button[type=submit]');
  const label = btn.textContent;
  errorEl.textContent = '';
  btn.disabled = true;
  btn.textContent = 'Un momento…';
  try { await fn(); } catch (e) { errorEl.textContent = e.message; } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

// ---------- eventos ----------
$('#key-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  withBusy(ev.target, $('#key-error'), async () => {
    const pass = $('#pass').value.trim();
    await unlock(pass);
    saveState({ pass, name: null, friend: null });
    showWho();
  });
});

$('#pin-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  withBusy(ev.target, $('#pin-error'), async () => {
    const pin = $('#pin').value.trim();
    if (!/^\d{4,6}$/.test(pin)) throw new Error('El PIN son solo números (de 4 a 6).');
    if (!(await pinMatches(candidate, pin))) {
      await sleep(1200); // frena intentos seguidos
      throw new Error('Ese PIN no es correcto. Inténtalo otra vez.');
    }
    setMe(candidate);
    saveState({ name: me.name });
    goHome();
  });
});

// Solo números en el PIN, aunque peguen otra cosa
$('#pin').addEventListener('input', (ev) => { ev.target.value = ev.target.value.replace(/\D/g, ''); });

$('#not-me').addEventListener('click', showWho);
$('#change-friend').addEventListener('click', showPick);
$('#back-home').addEventListener('click', goHome);

function showMine(saved = false) {
  $('#edit-btn').hidden = !form;
  $('#mine-saved').hidden = !saved;
  $('#mine-hint').textContent = form
    ? 'Así verá tu lista quien te tenga.'
    : 'Si quieres cambiar algo, avísale a quien organiza.';
  renderWishes($('#my-list'), me, form
    ? 'Tu lista está vacía. Toca el botón amarillo para pedir algo.'
    : 'Tu lista está vacía. Si quieres pedir algo, avísale a quien organiza.');
  show('mine');
}

document.querySelectorAll('[data-go="mine"]').forEach((btn) => btn.addEventListener('click', () => showMine()));

$('#edit-btn').addEventListener('click', () => {
  const text = wishesToText(me.wishes);
  $('#wishes-text').value = text;
  $('#edit-error').textContent = '';
  $('#edit-fallback').href = formLink(me.name, text);
  show('edit');
  $('#wishes-text').focus();
});

$('#wishes-text').addEventListener('input', (ev) => {
  $('#edit-fallback').href = formLink(me.name, ev.target.value);
});

$('#edit-cancel').addEventListener('click', () => showMine());

$('#edit-form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  withBusy(ev.target, $('#edit-error'), async () => {
    const text = $('#wishes-text').value.trim();
    if (text.length > 3000) throw new Error('Es demasiado texto. Intenta acortarlo un poco.');
    try {
      await submitWishes(me.name, text);
    } catch {
      throw new Error('No se pudo guardar. Revisa tu internet e inténtalo otra vez.');
    }
    saveState({ pending: { name: me.name, text, at: Date.now() } });
    me.wishes = parseWishLines(text);
    showMine(true);
  });
});

$('#logout').addEventListener('click', () => {
  if (!confirm('¿Seguro que quieres salir? Tendrás que volver a escribir la clave y tu PIN.')) return;
  localStorage.removeItem(STORE_KEY);
  location.replace(location.pathname);
});

// ---------- inicio ----------
(async function start() {
  const linkPass = new URLSearchParams(location.hash.slice(1)).get('clave');
  if (linkPass) history.replaceState(null, '', location.pathname + location.search); // ocultar la clave

  const saved = loadState();
  const pass = linkPass || saved.pass;
  if (pass) {
    try {
      await unlock(pass);
      if (linkPass && linkPass !== saved.pass) saveState({ pass: linkPass, name: null, friend: null });
      const known = byName(loadState().name);
      if (known) { setMe(known); goHome(); } else showWho();
      return;
    } catch (e) {
      const wrongKey = (e.message || '').includes('clave');
      if (!wrongKey) { // problema de internet: no cerrar la sesión
        $('#key-error').textContent = e.message;
        $('#pass').value = pass;
      } else {
        if (!linkPass || linkPass === saved.pass) localStorage.removeItem(STORE_KEY);
        if (linkPass) $('#key-error').textContent = 'El enlace no trae una clave válida. Escríbela a mano.';
      }
    }
  }
  show('key');
})();
