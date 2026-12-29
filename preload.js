// toto桌宠 v1.16.0
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petBridge', {
  platform: process.platform, // 'darwin' | 'win32' | 'linux'
  setPanel: (open) => ipcRenderer.invoke('pet:set-panel', open),
  setWorkLayout: (on) => ipcRenderer.invoke('pet:set-work', !!on),
  moveBy: (dx, dy) => ipcRenderer.send('pet:move-by', dx, dy),
  walkStep: (dx) => ipcRenderer.invoke('pet:walk-step', dx),
  snapEdge: () => ipcRenderer.invoke('pet:snap-edge'),
  toggleHide: () => ipcRenderer.invoke('pet:toggle-hide'),
  physicsStep: (dx, dy) => ipcRenderer.invoke('pet:physics-step', dx, dy),
  onCursor: (cb) => ipcRenderer.on('pet:cursor', (_event, payload) => cb(payload)),
  quit: () => ipcRenderer.send('pet:quit'),
  uninstall: () => ipcRenderer.invoke('tool:uninstall'),
  // 键鼠活动反应（主进程只发类型，不含任何按键内容）
  onActivity: (cb) => ipcRenderer.on('pet:activity', (_event, payload) => cb(payload)),
  // 小工具「手」：白名单能力，只有用户指令/按钮触发
  openExternal: (url) => ipcRenderer.invoke('tool:open-external', url),
  webSearch: (query) => ipcRenderer.invoke('tool:web-search', query),
  // 键鼠感应引导：打开系统设置的权限页 / 重启 toto 让权限生效
  openPermission: (pane) => ipcRenderer.invoke('tool:open-permission', pane),
  revealApp: (reveal) => ipcRenderer.invoke('tool:reveal-app', !!reveal),
  relaunch: () => ipcRenderer.invoke('tool:relaunch'),
  openApp: (name) => ipcRenderer.invoke('tool:open-app', name),
  readClipboard: () => ipcRenderer.invoke('tool:read-clipboard'),
  notify: (title, body) => ipcRenderer.invoke('tool:notify', title, body),
  checkUpdate: () => ipcRenderer.invoke('tool:check-update'),
  downloadUpdate: (url) => ipcRenderer.invoke('tool:download-update', url),
  applyHotUpdate: (files) => ipcRenderer.invoke('tool:apply-hot-update', files),
  setLoginItem: (open) => ipcRenderer.invoke('tool:set-login-item', !!open),
  getLoginItem: () => ipcRenderer.invoke('tool:get-login-item'),
  // API Key 只进主进程加密存储，渲染进程只能设置/查询是否存在，拿不到 Key 本身
  setApiKey: (key) => ipcRenderer.invoke('tool:set-api-key', key),
  hasApiKey: () => ipcRenderer.invoke('tool:has-api-key'),
  aiChat: (args) => ipcRenderer.invoke('tool:ai-chat', args),
  requestMic: () => ipcRenderer.invoke('tool:request-mic'),
  sttTranscribe: (args) => ipcRenderer.invoke('tool:stt-transcribe', args),
  // 长期记忆本（主进程存数据目录 memory.json，优先程序旁 data/，只在本机）
  memoryList: () => ipcRenderer.invoke('memory:list'),
  memoryAdd: (texts, source) => ipcRenderer.invoke('memory:add', texts, source),
  memoryDelete: (id) => ipcRenderer.invoke('memory:delete', id),
  memoryClear: () => ipcRenderer.invoke('memory:clear'),
  memoryForget: (keyword) => ipcRenderer.invoke('memory:forget', keyword),
  appVersion: () => ipcRenderer.invoke('tool:app-version'),
  dataPath: () => ipcRenderer.invoke('tool:data-path'),
  chatLoad: () => ipcRenderer.invoke('chat:load'),
  chatSave: (payload) => ipcRenderer.invoke('chat:save', payload),
  onUpdateStatus: (cb) => ipcRenderer.on('pet:update-status', (_event, text) => cb(text))
});
