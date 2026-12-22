const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = (channel) => (fn) => ipcRenderer.on(`groups:${channel}`, (_e, data) => fn(data));
const send = (channel) => (...a) => ipcRenderer.send(`groups:${channel}`, ...a);

contextBridge.exposeInMainWorld('groups', {
  onState: on('state'),
  onIcons: on('icons'),
  onWallpaper: on('wallpaper'),
  onOpen: on('open'),
  onClose: on('close'),
  onLowered: on('lowered'),
  ready: send('ready'),
  layer: send('layer'),
  launch: send('launch'),
  move: send('move'),
  rename: send('rename'),
  order: send('order'),
  add: send('add'),
  remove: send('remove'),
  undo: send('undo'),
  menu: send('menu'),
  browse: send('browse'),
  taskIcon: send('taskicon'),
  apps: () => ipcRenderer.invoke('groups:apps'),
  onApps: on('apps'),
  drop: (id, files) => ipcRenderer.send('groups:drop', id, files.map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
});
