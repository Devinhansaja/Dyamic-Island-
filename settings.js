const api = window.isle;
const $ = (id) => document.getElementById(id);
const all = (sel) => [...document.querySelectorAll(sel)];

let S = {};
const TITLES = {
  general: 'General', media: 'Media', huds: 'HUDs', gaming: 'Gaming', widgets: 'Widgets',
  battery: 'Alerts', clipboard: 'Clipboard & Downloads', groups: 'App Groups', about: 'About',
};

function show(sec) {
  if (!TITLES[sec]) sec = 'general';
  all('.tb').forEach((b) => b.classList.toggle('on', b.dataset.sec === sec));
  all('main section').forEach((s) => s.classList.toggle('on', s.dataset.sec === sec));
  $('title').textContent = TITLES[sec];
  if (sec === 'widgets') setTimeout(() => $('cityInput').focus(), 50);
}
all('.tb').forEach((b) => b.addEventListener('click', () => show(b.dataset.sec)));
api.onSection(show);

// Same rule as the notch: lift near-black accents so switches stay visible.
function visibleAccent(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#5e8bff';
  let [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  const lum = () => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  while (lum() < 0.35) {
    r += (255 - r) * 0.2; g += (255 - g) * 0.2; b += (255 - b) * 0.2;
  }
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}

function fmtRange(el) {
  const v = Number(el.value);
  const f = el.dataset.fmt;
  if (f === 's') return v.toFixed(2).replace(/0$/, '') + 's';
  if (f === '%') return v + '%';
  if (f === 'items') return v + ' items';
  if (f === 'px') return v + ' px';
  if (f === 'min') return v + ' min';
  if (f === 'x') return v.toFixed(1) + '×';
  return String(v);
}

function render() {
  document.documentElement.style.setProperty('--accent', visibleAccent(S.accent));

  all('input.switch[data-key]').forEach((el) => { el.checked = !!S[el.dataset.key]; });
  all('input[type=range][data-key]').forEach((el) => {
    if (el._dragging) return;   // a live slider being dragged: don't pull it back to an older value
    el.value = S[el.dataset.key];
    const out = document.querySelector(`.range-val[data-for="${el.dataset.key}"]`);
    if (out) out.textContent = fmtRange(el);
  });
  all('.seg[data-key]').forEach((seg) => {
    seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.value === S[seg.dataset.key]));
  });
  all('.theme-card').forEach((b) => b.classList.toggle('on', b.dataset.value === (S.theme || 'black')));
  all('.swatch').forEach((b) => b.classList.toggle('on', b.dataset.value.toLowerCase() === String(S.accent).toLowerCase()));
  all('.cswatches[data-key]').forEach((g) => g.querySelectorAll('.cswatch').forEach((b) => {
    b.classList.toggle('on', b.dataset.value.toLowerCase() === String(S[g.dataset.key] || '').toLowerCase());
  }));
  $('customColor').value = /^#[0-9a-f]{6}$/i.test(S.accent) ? S.accent : '#5e8bff';
  if (document.activeElement !== $('cityInput')) $('cityInput').value = S.weatherCity || '';
  all('[data-needs]').forEach((row) => row.classList.toggle('disabled', !S[row.dataset.needs]));
  all('[data-needs-value]').forEach((row) => {
    const [k, v] = row.dataset.needsValue.split('=');
    row.classList.toggle('disabled', S[k] !== v);
  });
}

all('input.switch[data-key]').forEach((el) => el.addEventListener('change', () => api.set(el.dataset.key, el.checked)));
all('input[type=range][data-key]').forEach((el) => {
  let pending = null;
  el.addEventListener('input', () => {
    const out = document.querySelector(`.range-val[data-for="${el.dataset.key}"]`);
    if (out) out.textContent = fmtRange(el);
    // Live sliders (like Glass) update the notch while dragging, a few times a second.
    if (el.dataset.live && !pending) {
      pending = setTimeout(() => { pending = null; api.set(el.dataset.key, Number(el.value)); }, 80);
    }
  });
  el.addEventListener('change', () => api.set(el.dataset.key, Number(el.value)));
  el.addEventListener('pointerdown', () => { el._dragging = true; });
  const done = () => { el._dragging = false; };
  el.addEventListener('pointerup', done);
  el.addEventListener('pointercancel', done);
  el.addEventListener('lostpointercapture', done);
});
all('.seg[data-key]').forEach((seg) => {
  seg.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => api.set(seg.dataset.key, b.dataset.value)));
});
all('.theme-card').forEach((b) => b.addEventListener('click', () => api.set('theme', b.dataset.value)));
all('.swatch').forEach((b) => b.addEventListener('click', () => api.set('accent', b.dataset.value)));
all('.cswatches[data-key]').forEach((g) => g.querySelectorAll('.cswatch').forEach((b) => {
  b.addEventListener('click', () => api.set(g.dataset.key, b.dataset.value));
}));
$('customColor').addEventListener('change', (e) => api.set('accent', e.target.value));

$('cityForm').addEventListener('submit', (e) => {
  e.preventDefault();
  api.set('weatherCity', $('cityInput').value.trim());
  $('cityInput').blur();
});

