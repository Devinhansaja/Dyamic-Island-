/* App groups: phone-style folders of apps on the desktop and / or the taskbar (see groups.js for
   how they look and move). This is the main-process side: the groups themselves (groups.json next
   to settings.json), one see-through window per screen that needs one, starting apps, icons and
   the taskbar buttons. No groups: no windows and nothing running.

   The window covers the screen's work area but only exists where a tile is (setShape), so the rest
   of the desktop works as always. The helper keeps it right above Windows' desktop, so behind
   every app and still there after Win+D. While a group is open it comes to the front. */
const { app, BrowserWindow, ipcMain, screen, shell, dialog, Menu } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const MAX = 24;
let ctx = null;                     // { helperCmd, settings(), broadcast, exeCmd }
let groups = [];                    // [{ id, name, fx, fy, display: {id,label,w,h}, desktop, taskbar, items: [{ id, name, kind: 'app' | 'file' | 'profile', target }] }]
let startedAt = 0;                  // when something was last started from a group
const wins = new Map();             // display id -> { win, ready, up, icons:Set, openId, hold }
const removed = new Map();          // group id -> the last app taken out (for Undo)
const newId = () => crypto.randomBytes(5).toString('hex');

const dir = (...p) => path.join(app.getPath('userData'), ...p);
const file = () => dir('groups.json');
const keyOf = (it) => crypto.createHash('sha1').update(`${it.kind}|${String(it.target).toLowerCase()}`).digest('hex').slice(0, 20);
const str = (v, n) => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);

