const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = (channel) => (fn) => ipcRenderer.on(channel, (_e, data) => fn(data));

contextBridge.exposeInMainWorld('isle', {
  // settings
  getSettings: () => ipcRenderer.invoke('settings:get'),
  set: (key, value) => ipcRenderer.send('settings:set', key, value),
  onSettings: on('settings'),
  info: () => ipcRenderer.invoke('app:info'),
  onSection: on('section'),

  // island <-> main
  hitRect: (r) => ipcRenderer.send('hit-rect', r),
  onHover: on('hover'),
  onPrivHover: on('privhover'),
  onSys: on('sys'),
  onStats: on('stats'),
  onPerf: on('perf'),
  onMode: on('mode'),
  cmd: (line) => ipcRenderer.send('cmd', line),
  menu: () => ipcRenderer.send('menu'),
  openSettings: (section) => ipcRenderer.send('open-settings', section),
  action: (a) => ipcRenderer.send('action', a),
  onEyes: on('eyes'),
  onLyrics: on('lyrics'),
  // app groups
  groups: () => ipcRenderer.invoke('groups:list'),
  groupBrowsers: () => ipcRenderer.invoke('groups:browsers'),
  onGroups: on('groups'),
  groupDo: (...a) => ipcRenderer.send('groups:do', ...a),
  // file shelf
  getShelf: () => ipcRenderer.invoke('shelf:get'),
  onShelf: on('shelf'),
  shelfAdd: (paths) => ipcRenderer.send('shelf:add', paths),
  // dropped pictures / videos: save a copy without the AI info (asks where); show one in Explorer
  cleanFiles: (paths) => ipcRenderer.invoke('clean:files', paths),
  cleanReveal: (p) => ipcRenderer.send('clean:reveal', p),
  shelfRemove: (id) => ipcRenderer.send('shelf:remove', id),
  shelfClear: () => ipcRenderer.send('shelf:clear'),
  shelfOpen: (id) => ipcRenderer.send('shelf:open', id),
  shelfReveal: (id) => ipcRenderer.send('shelf:reveal', id),
  shelfDrag: (ids) => ipcRenderer.send('shelf:drag', ids),
  shelfPhone: () => ipcRenderer.send('shelf:phone'),
  shelfPhoneStop: () => ipcRenderer.send('shelf:phone-stop'),
  onShelfPhone: on('shelf:phone'),
  lyricsGet: () => ipcRenderer.send('lyrics:get'),
  // reminders
  onReminder: on('reminder'),
  remAdd: (r) => ipcRenderer.send('rem:add', r),
  remRemove: (id) => ipcRenderer.send('rem:remove', id),
  remDone: (id) => ipcRenderer.send('rem:done', id),
  remSnooze: (id, min) => ipcRenderer.send('rem:snooze', id, min),
  remLater: (id) => ipcRenderer.send('rem:later', id),
  onWelcome: on('welcome'),
  mbDo: (what, arg) => ipcRenderer.send('mb:do', what, arg),   // a Windows settings page
  micToggle: () => ipcRenderer.send('mic:toggle'),
  micKey: () => ipcRenderer.invoke('mic:key'),
  onMicKey: on('mic:key'),
  // FPS permission
  fpsCheck: () => ipcRenderer.send('fps:check'),
  fpsAllow: (on) => ipcRenderer.send('fps:allow', on),
  onFpsAccess: on('fps:access'),
  // the paths of files dropped on the notch (the shelf)
  pathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch { return ''; } },
  // updates
  getUpdate: () => ipcRenderer.invoke('update:get'),
  onUpdate: on('update'),
  checkUpdate: () => ipcRenderer.send('update:check'),
  installUpdate: () => ipcRenderer.send('update:install'),
  eyesDone: () => ipcRenderer.send('eyes:done'),

  // widgets
  getWeather: () => ipcRenderer.invoke('weather:get'),
  onWeather: on('weather'),
  refreshWeather: () => ipcRenderer.send('weather:refresh'),
  glassSource: () => ipcRenderer.invoke('glass:source'),  getDevices: () => ipcRenderer.invoke('devices:get'),
  onDevices: on('devices'),
  refreshDevices: () => ipcRenderer.send('devices:refresh'),
  onAppIcon: on('appicon'),
  // video downloads
  dlInfo: (url) => ipcRenderer.invoke('dl:info', url),
  dlStart: (opts) => ipcRenderer.invoke('dl:start', opts),
  dlList: () => ipcRenderer.invoke('dl:list'),
  dlClipboard: () => ipcRenderer.invoke('dl:clipboard'),
  dlDir: () => ipcRenderer.invoke('dl:dir'),
  dlPickDir: () => ipcRenderer.invoke('dl:pick-dir'),
  dl: (action, id) => ipcRenderer.send('dl:' + action, id),
  onDownloads: on('downloads'),
  onDownloadDone: on('download-done'),
  onVideoLink: on('video-link'),

  getNotifs: () => ipcRenderer.invoke('notifs:get'),
  onNotifs: on('notifs'),
  onNotif: on('notif'),
  onNotifAccess: on('notifaccess'),
  notifs: (action, arg) => ipcRenderer.send('notifs:' + action, arg),
  openNotifSettings: (which) => ipcRenderer.send('open-notif-settings', which),

  // clipboard history
  getClips: () => ipcRenderer.invoke('clips:get'),
  onClips: on('clips'),
  clips: (action, arg) => ipcRenderer.send('clips:' + action, arg),
});