all('[data-action]').forEach((b) => b.addEventListener('click', () => {
  const a = b.dataset.action;
  if (a === 'clear-clips') api.clips('clear');
  else if (a === 'notif-settings') api.openNotifSettings('privacy');
  else if (a === 'win-dnd') api.openNotifSettings('dnd');
  else if (a === 'pick-dl-dir') api.dlPickDir().then(showDlDir);
  else api.action(a);
}));

function showDlDir() { api.dlDir().then((d) => { $('dlDirText').textContent = d; }); }
showDlDir();

api.onSettings((s) => { S = s; render(); showDlDir(); });

// App groups: one row each (name, where it shows, delete).
function renderGroups(list) {
  const box = $('groupList');
  if (box.contains(document.activeElement) && document.activeElement.tagName === 'INPUT' && document.activeElement.type === 'text') return;   // a name being typed
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  box.replaceChildren(...(list.length ? list : [null]).map((g) => {
    const row = el('div', 'row grow');
    if (!g) { row.append(el('div', 'label', 'No groups yet')); return row; }
    const name = el('input', 'gname'); name.type = 'text'; name.value = g.name; name.maxLength = 40; name.setAttribute('aria-label', 'Group name');
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); });
    name.addEventListener('change', () => { const v = name.value.trim(); name.blur(); if (v) api.groupDo('name', g.id, v); else name.value = g.name; });
    const left = el('div', 'gleft'); left.append(name, el('small', '', `${g.count} ${g.count === 1 ? 'app' : 'apps'}${g.pinned ? ' · pinned' : ''}`));
    const sw = (key, text) => { const l = el('label', 'gsw', text), i = el('input', 'switch'); i.type = 'checkbox'; i.checked = g[key]; i.addEventListener('change', () => api.groupDo('place', g.id, key, i.checked)); l.append(i); return l; };
    const add = el('button', 'btn', 'Add apps'), del = el('button', 'btn danger', 'Delete');
    add.addEventListener('click', () => api.groupDo('add', g.id));
    del.addEventListener('click', () => api.groupDo('delete', g.id));
    row.append(left, sw('desktop', 'Desktop'), sw('taskbar', 'Taskbar'), add, del);
    return row;
  }));
}
api.onGroups(renderGroups);
api.groups().then(renderGroups);
// One click: every profile of a browser as a group on the taskbar.
api.groupBrowsers().then((l) => $('groupBrowsers').replaceChildren(...l.map((b) => {
  const e = document.createElement('button');
  e.className = 'btn'; e.textContent = `Group my ${b.n} ${b.name} profiles`;
  e.addEventListener('click', () => { e.disabled = true; api.groupDo('profiles', b.id); });
  return e;
})));
$('groupNew').addEventListener('click', () => api.groupDo('new'));

// The mute key in use (another app may hold the first choice).
function showMicKey(k) { $('micKeyNow').textContent = k ? `Now: ${k}.` : S.micKey ? 'Both keys are taken by other apps.' : ''; }
api.onMicKey(showMicKey);
api.micKey().then(showMicKey);

// Permission to read FPS: where it stands + one button (Allow / Remove).
function renderFpsAccess(a) {
  const b = $('fpsBtn');
  b.disabled = !!a.busy || !a.known;
  b.textContent = a.account ? 'Remove' : 'Allow';
  b.onclick = () => api.fpsAllow(!a.account);
  $('fpsStatus').textContent = !a.known ? 'Checking…'
    : a.busy ? 'Waiting for Windows…'
    : a.failed ? 'Not changed: Windows was not given permission'
    : a.account && a.now ? 'Allowed'
    : a.account ? 'Almost there: sign out of Windows and back in (or restart)'
    : a.now ? 'Works until you sign out'
    : 'Not allowed yet';
}
api.onFpsAccess(renderFpsAccess);
api.fpsCheck();

// Updates: status line + one button (check, or install when a new version is waiting).
function renderUpdate(u) {
  if (!u) return;
  const st = $('updStatus');
  const btn = $('updBtn');
  btn.disabled = u.state === 'checking' || u.state === 'downloading';
  btn.textContent = u.state === 'available' ? `Install ${u.version}` : 'Check for updates';
  st.textContent =
    u.state === 'checking' ? 'Checking…'
    : u.state === 'available' ? (u.failed ? 'Download failed, try again' : `Version ${u.version} is available (you have ${u.current})`)
    : u.state === 'downloading' ? `Downloading ${u.version}… ${u.pct || 0}%`
    : u.state === 'error' ? 'Could not reach GitHub'
    : u.state === 'none' ? `Isle ${u.current} is up to date`
    : `You have Isle ${u.current}`;
}
let upd = null;
api.onUpdate((u) => { upd = u; renderUpdate(u); });
api.getUpdate().then((u) => { upd = u; renderUpdate(u); });
$('updBtn').addEventListener('click', () => {
  if (upd && upd.state === 'available') api.installUpdate(); else api.checkUpdate();
});

Promise.all([api.getSettings(), api.info()]).then(([s, info]) => {
  S = s;
  render();
  $('ver').textContent = `Version ${info.version} · Electron ${info.electron}`;
  show(location.hash.slice(1) || 'general');
});