/* ---------------------------------------------------------------- storage */
function cleanItem(i) {
  if (!i || !['app', 'file', 'profile'].includes(i.kind) || typeof i.target !== 'string' || !i.target || /[\r\n|"]/.test(i.target)) return null;
  if (i.kind === 'file' && !path.isAbsolute(i.target)) return null;
  if (i.kind === 'profile' && !/^(chrome|edge|brave)\/(Default|Profile \d{1,4})$/.test(i.target)) return null;
  return { id: str(i.id, 20) || newId(), name: str(i.name, 80) || 'App', kind: i.kind, target: i.target };
}
function load() {
  try {
    const list = JSON.parse(fs.readFileSync(file(), 'utf8').replace(/^\uFEFF/, ''));
    groups = (Array.isArray(list) ? list : []).filter((g) => g && /^[0-9a-f]{4,20}$/.test(g.id)).map((g) => ({
      id: g.id, name: str(g.name, 40) || 'Group', fx: num(g.fx), fy: num(g.fy), display: g.display || null,
      desktop: g.desktop !== false, taskbar: !!g.taskbar, items: (g.items || []).map(cleanItem).filter(Boolean).slice(0, MAX),
    }));
  } catch { groups = []; }
}
const num = (v) => (typeof v === 'number' && v >= 0 && v <= 1 ? v : null);
let saveT = null;
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(saveNow, 250);
}
function saveNow() {
  clearTimeout(saveT); saveT = null;
  // Written beside it and swapped in, so a power cut can't leave half a file.
  try { fs.writeFileSync(`${file()}.new`, JSON.stringify(groups, null, 1)); fs.renameSync(`${file()}.new`, file()); } catch { /* ignore */ }
}
function changed() { save(); sync(); ctx.broadcast('groups', list()); }
const find = (id) => groups.find((g) => g.id === id);
const list = () => groups.map((g) => ({ id: g.id, name: g.name, desktop: g.desktop, taskbar: g.taskbar, pinned: pins.has(g.id), count: g.items.length }));

/* ---------------------------------------------------------------- browser profiles
   Each profile of Chrome / Edge / Brave can be in a group like an app of its own. Their names and
   pictures are read from the browser's own list on this PC. */
const BROWSERS = {
  chrome: { name: 'Chrome', id: 'Chrome', data: 'Google\\Chrome\\User Data', exe: 'Google\\Chrome\\Application\\chrome.exe' },
  edge: { name: 'Edge', id: 'MSEdge', data: 'Microsoft\\Edge\\User Data', exe: 'Microsoft\\Edge\\Application\\msedge.exe' },
  brave: { name: 'Brave', id: 'Brave', data: 'BraveSoftware\\Brave-Browser\\User Data', exe: 'BraveSoftware\\Brave-Browser\\Application\\brave.exe' },
};
const browserExe = (b) => [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean).map((d) => path.join(d, BROWSERS[b].exe)).find((p) => fs.existsSync(p)) || '';
const pictures = new Map();         // "chrome/Profile 1" -> picture file ('' = none)
function profiles(b) {
  try {
    const root = path.join(process.env.LOCALAPPDATA, BROWSERS[b].data);
    const p = JSON.parse(fs.readFileSync(path.join(root, 'Local State'), 'utf8')).profile, all = p.info_cache || {};
    const order = [...new Set([...(p.profiles_order || []), ...Object.keys(all)])].filter((k) => all[k] && !all[k].is_ephemeral && /^(Default|Profile \d{1,4})$/.test(k));
    if (!browserExe(b)) return [];
    const used = new Map();
    return order.map((k) => {
      // Two profiles with the same name: "Name", "Name 2".
      const base = str(all[k].name, 60) || k, n = (used.get(base) || 0) + 1;
      used.set(base, n);
      const pic = all[k].gaia_picture_file_name ? path.join(root, k, path.basename(all[k].gaia_picture_file_name)) : '';
      pictures.set(`${b}/${k}`, pic && fs.existsSync(pic) ? pic : '');
      return { kind: 'profile', target: `${b}/${k}`, name: n > 1 ? `${base} ${n}` : base };
    });
  } catch { return []; }
}
const profileApps = () => Object.keys(BROWSERS).flatMap((b) => { const l = profiles(b); return l.length > 1 ? l.map((p) => ({ ...p, label: `${p.name} (${BROWSERS[b].name} profile)`, key: keyOf(p) })) : []; });
// Its picture with the browser's logo in the corner (put together by the page).
function profileIcon(it) {
  const [b] = it.target.split('/'), exe = browserExe(b);
  if (!pictures.has(it.target)) profiles(b);
  const badge = exe ? iconUrl({ kind: 'file', target: exe, name: b }) : '';
  if (badge === null) return null;       // (being read; sent again when it is here)
  let pic = '';
  try { const f = pictures.get(it.target); if (f) pic = `data:image/png;base64,${fs.readFileSync(f).toString('base64')}`; } catch { /* a letter instead */ }
  return { pic, badge, name: it.name };
}
// A window of that profile that is already open comes to the front; otherwise the browser starts it.
let focusing = null;
function startProfile(it) {
  const [b, d] = it.target.split('/'), exe = browserExe(b);
  if (!exe) { dialog.showMessageBox({ type: 'warning', title: 'Isle', message: `${BROWSERS[b].name} isn't installed any more` }); return; }
  const run = () => { focusing = null; spawn(exe, [`--profile-directory=${d}`], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); };
  if (focusing) clearTimeout(focusing.t);
  focusing = { run, t: setTimeout(run, 1200) };
  ctx.helperCmd(`groupfocus ${BROWSERS[b].id}${d === 'Default' ? '' : `.UserData.${d.replace(/ /g, '')}`}`);
}

/* ---------------------------------------------------------------- windows */
const displayInfo = (d) => ({ id: d.id, label: d.label || '', w: d.bounds.width, h: d.bounds.height });
function displayFor(g) {
  const all = screen.getAllDisplays(), want = g.display;
  if (want) {
    const hit = all.find((d) => d.id === want.id) || all.find((d) => want.label && d.label === want.label && d.bounds.width === want.w);
    if (hit) return hit;
  }
  return screen.getPrimaryDisplay();      // its screen isn't connected: here until it is back
}
function sync() {
  const need = new Map();
  for (const g of groups) if (g.desktop) { const d = displayFor(g); need.set(d.id, d); }
  // A group that is only on the taskbar needs a window when it is opened, and once to draw its button.
  if (groups.filter((g) => g.taskbar && !hasPicture(g)).length && !need.size && !wins.size) createWin(screen.getPrimaryDisplay(), true);
  for (const [id, e] of wins) { if (need.has(id)) e.extra = false; else if (!e.extra) { e.extra = true; restSoon(e, 0); } }
  for (const d of need.values()) if (!wins.has(d.id)) createWin(d);
  for (const e of wins.values()) sendState(e);
  syncTasks();
  if (groups.length) watchWallpaper();
}
function createWin(d, extra) {
  const a = d.workArea;
  const win = new BrowserWindow({
    x: a.x, y: a.y, width: a.width, height: a.height,
    type: 'toolbar',                 // not in Alt+Tab
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, focusable: false, show: false, title: 'Isle Groups',
    webPreferences: { preload: path.join(__dirname, 'groups-preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false },
  });
  const e = { id: d.id, win, ready: false, up: false, icons: new Set(), openId: '', hold: false, fromBar: 0, extra: !!extra, queue: [] };
  wins.set(d.id, e);
  if (extra) restSoon(e);
  fit(e, d);
  win.setShape([{ x: 0, y: 0, width: 1, height: 1 }]);
  win.loadFile('groups.html');
  win.webContents.on('will-navigate', (ev) => ev.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('render-process-gone', () => setTimeout(() => { if (!win.isDestroyed()) { e.ready = false; e.icons.clear(); lower(e); win.reload(); } }, 1000));
  win.on('blur', () => { if (e.up && !e.hold && Date.now() - e.fromBar > 500) { e.blurAt = Date.now(); e.blurId = e.openId; send(e, 'close'); } });
  // (Explorer restarting takes its windows with it.)
  win.on('closed', () => { if (wins.get(e.id) === e) { wins.delete(e.id); if (!quitting) syncSoon(1500); } });
  return e;
}
// A window without a group on its desktop goes when it hasn't been used for a while: the page and its
// glass take about 90 MB. The next click makes a new one.
const REST = 3 * 60 * 1000;
function restSoon(e, ms = REST) {
  clearTimeout(e.rest);
  e.rest = setTimeout(() => {
    if (e.win.isDestroyed() || groups.some((g) => g.desktop && displayFor(g).id === e.id)) return;
    if (e.up || e.want || e.hold || e.giving || e.asked || e.queue.length) { restSoon(e); return; }
    // (An app without an icon keeps its letter: the picture is as good as it gets.)
    for (const g of groups) if (drawnNow.has(`${g.id} ${picSig(g)}`)) remember(g);
    if (wins.get(e.id) === e) wins.delete(e.id);
    e.win.destroy();
  }, ms);
}
function fit(e, d) {
  const a = d.workArea;
  for (let i = 0; i < 2; i++) {      // (moving to a screen with another scaling can need it twice)
    const b = e.win.getBounds();
    if (b.x !== a.x || b.y !== a.y || b.width !== a.width || b.height !== a.height) e.win.setBounds(a);
  }
}
const send = (e, ch, data) => { if (!e.win.isDestroyed()) e.win.webContents.send(`groups:${ch}`, data); };
const entryOf = (ev) => [...wins.values()].find((e) => !e.win.isDestroyed() && e.win.webContents === ev.sender);

function lower(e) {
  if (e.win.isDestroyed()) return;
  const was = e.up;
  e.up = e.want = e.free = false; e.openId = '';
  if (!e.hwnd) return;
  if (!was) { ctx.helperCmd(`desklow ${e.hwnd}`); return; }
  // First the app that was in front gets the keyboard back (unless something from the group is
  // just starting, or another app was clicked). Only then does the window go back: if it had the
  // keyboard while it is put behind, Windows would give it to just any window.
  // (Not win.blur(): that hands it to whatever window is next, such as the notch.)
  e.giving = true;
  if (Date.now() - startedAt < 2500) gave(e);
  else { ctx.helperCmd(`groupgive ${e.hwnd}`); setTimeout(() => gave(e), 400); }
}
function gave(e) {
  if (!e.giving) return;
  e.giving = false;
  if (e.up || e.want || e.win.isDestroyed()) return;      // opened again in the meantime
  e.win.setAlwaysOnTop(false);
  e.win.setFocusable(false);
  ctx.helperCmd(`desklow ${e.hwnd}`);
  if (e.extra) restSoon(e);
}
// The helper keeps the window at the desktop: tell it before the window comes forward.
function askFree(e) {
  if (e.free || e.asked) return;
  e.asked = true;
  ctx.helperCmd(`deskup ${e.hwnd}`);
  setTimeout(() => freed(e), 400);     // (a helper busy or restarting: come forward anyway)
}
function freed(e) {
  if (!e.asked) return;
  e.asked = false; e.free = true;
  if (e.want && !e.up && !e.win.isDestroyed()) raise(e);
}
function raise(e) {
  e.want = true;
  if (!e.free) { askFree(e); return; }
  e.up = true;
  e.win.setFocusable(true);
  e.win.setSkipTaskbar(true);
  e.win.setAlwaysOnTop(true, 'pop-up-menu');
  e.win.moveTop();
  e.win.focus();
  // Windows can refuse the keyboard to a program it thinks is in the background, and Electron
  // believes it has it all the same: the helper (its button was clicked) looks and hands it over.
  if (e.hwnd) ctx.helperCmd(`groupfront ${e.hwnd}`);
}

const pub = (g) => ({ id: g.id, name: g.name, fx: g.fx, fy: g.fy, items: g.items.map((i) => ({ id: i.id, name: i.name, key: keyOf(i) })) });
function sendState(e) {
  if (!e.ready || e.win.isDestroyed()) return;
  const s = ctx.settings();
  const mine = groups.filter((g) => g.desktop && displayFor(g).id === e.id);
  const first = [...wins.values()].find((x) => x.ready) === e;      // one page draws the taskbar pictures
  sendIcons(e, groups.flatMap((g) => g.items));
  send(e, 'state', { groups: mine.map(pub), all: groups.map(pub), tasks: first ? groups.filter((g) => g.taskbar).map(pub) : [], size: s.groupSize, glass: s.groupGlass, names: s.groupNames !== false });
}

/* ---------------------------------------------------------------- icons
   Read by the helper (large, with transparency) and kept as files, one per app. */
const icons = new Map();            // key -> data URL
const waiting = new Map();          // key -> item
const asking = new Map();         // key -> its time-out (a few at a time: the helper has other work too)
const iconFile = (key) => dir('group-icons', `${key}.png`);
function iconUrl(it) {
  const key = keyOf(it);
  if (it.kind === 'profile') return profileIcon(it);
  if (icons.has(key)) return icons.get(key);
  try { const u = `data:image/png;base64,${fs.readFileSync(iconFile(key)).toString('base64')}`; icons.set(key, u); return u; } catch { /* not yet */ }
  if (!waiting.has(key)) { waiting.set(key, it); nextIcon(); }
  return null;
}
function nextIcon() {
  for (const [key, it] of waiting) {
    if (asking.size >= 6) return;
    if (asking.has(key)) continue;
    asking.set(key, setTimeout(() => gotIcon(key, null), 8000));
    // (Start menu entries that are a plain path have only a blank icon there; the file has the real one.)
    const from = it.kind === 'file' ? [it.target] : [...(path.isAbsolute(it.target) ? [it.target] : []), `shell:AppsFolder\\${it.target}`];
    ctx.helperCmd(`dockicon g-${key} ${from.join('|')}`);
  }
}
function gotIcon(key, url) {
  clearTimeout(asking.get(key)); asking.delete(key);
  waiting.delete(key);
  if (url) {
    icons.set(key, url);
    try { fs.mkdirSync(dir('group-icons'), { recursive: true }); fs.writeFileSync(iconFile(key), Buffer.from(url.split(',')[1], 'base64')); } catch { /* ignore */ }
    for (const e of wins.values()) if (e.ready) { e.icons.add(key); send(e, 'icons', { [key]: url }); sendIcons(e, [...groups.flatMap((g) => g.items), ...(e.picked ? apps || [] : [])].filter((i) => i.kind === 'profile')); }
  }
  setImmediate(nextIcon);
}
function sendIcons(e, items) {
  const map = {};
  for (const it of items) { const k = keyOf(it); if (e.icons.has(k)) continue; const u = iconUrl(it); if (u) { map[k] = u; e.icons.add(k); } }
  if (Object.keys(map).length) send(e, 'icons', map);
}

/* ---------------------------------------------------------------- the list of apps */
let apps = null, appsAt = 0, appsBusy = null;
function readApps() {
  if (appsBusy) return appsBusy;
  appsBusy = ctx.runScript('apps.ps1').then((r) => {
    appsBusy = null;
    if (r && Array.isArray(r.apps) && r.apps.length) {
      apps = profileApps().concat(r.apps.map((a) => cleanItem({ kind: 'app', target: a.id, name: a.name })).filter(Boolean).map(({ kind, target, name }) => ({ kind, target, name, key: keyOf({ kind, target }) })));
      appsAt = Date.now();
    }
    return apps;
  });
  return appsBusy;
}
ipcMain.handle('groups:apps', async (ev) => {
  const e = entryOf(ev);
  if (!e) return null;
  const had = apps;
  e.picked = true;
  const fresh = Date.now() - appsAt < 60000 ? Promise.resolve(apps) : readApps();
  if (!had) await fresh; else fresh.then((a) => { if (a && a !== had) { send(e, 'apps', a); sendIcons(e, a); } });
  setTimeout(() => sendIcons(e, apps || []), 60);
  return apps || [];
});

/* ---------------------------------------------------------------- wallpaper (what the glass bends) */
let wall = null, watching = false, wallT = null;
function watchWallpaper() {
  if (watching) return;
  watching = true;
  const themes = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Themes');
  try { fs.watch(themes, () => askWallpaper(900)).on('error', () => {}); } catch { /* ignore */ }
}
function askWallpaper(ms = 0) { clearTimeout(wallT); wallT = setTimeout(() => { if (groups.length) ctx.helperCmd('wallpaper'); }, ms); }
async function sendWallpaper(e) {
  if (!wall || !e.ready || e.win.isDestroyed()) return;
  const d = screen.getAllDisplays().find((x) => x.id === e.id);
  if (!d) return;
  const real = screen.dipToScreenRect(null, d.bounds);
  const mon = wall.mons.find((m) => Math.abs(m.l - real.x) < 4 && Math.abs(m.t - real.y) < 4) || wall.mons[0] || {};
  const themed = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Themes', 'TranscodedWallpaper');
  let data = null;
  // (a picture format the page can't read, or a file that is gone: Windows' own copy of it)
  for (const p of [/\.(jpe?g|png|bmp|webp|gif|avif)$/i.test(mon.path || '') ? mon.path : '', mon.path ? themed : '']) {
    if (!p) continue;
    try { data = await fs.promises.readFile(p); break; } catch { /* the next one */ }
  }
  const all = screen.getAllDisplays().map((x) => x.bounds);
  const l = Math.min(...all.map((b) => b.x)), t = Math.min(...all.map((b) => b.y));
  const r = Math.max(...all.map((b) => b.x + b.width)), b = Math.max(...all.map((x) => x.y + x.height));
  send(e, 'wallpaper', {
    data, style: wall.pos, color: wall.color, scale: d.scaleFactor, mw: d.bounds.width, mh: d.bounds.height,
    ox: d.workArea.x - d.bounds.x, oy: d.workArea.y - d.bounds.y,
    span: { x: l - d.bounds.x, y: t - d.bounds.y, w: r - l, h: b - t },
  });
}

/* ---------------------------------------------------------------- taskbar buttons */
const taskFiles = new Map();        // group id -> .ico
// Which picture belongs to which apps is remembered, so it needn't be drawn again at every start.
let drawn = null;                   // group id -> { sig, name }
const drawnNow = new Set();         // drawn since Isle started (maybe with an app's icon missing)
const drawnFile = () => path.join(dir('group-icons'), 'drawn.json');
const picSig = (g) => crypto.createHash('sha1').update(JSON.stringify(g.items.slice(0, 4).map((i) => [keyOf(i), i.name]))).digest('hex');
function remember(g) {
  hasPicture(g);                    // (reads what is there)
  const sig = picSig(g), name = path.basename(taskFiles.get(g.id) || '');
  if (!name || (drawn[g.id] && drawn[g.id].sig === sig && drawn[g.id].name === name)) return;
  drawn[g.id] = { sig, name };
  try { fs.writeFileSync(drawnFile(), JSON.stringify(drawn)); } catch { /* drawn again next time */ }
}
function hasPicture(g) {
  if (!drawn) { try { drawn = JSON.parse(fs.readFileSync(drawnFile(), 'utf8')) || {}; } catch { drawn = {}; } }
  const sig = picSig(g), d = drawn[g.id];
  if (drawnNow.has(`${g.id} ${sig}`)) return true;
  if (!d || d.sig !== sig || !/^[\w-]+\.ico$/.test(d.name)) return false;
  const f = path.join(dir('group-icons'), d.name);
  if (!fs.existsSync(f)) return false;
  if (!taskFiles.has(g.id)) taskFiles.set(g.id, f);
  return true;
}
// A group whose button was pinned ("Pin to taskbar") needs no window for it: Windows then shows it
// like any pinned app that isn't running (no mark under it, no "End task", not in Alt+Tab).
// Which ones are pinned comes from the helper (Windows' own list, each time it changes); programs
// can't pin by themselves. A pin is a shortcut somewhere in this folder.
const pinDir = () => path.join(app.getPath('appData'), 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned');
let pins = new Map(), pinsKnown = false, pinT = null;     // group id -> { file, icon }
function pinShortcut(id) {
  const all = [];
  const look = (d, deeper) => { try { for (const f of fs.readdirSync(d, { withFileTypes: true })) { if (f.isDirectory()) { if (deeper) look(path.join(d, f.name), false); } else if (/\.lnk$/i.test(f.name)) all.push(path.join(d, f.name)); } } catch { /* not there */ } };
  look(path.join(pinDir(), 'ImplicitAppShortcuts'), true); look(path.join(pinDir(), 'TaskBar'), false);
  for (const file of all) {
    try { const l = shell.readShortcutLink(file); if ((l.args || '').includes(`--group=${id}`) && l.target.toLowerCase() === process.execPath.toLowerCase()) return { file, icon: l.icon || '' }; } catch { /* not a normal shortcut */ }
  }
  return { file: '', icon: '' };
}
function gotPins(ids) {
  const was = [...pins.keys()].sort().join(), first = !pinsKnown;
  pins = new Map(ids.filter(find).map((id) => [id, pinShortcut(id)]));
  pinsKnown = true;
  // Pinned again although it was switched off here: it is on the taskbar, so say so.
  for (const id of pins.keys()) { const g = find(id); if (!g.taskbar) { g.taskbar = true; save(); } pinPicture(id); }
  if (!first && was === [...pins.keys()].sort().join()) return;
  syncTasks();
  ctx.broadcast('groups', list());
}
// The pinned button keeps its own picture: give it the new one when the apps in the group change.
function pinPicture(id) {
  const p = pins.get(id), ico = taskFiles.get(id);
  if (!p || !p.file || !ico || p.icon.toLowerCase() === ico.toLowerCase()) return;
  try {
    const l = shell.readShortcutLink(p.file);
    if (shell.writeShortcutLink(p.file, 'update', { target: l.target, args: l.args, icon: ico, iconIndex: 0 })) {
      p.icon = ico;
      // The taskbar only looks at a pin's picture again when a window of it comes and goes.
      sendTask(find(id)); clearTimeout(pinT); pinT = setTimeout(syncTasks, 2500);
    }
  } catch { /* keeps the old one */ }
}
function unpin(id) {
  const p = pins.get(id);
  if (p && p.file) ctx.helperCmd(`unpin ${p.file}`);
}
function syncTasks() {
  if (!pinsKnown) { ctx.helperCmd('pinwatch'); return; }      // (its answer comes back here)
  const on = groups.filter((g) => g.taskbar && !pins.has(g.id));
  ctx.helperCmd(`groupkeep ${on.map((g) => g.id).join(',') || '-'}`);
  for (const g of on) if (taskFiles.has(g.id)) sendTask(g);
}
function sendTask(g) {
  const info = { id: g.id, name: g.name, icon: taskFiles.get(g.id), run: `${ctx.exeCmd} --group=${g.id}` };
  ctx.helperCmd(`grouptask ${Buffer.from(JSON.stringify(info), 'utf8').toString('base64')}`);
}
function writeIco(pngs) {
  const sizes = [16, 24, 32, 48, 64, 256], head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let at = head.length;
  pngs.forEach((p, i) => { const o = 6 + 16 * i; head[o] = head[o + 1] = sizes[i] % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(p.length, o + 8); head.writeUInt32LE(at, o + 12); at += p.length; });
  return Buffer.concat([head, ...pngs]);
}
ipcMain.on('groups:taskicon', (ev, id, pngs, full) => {
  const g = find(id);
  if (!entryOf(ev) || !g || !Array.isArray(pngs) || pngs.length !== 6) return;
  try {
    const ico = writeIco(pngs.map((p) => Buffer.from(String(p), 'base64')));
    // A new name for each picture, and the last few files stay: if Windows finds the file missing
    // just once, the group's button is blank from then on. (Pinned copies use the file as well.)
    const pic = `${id}-${crypto.createHash('sha1').update(ico).digest('hex').slice(0, 8)}`;
    const d = dir('group-icons');
    fs.mkdirSync(d, { recursive: true });
    const old = fs.readdirSync(d).filter((f) => f.startsWith(`${id}-`)).map((f) => ({ f, t: fs.statSync(path.join(d, f)).mtimeMs })).sort((a, b) => b.t - a.t).map((x) => x.f);
    let name = old.find((f) => f.startsWith(`${pic}-`));
    if (!name) { name = `${pic}-${crypto.randomBytes(3).toString('hex')}.ico`; fs.writeFileSync(path.join(d, name), ico); }
    const pinned = path.basename((pins.get(id) || {}).icon || '');
    for (const f of old.filter((x) => x !== name && x !== pinned).slice(5)) fs.rm(path.join(d, f), { force: true }, () => {});
    taskFiles.set(id, path.join(d, name));
    const sig = picSig(g);
    drawnNow.add(`${id} ${sig}`);
    if (full) remember(g);
    if (pins.has(id)) pinPicture(id); else if (g.taskbar && pinsKnown) sendTask(g);
  } catch { /* ignore */ }
});

// A click on a group's taskbar button (or its pinned copy): open it right above the button.
function openFromTaskbar(id, fromPin) {
  const g = find(id);
  if (!g) { if (fromPin) ctx.openSettings('groups'); return; }      // (a pin of a group that was deleted)
  const p = screen.getCursorScreenPoint();
  let d = screen.getDisplayNearestPoint(p), from = null;
  const a = d.workArea, inBar = p.x < a.x || p.x >= a.x + a.width || p.y < a.y || p.y >= a.y + a.height;
  if (inBar) from = { x: Math.min(a.width - 30, Math.max(30, p.x - a.x)), y: a.height };
  else { d = screen.getPrimaryDisplay(); from = { x: d.workArea.width / 2, y: d.workArea.height }; }   // (keyboard: Win+number, Alt+Tab)
  let e = wins.get(d.id);
  // The click on the button already closed it by taking the focus: that was the point.
  if (e && e.blurId === id && Date.now() - e.blurAt < (fromPin ? 900 : 500)) { e.blurId = ''; return; }     // (a pin starts Isle.exe first)
  if (!e) e = createWin(d, true);
  openIn(e, { id, from, pick: !g.items.length });
}
function openIn(e, opt) {
  if (e.extra) restSoon(e);
  if (!e.ready) { e.queue.push(opt); return; }
  e.openId = opt.id;
  if (opt.from) e.fromBar = Date.now();
  send(e, 'open', opt);
}
function openGroup(id, opt = {}) {
  const g = find(id);
  if (!g) return;
  if (!g.desktop) { const d = screen.getPrimaryDisplay(), e = wins.get(d.id) || createWin(d, true); openIn(e, { id, from: { x: d.workArea.width / 2, y: d.workArea.height }, ...opt }); return; }
  const e = wins.get(displayFor(g).id);
  if (e) openIn(e, { id, ...opt });
}

/* ---------------------------------------------------------------- from the pages */
const inWin = (fn) => (ev, ...a) => { const e = entryOf(ev); if (e) fn(e, ...a); };
const withGroup = (fn) => inWin((e, id, ...a) => { const g = find(id); if (g) fn(e, g, ...a); });

ipcMain.on('groups:ready', inWin((e) => {
  e.ready = true; e.icons.clear();
  sendState(e);
  if (wall) sendWallpaper(e); else askWallpaper();
  if (!e.placed) { e.win.setShape(NOTHING); setTimeout(() => placed(e), 15000); }      // (no helper: show them anyway)
  e.win.showInactive();
  const h = e.win.getNativeWindowHandle();
  e.hwnd = h.length >= 8 ? h.readBigUInt64LE(0).toString() : String(h.readUInt32LE(0));
  ctx.helperCmd(`deskwin ${e.hwnd}`);
  for (const o of e.queue.splice(0)) setTimeout(() => openIn(e, o), 250);
}));
const NOTHING = [{ x: 0, y: 0, width: 1, height: 1 }];
// A new window comes up in front of the apps: nothing of it shows until the helper has put it back.
function placed(e) {
  if (e.placed || e.win.isDestroyed()) return;
  e.placed = true;
  if (e.shape) e.win.setShape(e.shape);
}
ipcMain.on('groups:layer', inWin((e, l) => {
  if (!l || e.win.isDestroyed()) return;
  const b = e.win.getBounds();
  const rects = Array.isArray(l.rects) ? l.rects.map((r) => ({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) })).filter((r) => r.width > 0 && r.height > 0 && [r.x, r.y].every(Number.isFinite)) : null;
  if (l.soon) askFree(e);
  if (l.up && !e.up) raise(e);
  e.shape = rects ? (rects.length ? rects : NOTHING) : [{ x: 0, y: 0, width: b.width, height: b.height }];
  if (e.placed || l.up) e.win.setShape(e.shape);
  if (!l.up && rects && (e.up || e.free || e.asked || e.want)) { e.asked = false; lower(e); }
}));
ipcMain.on('groups:launch', withGroup((e, g, itemId) => {
  const it = g.items.find((i) => i.id === itemId);
  if (it) start(it);
}));
function start(it) {
  startedAt = Date.now();
  if (it.kind === 'profile') { startProfile(it); return; }
  if (it.kind === 'app') { spawn('explorer.exe', [`shell:AppsFolder\\${it.target}`], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); return; }
  shell.openPath(it.target).then((err) => {
    if (err) dialog.showMessageBox({ type: 'warning', title: 'Isle', message: `${it.name} can't be opened`, detail: fs.existsSync(it.target) ? err : 'It was moved or deleted. Take it out of the group and add it again.' });
  });
}
ipcMain.on('groups:move', withGroup((e, g, fx, fy, off) => {
  const here = screen.getAllDisplays().find((d) => d.id === e.id);
  let d = here;
  if (off) {
    const p = screen.getCursorScreenPoint(), to = screen.getDisplayNearestPoint(p);
    if (to.id !== e.id) { d = to; fx = (p.x - to.workArea.x) / to.workArea.width; fy = (p.y - to.workArea.y) / to.workArea.height; }
  }
  g.fx = Math.min(1, Math.max(0, Number(fx) || 0)); g.fy = Math.min(1, Math.max(0, Number(fy) || 0));
  // (A tile that is only here because its own screen is away keeps that screen.)
  if (d && (off || !g.display || displayFor(g).id !== e.id)) g.display = displayInfo(d);
  save();
  if (off) sync();
}));
ipcMain.on('groups:rename', withGroup((e, g, name) => { g.name = str(name, 40) || g.name; changed(); }));
ipcMain.on('groups:order', withGroup((e, g, ids) => {
  if (!Array.isArray(ids)) return;
  g.items.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  changed();
}));
function addItem(g, it) {
  it = cleanItem({ ...it, id: '' });
  if (!it || g.items.length >= MAX || g.items.some((i) => keyOf(i) === keyOf(it))) return false;
  g.items.push(it);
  return true;
}
ipcMain.on('groups:add', withGroup((e, g, it) => { if (it && it.kind !== 'file' && addItem(g, it)) changed(); }));
ipcMain.on('groups:remove', withGroup((e, g, itemId) => takeOut(g, itemId)));
function takeOut(g, itemId) {
  const i = g.items.findIndex((x) => x.id === itemId);
  if (i < 0) return;
  removed.set(g.id, { i, item: g.items[i] });
  g.items.splice(i, 1);
  changed();
}
ipcMain.on('groups:undo', withGroup((e, g) => {
  const r = removed.get(g.id);
  removed.delete(g.id);
  if (r && g.items.length < MAX) { g.items.splice(r.i, 0, r.item); changed(); }
}));

// Files and shortcuts. A shortcut is copied: the group keeps working when the one on the desktop
// is deleted, and nothing on the desktop is changed.
function addFiles(g, paths) {
  let n = 0;
  for (const p of (Array.isArray(paths) ? paths : []).slice(0, MAX)) {
    if (typeof p !== 'string' || !path.isAbsolute(p) || !fs.existsSync(p)) continue;
    let target = p;
    const ext = path.extname(p).toLowerCase();
    if (ext === '.lnk' || ext === '.url') {
      try {
        const data = fs.readFileSync(p);
        fs.mkdirSync(dir('group-links'), { recursive: true });
        target = dir('group-links', `${crypto.createHash('sha1').update(data).digest('hex').slice(0, 12)}-${path.basename(p)}`);
        fs.writeFileSync(target, data);
      } catch { target = p; }
    }
    const name = ['.lnk', '.url', '.exe'].includes(ext) ? path.basename(p, path.extname(p)).replace(/ - Shortcut$/, '') : path.basename(p);
    if (addItem(g, { kind: 'file', target, name: name || p })) n++;
  }
  if (n) changed();
}
ipcMain.on('groups:drop', withGroup((e, g, paths) => addFiles(g, paths)));
ipcMain.on('groups:browse', withGroup(async (e, g) => {
  e.hold = true;
  const r = await dialog.showOpenDialog(e.win, { title: `Add to ${g.name}`, buttonLabel: 'Add', properties: ['openFile', 'multiSelections', 'dontAddToRecent'], filters: [{ name: 'Apps and shortcuts', extensions: ['exe', 'lnk', 'url', 'bat', 'cmd'] }, { name: 'All files', extensions: ['*'] }] });
  e.hold = false;
  if (!r.canceled) addFiles(g, r.filePaths);
  if (e.up && !e.win.isDestroyed()) e.win.focus();
}));

ipcMain.on('groups:menu', withGroup((e, g, itemId) => {
  const it = g.items.find((i) => i.id === itemId);
  const items = it ? [
    { label: `Open ${it.name}`.replace(/&/g, '&&'), click: () => { start(it); if (e.up) send(e, 'close'); } },
    { label: 'Take out of the group', click: () => takeOut(g, it.id) },
    { type: 'separator' },
  ] : [];
  Menu.buildFromTemplate([
    ...items,
    ...(e.up ? [] : [{ label: 'Open group', click: () => openIn(e, { id: g.id }) }]),
    { label: 'Add apps…', enabled: g.items.length < MAX, click: () => openIn(e, { id: g.id, pick: true }) },
    { label: 'Rename…', click: () => openIn(e, { id: g.id, rename: true }) },
    { type: 'separator' },
    { label: 'Show on the desktop', type: 'checkbox', checked: g.desktop, click: () => place(g.id, 'desktop', !g.desktop) },
    { label: 'Show on the taskbar', type: 'checkbox', checked: g.taskbar, click: () => place(g.id, 'taskbar', !g.taskbar) },
    { type: 'separator' },
    { label: 'New group', click: () => create({ near: e.id }) },
    { label: 'Group settings…', click: () => ctx.openSettings('groups') },
    { label: 'Delete group…', click: () => askDelete(g.id) },
  ]).popup({ window: e.win });
}));

/* ---------------------------------------------------------------- groups */
function create({ near } = {}) {
  const d = screen.getAllDisplays().find((x) => x.id === near) || screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  let name = 'New Group', n = 2;
  while (groups.some((g) => g.name === name)) name = `New Group ${n++}`;
  const g = { id: newId(), name, fx: null, fy: null, display: displayInfo(d), desktop: true, taskbar: false, items: [] };
  groups.push(g);
  changed();
  setTimeout(() => openGroup(g.id, { pick: true }), 120);
  return g.id;
}
function place(id, where, on) {
  const g = find(id);
  if (!g || !['desktop', 'taskbar'].includes(where)) return;
  g[where] = !!on;
  if (where === 'taskbar' && !on) unpin(id);
  // A group is always somewhere.
  if (!g.desktop && !g.taskbar) g[where === 'desktop' ? 'taskbar' : 'desktop'] = true;
  changed();
}
async function askDelete(id, parent) {
  const g = find(id);
  if (!g) return;
  const o = { type: 'question', title: 'Isle', message: `Delete the group “${g.name}”?`, detail: 'The apps themselves stay on this PC.', buttons: ['Delete', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true };
  const r = await (parent ? dialog.showMessageBox(parent, o) : dialog.showMessageBox(o));
  if (r.response !== 0) return;
  unpin(id);
  groups = groups.filter((x) => x.id !== id);
  taskFiles.delete(id); removed.delete(id);
  changed();
}
// All profiles of one browser as a group, on the taskbar.
function createProfiles(b) {
  const items = BROWSERS[b] ? profiles(b).map(cleanItem).filter(Boolean).slice(0, MAX) : [];
  if (!items.length) return;
  groups.push({ id: newId(), name: BROWSERS[b].name, fx: null, fy: null, display: displayInfo(screen.getPrimaryDisplay()), desktop: false, taskbar: true, items });
  changed();
}
ipcMain.handle('groups:browsers', () => Object.keys(BROWSERS).map((b) => ({ id: b, name: BROWSERS[b].name, n: profiles(b).length })).filter((b) => b.n > 1));
ipcMain.handle('groups:list', () => list());
ipcMain.on('groups:do', (ev, what, id, a, b) => {
  if (what === 'new') create();
  else if (what === 'profiles') createProfiles(id);
  else if (what === 'open') openGroup(id);
  else if (what === 'add') openGroup(id, { pick: true });
  else if (what === 'place') place(id, a, b);
  else if (what === 'name') { const g = find(id); if (g) { g.name = str(a, 40) || g.name; changed(); } }
  else if (what === 'delete') askDelete(id, BrowserWindow.fromWebContents(ev.sender));
});

/* ---------------------------------------------------------------- wiring */
let quitting = false, syncT = null;
function syncSoon(ms = 900) {
  clearTimeout(syncT);
  syncT = setTimeout(() => {
    if (quitting) return;
    const all = screen.getAllDisplays();
    for (const [id, e] of wins) { const d = all.find((x) => x.id === id); if (d && !e.win.isDestroyed()) fit(e, d); else { wins.delete(id); if (!e.win.isDestroyed()) e.win.destroy(); } }
    sync();
    for (const e of wins.values()) sendWallpaper(e);
  }, ms);
}
function init(c) {
  ctx = c;
  load();
  for (const ev of ['display-metrics-changed', 'display-added', 'display-removed']) screen.on(ev, () => { if (groups.length) syncSoon(); });
  if (groups.length) sync();
}
// The helper has (re)started: it knows nothing yet.
function helperStarted() {
  for (const x of asking.values()) clearTimeout(x);
  asking.clear();
  if (!ctx || !groups.length) return;
  for (const e of wins.values()) if (e.hwnd) ctx.helperCmd(`deskwin ${e.hwnd}`);
  if (!wall) askWallpaper();
  pinsKnown = false;
  syncTasks();
  nextIcon();
}
function onHelper(msg) {
  if (msg.t === 'dockicon' && String(msg.id).startsWith('g-')) { gotIcon(String(msg.id).slice(2), msg.url || null); return true; }
  if (msg.t === 'groupfocus') { if (focusing) { clearTimeout(focusing.t); if (msg.ok) focusing = null; else focusing.run(); } return true; }
  if (msg.t === 'desklow') { for (const e of wins.values()) if (e.hwnd === String(msg.id)) send(e, 'lowered'); return true; }
  if (msg.t === 'deskwin') { for (const e of wins.values()) if (e.hwnd === String(msg.id)) placed(e); return true; }
  if (msg.t === 'groupgive') { for (const e of wins.values()) if (e.hwnd === String(msg.id)) gave(e); return true; }
  if (msg.t === 'deskup') { for (const e of wins.values()) if (e.hwnd === String(msg.id)) freed(e); return true; }
  if (msg.t === 'wallpaper') { wall = { pos: msg.pos, color: msg.color, mons: msg.mons || [] }; for (const e of wins.values()) sendWallpaper(e); return true; }
  if (msg.t === 'grouptask') { 
    if (msg.do === 'open') openFromTaskbar(msg.id);
    else if (msg.do === 'active') { for (const e of wins.values()) if (e.openId === msg.id && Date.now() - e.fromBar < 500) for (const ms of [0, 60, 160]) setTimeout(() => { if (e.up && !e.win.isDestroyed() && !e.win.isFocused()) e.win.focus(); }, ms); }
    else if (msg.do === 'close') place(msg.id, 'taskbar', false);
    return true;
  }
  if (msg.t === 'pins') { gotPins((Array.isArray(msg.ids) ? msg.ids : [msg.ids]).filter(Boolean).map(String)); return true; }
  if (msg.t === 'groupshell') { syncSoon(1500); setTimeout(helperStarted, 1600); return true; }     // Explorer restarted
  return false;
}
function settingsChanged(key) { if (/^group/.test(key)) for (const e of wins.values()) sendState(e); }
function stop() { quitting = true; if (saveT) saveNow(); }

module.exports = { init, onHelper, helperStarted, settingsChanged, create, openFromTaskbar, stop, any: () => groups.length > 0, busy: () => [...wins.values()].some((e) => e.up || e.want || e.extra) };
