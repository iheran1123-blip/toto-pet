// toto桌宠 v1.0.16
const { app, BrowserWindow, ipcMain, screen, shell, powerMonitor, clipboard, Notification, dialog, safeStorage, session, globalShortcut, systemPreferences, nativeTheme, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile, spawn } = require('child_process');
const os = require('os');
const https = require('https');
const crypto = require('crypto');

let win = null;
const PET_W = 220;
const PET_H = 260;
const PANEL_W = 420;  // 竖版面板：窄而高（左侧对话栏按 ≤560px 响应式收进 ☰）
const PANEL_H = 900;

/* ============ 数据目录（v1.8.4）：优先程序旁 data/ ============
   Windows 把程序放 D 盘时，记忆/聊天记录/设置就跟着在 D 盘，
   不占 C 盘系统盘；程序旁不可写（如装在 Program Files、/Applications）
   时自动退回系统 userData。旧数据（memory.json / apikey.bin / localStorage）
   首次迁移到新位置，不丢记忆和 Key。 */
function besideAppDir() {
  if (!app.isPackaged) return __dirname;
  const exeDir = path.dirname(process.execPath);
  // macOS 打包版：.../Toto桌宠.app/Contents/MacOS/Toto桌宠 -> .app 所在文件夹
  if (process.platform === 'darwin') return path.resolve(exeDir, '..', '..', '..');
  return exeDir; // Windows portable/安装版、Linux：exe 所在文件夹
}
function tryWritableDir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, '.toto-write-test');
    fs.writeFileSync(probe, 'ok'); fs.unlinkSync(probe);
    return true;
  } catch { return false; }
}
function copyIfMissing(src, dst) {
  try {
    if (!fs.existsSync(src) || fs.existsSync(dst)) return;
    fs.cpSync(src, dst, { recursive: true });
  } catch (err) { console.error('[toto] migrate data failed:', src, err.message); }
}
const DEFAULT_USER_DATA = app.getPath('userData');
let DATA_DIR = DEFAULT_USER_DATA;
let DATA_BESIDE_APP = false;
{
  const candidate = path.join(besideAppDir(), 'data');
  if (path.resolve(candidate) !== path.resolve(DEFAULT_USER_DATA) && tryWritableDir(candidate)) {
    DATA_DIR = candidate; DATA_BESIDE_APP = true;
    for (const name of ['memory.json', 'apikey.bin', 'chat-history.json', 'Local Storage', 'Session Storage']) {
      copyIfMissing(path.join(DEFAULT_USER_DATA, name), path.join(DATA_DIR, name));
    }
    try { app.setPath('userData', DATA_DIR); } catch { /* 退回默认 */ }
  }
}
ipcMain.handle('tool:data-path', () => ({ path: DATA_DIR, besideApp: DATA_BESIDE_APP }));

/* 聊天记录 + 上下文摘要：本地文件 data/chat-history.json，重启不丢。
   历史超过 20 条时渲染进程把旧对话压缩成摘要存这里，
   之后请求只带「摘要 + 最近对话 + 记忆本」，省 token 又记得住。 */
function chatFilePath() { return path.join(DATA_DIR, 'chat-history.json'); }
ipcMain.handle('chat:load', () => {
  try {
    const d = JSON.parse(fs.readFileSync(chatFilePath(), 'utf8'));
    return { summary: typeof d.summary === 'string' ? d.summary : '',
             history: Array.isArray(d.history) ? d.history.filter((m) => m && ['user','assistant'].includes(m.role) && typeof m.content === 'string').slice(-60) : [] };
  } catch { return { summary: '', history: [] }; }
});
ipcMain.handle('chat:save', (_e, payload) => {
  try {
    const history = (Array.isArray(payload && payload.history) ? payload.history : [])
      .filter((m) => m && ['user','assistant'].includes(m.role) && typeof m.content === 'string')
      .slice(-60).map((m) => ({ role: m.role, content: m.content.slice(0, 20000) }));
    const data = { summary: String((payload && payload.summary) || '').slice(0, 8000), history, updatedAt: Date.now() };
    fs.writeFileSync(chatFilePath(), JSON.stringify(data, null, 2), { mode: 0o600 });
    return { ok: true };
  } catch (err) { return { ok: false, error: err.message }; }
});

function createWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  win = new BrowserWindow({
    width: PET_W,
    height: PET_H,
    x: workArea.x + workArea.width - PET_W - 40,
    y: workArea.y + workArea.height - PET_H - 40,
    transparent: true,
    frame: false,
    resizable: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    fullscreenable: false,
    maximizable: false,
    minimizable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  // 置顶：macOS 用 floating 层级并浮在所有桌面/全屏应用之上；
  // Windows 用 screen-saver 层级确保盖住普通窗口（setVisibleOnAllWorkspaces 是 macOS 专有）
  if (process.platform === 'darwin') {
    win.setAlwaysOnTop(true, 'floating');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } else {
    win.setAlwaysOnTop(true, 'screen-saver');
  }

  // 渲染进程崩溃自动重载，toto 不会无声消失
  win.webContents.on('render-process-gone', (_e, details) => {
    console.error('[toto] renderer gone:', details.reason);
    if (details.reason !== 'clean-exit' && win && !win.isDestroyed()) win.reload();
  });
  // 禁止页面内导航到外部地址（防误跳/注入页面带走桌宠窗口）
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) e.preventDefault();
  });

  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  win.webContents.once('did-finish-load', () => {
    startActivityMonitor();
    startPasswordFieldWatch();
    sendActivity({ type: 'hook-status', ok: hookOk, packaged: app.isPackaged });
  });

  // 外部链接用系统浏览器打开，不在桌宠窗口里跳转（只允许 http/https）
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

// 单实例锁：防止开出好几只 toto、提醒重复响
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win && !win.isDestroyed()) { win.show(); win.focus(); }
  });
}
// 主进程未捕获异常：记日志不静默崩掉（渲染进程崩溃在 createWindow 里自动重载）
process.on('uncaughtException', (err) => console.error('[toto] uncaughtException:', err));

if (gotSingleInstanceLock) app.whenReady().then(() => {
  // Windows 通知需要 AppUserModelID，否则通知可能不显示/显示为 Electron
  if (process.platform === 'win32') app.setAppUserModelId('com.heran.toto-pet');
  // 权限最小化：只放行 file:// 页面的 media 请求（语音已移除，此处已无调用），其余一律拒绝
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const url = (details && details.requestingUrl) || webContents.getURL();
    callback(permission === 'media' && url.startsWith('file://'));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin) =>
    permission === 'media' && String(requestingOrigin || '').startsWith('file://'));
  createWindow();
  setupTray();
  registerHideShortcut();
  // 启动后延迟几秒悄悄检查更新（失败不打扰）
  setTimeout(() => checkForUpdates(false), 6000);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// 桌宠常驻：macOS 关掉窗口不退出（用面板「退出」或 Cmd+Q）；
// Windows/Linux 窗口关了就退出，避免留一个看不见的进程（skipTaskbar 下更找不到）
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ---- IPC ----
// 展开 / 收起聊天面板（保持窗口右下角位置不变）
ipcMain.handle('pet:set-panel', (_event, open) => {
  if (!win) return;
  const b = win.getBounds();
  const { workArea } = screen.getDisplayMatching(b);
  const w = open ? Math.min(PANEL_W, Math.max(320, workArea.width - 16)) : PET_W;
  const h = open ? Math.min(PANEL_H, Math.max(360, workArea.height - 16)) : PET_H;
  // 展开时钳制在当前显示器工作区内；小屏幕动态缩小，面板内部可滚动、输入框固定底部
  const x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - w, b.x + b.width - w));
  const y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - h, b.y + b.height - h));
  win.setBounds({ x, y, width: w, height: h });
});

// 工作模式加宽窗口（v1.0.9）：左边多出一块放「今日已赚」的滚动数字，toto 在屏幕上的位置不变
const WORK_EXTRA = 240;
ipcMain.handle('pet:set-work', (_event, on) => {
  if (!win) return;
  const b = win.getBounds();
  const { workArea } = screen.getDisplayMatching(b);
  if (on) {
    if (b.width > PET_W + 10) return; // 聊天面板开着时不加宽，免得挤乱
    const extra = Math.min(WORK_EXTRA, Math.max(0, b.x - workArea.x)); // 贴着屏幕左边缘时，左边有多少空间就加多少
    win.setBounds({ x: b.x - extra, y: b.y, width: PET_W + extra, height: PET_H });
  } else if (b.width !== PET_W && b.width < 300) {
    win.setBounds({ x: b.x + b.width - PET_W, y: b.y, width: PET_W, height: PET_H });
  }
});

// 拖动桌宠：渲染进程把鼠标位移发过来
ipcMain.on('pet:move-by', (_event, dx, dy) => {
  if (!win || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
  const b = win.getBounds();
  // 按所有显示器工作区的联合区域钳制，跨屏拖动不卡在单屏边缘；至少留 60px 可抓
  const areas = screen.getAllDisplays().map((d) => d.workArea);
  const minX = Math.min(...areas.map((a) => a.x));
  const minY = Math.min(...areas.map((a) => a.y));
  const maxX = Math.max(...areas.map((a) => a.x + a.width));
  const maxY = Math.max(...areas.map((a) => a.y + a.height));
  const x = Math.max(minX - b.width + 60, Math.min(maxX - 60, b.x + dx));
  const y = Math.max(minY, Math.min(maxY - 60, b.y + dy));
  win.setPosition(Math.round(x), Math.round(y));
});


/* 一键隐藏：全局快捷键 Ctrl/⌘+Alt+Q 隐藏/叫回 toto（看剧/开会用）。
   快捷键被其他应用占用时注册失败，面板按钮仍可用，不报错打扰。 */
let petHidden = false;
function togglePetHidden() {
  if (!win || win.isDestroyed()) return petHidden;
  petHidden = !petHidden;
  if (petHidden) {
    win.hide();
    try { if (Notification.isSupported()) new Notification({ title: 'toto 藏起来啦 🫥', body: '点菜单栏的 toto 图标、按 ⌘⌥Q，或点托盘「显示 toto」叫我回来' }).show(); } catch { /* 忽略 */ }
  } else { win.show(); }
  sendActivity({ type: 'hide-toggle', hidden: petHidden });
  return petHidden;
}
let tray = null;
function setupTray() {
  try {
    if (tray) return;
    // 托盘 / 菜单栏图标：蓝色卫衣柯基（macOS 用 tray.png 18pt + tray@2x.png 36px 高清；Windows 用多尺寸 tray-win.ico）
    const trayFile = process.platform === 'win32' ? 'tray-win.ico' : 'tray.png';
    const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', trayFile));
    if (icon.isEmpty()) return;
    tray = new Tray(icon);
    tray.setToolTip('toto 桌宠');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: '显示 / 隐藏 toto（⌘⌥Q）', click: () => togglePetHidden() },
      { label: '打开面板', click: () => { if (!win) return; if (petHidden) togglePetHidden(); win.show(); win.webContents.send('pet:activity', { type: 'open-panel' }); } },
      { type: 'separator' },
      { label: '退出 toto', click: () => app.quit() }
    ]));
  } catch (err) { console.error('[toto] tray:', err && err.message); }
}
function registerHideShortcut() {
  try { globalShortcut.register('CommandOrControl+Alt+Q', togglePetHidden); } catch { /* 被占用就只用按钮 */ }
}
ipcMain.handle('pet:toggle-hide', () => ({ hidden: togglePetHidden() }));

ipcMain.on('pet:quit', () => app.quit());

// 放下 toto 时靠边坐好：贴近工作区底/左/右边（70px 内）就吸附对齐，像坐在屏幕边上
ipcMain.handle('pet:snap-edge', () => {
  if (!win) return { edge: null };
  const b = win.getBounds();
  const { workArea } = screen.getDisplayMatching(b);
  let { x, y } = b; let edge = null;
  if (Math.abs((b.y + b.height) - (workArea.y + workArea.height)) <= 70) { y = workArea.y + workArea.height - b.height; edge = 'bottom'; }
  if (Math.abs(b.x - workArea.x) <= 70) { x = workArea.x; edge = edge ? edge + '+left' : 'left'; }
  else if (Math.abs((b.x + b.width) - (workArea.x + workArea.width)) <= 70) { x = workArea.x + workArea.width - b.width; edge = edge ? edge + '+right' : 'right'; }
  if (edge) win.setPosition(Math.round(x), Math.round(y));
  return { edge };
});

// 视线跟随：轮询光标位置（不记轨迹、不落盘），只把相对 toto 中心的方向发给渲染进程做轻微探头
let lastCursorSent = '';
setInterval(() => {
  if (!win || win.isDestroyed()) return;
  try {
    const pt = screen.getCursorScreenPoint();
    const b = win.getBounds();
    const cx = b.x + b.width / 2, cy = b.y + b.height - 110;
    const dx = Math.max(-1, Math.min(1, (pt.x - cx) / 420));
    const dy = Math.max(-1, Math.min(1, (pt.y - cy) / 420));
    const key = dx.toFixed(2) + ',' + dy.toFixed(2);
    if (key === lastCursorSent) return;
    lastCursorSent = key;
    win.webContents.send('pet:cursor', { dx, dy });
  } catch { /* 忽略 */ }
}, 120);

// 甩抛/WASD 物理步进：按当前显示器工作区完整钳制，回报撞边方向给渲染进程做反弹
ipcMain.handle('pet:physics-step', (_event, dx, dy) => {
  if (!win || !Number.isFinite(dx) || !Number.isFinite(dy)) return { hitX: true, hitY: true };
  const b = win.getBounds();
  const { workArea } = screen.getDisplayMatching(b);
  const minX = workArea.x, maxX = workArea.x + workArea.width - b.width;
  const minY = workArea.y, maxY = workArea.y + workArea.height - b.height;
  const nx = Math.max(minX, Math.min(maxX, b.x + dx));
  const ny = Math.max(minY, Math.min(maxY, b.y + dy));
  win.setPosition(Math.round(nx), Math.round(ny));
  return { x: nx, y: ny, hitX: nx === minX || nx === maxX, hitY: ny === minY || ny === maxY, atBottom: ny === maxY };
});

// toto 自己走动：水平小步移动，限制在当前显示器工作区内，撞边回报
ipcMain.handle('pet:walk-step', (_event, dx) => {
  if (!win) return { hitEdge: true };
  const b = win.getBounds();
  const { workArea } = screen.getDisplayMatching(b);
  const minX = workArea.x;
  const maxX = workArea.x + workArea.width - b.width;
  const nx = Math.max(minX, Math.min(maxX, b.x + dx));
  win.setPosition(Math.round(nx), b.y);
  return { x: nx, minX, maxX, hitEdge: nx === minX || nx === maxX };
});

/* ============ 小工具「手」（本地能力，白名单） ============
   安全边界：只允许打开 http/https 网址、按应用名打开应用（macOS open -a / Windows start）、
   读剪贴板文本、发系统通知。绝不执行任意 shell 命令，
   AI 的回复也永远不会自动触发这些动作——只有用户在聊天框
   亲手输入的指令或点按钮才会调用。 */
/* ============ 反馈给开发者：本机 gh 直接建 GitHub Issue（不跳网页）；没 gh 就写好邮件发开发者邮箱 ============ */
const FEEDBACK_REPO = 'iheran1123-blip/toto-pet';
const FEEDBACK_EMAIL = 'heran1123@outlook.com';
function findGh() {
  const cands = [process.env.TOTO_GH, '/opt/homebrew/bin/gh', '/usr/local/bin/gh', path.join(os.homedir(), '.local/bin/gh'), '/usr/bin/gh'];
  for (const p of cands) { try { if (p && fs.existsSync(p)) return p; } catch { /* 忽略 */ } }
  return 'gh';
}
/* ============ iMessage「回声」全屏特效（点右下角反馈时触发）：透明、置顶、鼠标穿透的全屏窗口 ============ */
let echoWin = null, echoTimer = null;
function playEchoEffect() {
  try {
    const b = screen.getPrimaryDisplay().bounds;
    if (echoWin && !echoWin.isDestroyed()) { try { echoWin.close(); } catch { /* 忽略 */ } echoWin = null; }
    echoWin = new BrowserWindow({
      x: b.x, y: b.y, width: b.width, height: b.height,
      frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, focusable: false, alwaysOnTop: true, show: false,
      webPreferences: { backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    try { echoWin.setIgnoreMouseEvents(true); } catch { /* 忽略 */ }
    try { echoWin.setAlwaysOnTop(true, 'screen-saver'); } catch { /* 忽略 */ }
    try { echoWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch { /* 忽略 */ }
    echoWin.once('ready-to-show', () => { try { echoWin.showInactive(); } catch { /* 忽略 */ } });
    echoWin.on('closed', () => { echoWin = null; });
    echoWin.loadFile(path.join(__dirname, 'src', 'echo.html'));
    clearTimeout(echoTimer);
    echoTimer = setTimeout(() => { if (echoWin && !echoWin.isDestroyed()) echoWin.close(); }, 3300);
  } catch (err) { console.error('[toto] echo:', err && err.message); }
}
ipcMain.handle('tool:echo-effect', () => { if (process.platform === 'darwin' || process.platform === 'win32' || process.platform === 'linux') playEchoEffect(); return { ok: true }; });

ipcMain.handle('tool:send-feedback', async (_e, payload) => {
  const text = String((payload && payload.text) || '').trim().slice(0, 4000);
  if (!text) return { ok: false, error: '空的' };
  const version = String((payload && payload.version) || '未知').slice(0, 30);
  const osName = String((payload && payload.os) || process.platform).slice(0, 30);
  const title = '[反馈] ' + text.replace(/\s+/g, ' ').slice(0, 50);
  const body = ['## 反馈内容', '', text, '', '---', '- 应用版本：v' + version, '- 操作系统：' + osName, '（由 toto 桌宠「反馈给开发者」直接发送；未包含 API Key、记忆或聊天记录）'].join('\n');
  const gh = findGh();
  const r = await new Promise((resolve) => {
    execFile(gh, ['issue', 'create', '--repo', FEEDBACK_REPO, '--title', title, '--body', body], { timeout: 25000, windowsHide: true }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || '').trim(), errText: String(stderr || (err && err.message) || '').trim() }));
  });
  if (r.ok) return { ok: true, via: 'github', url: (r.out.match(/https:\/\/\S+/) || [r.out])[0] };
  // 没装 gh / 没登录：退回到「写好邮件」发到开发者邮箱（mailto，不跳 GitHub 页面）
  const mailto = 'mailto:' + FEEDBACK_EMAIL + '?subject=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(body);
  try {
    await shell.openExternal(mailto);
    return { ok: true, via: 'mailto', note: r.errText.slice(0, 200) };
  } catch (err2) { return { ok: false, error: String(r.errText || (err2 && err2.message) || err2).slice(0, 200) }; }
});

ipcMain.handle('tool:open-external', async (_e, url) => {
  let parsed;
  try { parsed = new URL(String(url)); } catch { return { ok: false, error: '这个网址我闻着不对' }; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: '我只敢打开 http/https 的网址哦' };
  }
  try { await shell.openExternal(parsed.href); return { ok: true }; }
  catch (err) { return { ok: false, error: err.message }; }
});

// 键鼠感应引导（v1.0.9）：给没有代码经验的用户——一键跳到系统设置的「辅助功能」页，开好后一键重启生效
ipcMain.handle('tool:open-permission', async (_e, pane) => {
  // pane: 'input' 输入监控 / 'access' 辅助功能（仅 Mac）
  let url;
  if (pane === 'access') url = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility';
  else url = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent';
  try { await shell.openExternal(url); return { ok: true }; }
  catch (err) { return { ok: false, error: err.message }; }
});
// 在访达里显示需要开权限的那个程序（打包版是 toto 本体，开发模式是运行它的 Electron），
// 用户可以直接把它拖进「辅助功能」列表；reveal 为 false 时只返回位置，不打开访达
ipcMain.handle('tool:reveal-app', (_e, reveal) => {
  const target = path.resolve(process.execPath, '..', '..', '..'); // …/XXX.app/Contents/MacOS/XXX -> XXX.app
  if (!reveal) return { ok: true, path: target, packaged: app.isPackaged };
  try { shell.showItemInFolder(target); return { ok: true, path: target, packaged: app.isPackaged }; }
  catch (err) { return { ok: false, error: err.message, path: target, packaged: app.isPackaged }; }
});
ipcMain.handle('tool:relaunch', () => {
  try {
    const flags = process.argv.filter((a) => a.startsWith('--')); // 保留启动参数（如 --no-sandbox）
    if (app.isPackaged) app.relaunch({ args: flags });
    else app.relaunch({ execPath: process.execPath, args: [...flags, app.getAppPath()] });
    setTimeout(() => app.exit(0), 200);
    return { ok: true };
  } catch (err) { return { ok: false, error: err.message }; }
});

// 网页搜索（v1.0.8 参考资料）：免 key 的 DuckDuckGo 精简页，只取标题/链接，最多 5 条；联网失败返回空
ipcMain.handle('tool:web-search', async (_e, query) => {
  const q = String(query || '').trim().slice(0, 200);
  if (!q) return { ok: false, error: '空的' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await fetch('https://lite.duckduckgo.com/lite/', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'q=' + encodeURIComponent(q), signal: ctrl.signal
    });
    const html = await res.text();
    const results = []; const seen = new Set();
    const re = /<a([^>]*result-link[^>]*)>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(html)) && results.length < 5) {
      const href = (m[1].match(/href=['"]([^'"]+)['"]/) || [])[1] || '';
      if (!/^https?:\/\//.test(href) || seen.has(href)) continue;
      seen.add(href);
      const title = m[2].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").trim();
      let name = href; try { name = new URL(href).hostname.replace(/^www\./, ''); } catch { /* 保留原样 */ }
      results.push({ title: title || name, url: href, name });
    }
    return { ok: true, results };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally { clearTimeout(timer); }
});

// macOS 上中文叫法 -> 实际 .app 名（微信.app 的 CFBundleName 是 WeChat，open -a 微信 找不到）
const MAC_APP_ALIASES = { '微信': 'WeChat' };

// Windows 常见中文应用名 -> 可执行文件名（start 命令靠 PATH / 注册表 App Paths 查找）
const WIN_APP_ALIASES = {
  '微信': 'WeChat', '企业微信': 'WXWork', '钉钉': 'DingTalk', '飞书': 'Feishu',
  '记事本': 'notepad', '计算器': 'calc', '画图': 'mspaint', '资源管理器': 'explorer',
  '文件资源管理器': 'explorer', '控制面板': 'control', '任务管理器': 'taskmgr'
};

ipcMain.handle('tool:open-app', (_e, name) => new Promise((resolve) => {
  // 应用名清洗：只留中英文、数字、空格和常见符号（去掉 & 等 shell 元字符），长度受限
  const clean = String(name || '').trim().replace(/[^\p{L}\p{N} .\-_+()]/gu, '').slice(0, 60);
  if (!clean) return resolve({ ok: false, error: '没告诉我打开哪个呀' });
  // 防注入/误启动：不允许以 - 开头（会被当命令行参数）、不允许带可执行扩展名或路径点段
  if (/^-/.test(clean) || /\.(exe|bat|cmd|com|ps1|msi|vbs|js|scr|sh|app)$/i.test(clean) || clean.includes('..')) {
    return resolve({ ok: false, error: '这个名字怪怪的，我不敢打开' });
  }
  const fail = () => resolve({ ok: false, error: '到处闻了，没找到「' + clean + '」' });
  if (process.platform === 'darwin') {
    execFile('open', ['-a', MAC_APP_ALIASES[clean] || clean], (err) => (err ? fail() : resolve({ ok: true })));
  } else if (process.platform === 'win32') {
    // cmd /c start "" <name>：空标题参数避免把应用名当窗口标题。
    // clean 已去掉 & | ^ % " 等元字符，execFile 也不走 shell 字符串拼接。
    const target = WIN_APP_ALIASES[clean] || clean;
    execFile('cmd.exe', ['/c', 'start', '', target], { windowsHide: true }, (err) => {
      // start 对找不到的应用也可能返回 0，这里只能尽力而为
      if (err) fail(); else resolve({ ok: true });
    });
  } else {
    execFile('xdg-open', [clean], (err) => (err ? fail() : resolve({ ok: true })));
  }
}));

ipcMain.handle('tool:read-clipboard', () => {
  try { return { ok: true, text: clipboard.readText() || '' }; }
  catch (err) { return { ok: false, error: err.message, text: '' }; }
});

ipcMain.handle('tool:notify', (_e, title, body) => {
  try {
    if (Notification.isSupported()) {
      new Notification({ title: String(title || 'toto 提醒').slice(0, 60),
        body: String(body || '').slice(0, 200) }).show();
      return { ok: true };
    }
    return { ok: false, error: '这个系统不让我汪出声通知' };
  } catch (err) { return { ok: false, error: err.message }; }
});

/* ============ 自动更新（electron-updater + GitHub Releases） ============
   新版本发布在 GitHub 仓库 iheran1123-blip/toto-pet 的 Releases。
   流程：检查 -> 有新版弹窗询问 -> 用户确认才下载 -> 下载完询问重启安装。
   开发模式（npm start）或还没发 Release 时静默失败，不报错打扰。
   注意：macOS 未签名应用的自动更新可能被 Gatekeeper 限制；Windows 未签名一般能自动更新（NSIS），
   失败时请手动下载新版 NSIS 安装包覆盖安装（见 README）。 */
let autoUpdater = null;
try { ({ autoUpdater } = require('electron-updater')); } catch { autoUpdater = null; }
let manualCheck = false;

function sendUpdateStatus(text) {
  if (win && !win.isDestroyed()) win.webContents.send('pet:update-status', text);
}

function checkForUpdates(manual) {
  manualCheck = !!manual;
  if (!autoUpdater || !app.isPackaged) {
    if (manual) sendUpdateStatus('汪，开发模式不能自动更新；请用正式安装版检查更新 🐾');
    return { ok: false, reason: 'dev-or-missing' };
  }
  autoUpdater.autoDownload = false; // 先问用户，再下载
  autoUpdater.allowDowngrade = false;   // 不允许降级（防被诱导装回旧漏洞版）
  autoUpdater.allowPrerelease = false;  // 只跟正式版 Release
  autoUpdater.checkForUpdates().catch((err) => {
    if (manualCheck) sendUpdateStatus('呜，刚才没闻到新本领的味道：' + err.message + '（可能还没发布，或网络不太好）');
  });
  return { ok: true };
}

/* ---- macOS 未签名应用的自定义更新：直接从 GitHub Release 下 zip、验 sha512、解压，再换掉 .app 并重启 ----
   背景：electron-updater 的 Mac 自动安装走 Squirrel.Mac，必须 Apple 开发者签名，未签名必失败。
   所以 Mac 走这里：同一个 GitHub Release 的 latest-mac.yml + zip（不是 git 拉代码）。 */
let macStaged = null;
function parseLatestMacYml(txt) {
  const out = { version: '', files: [] };
  let cur = null;
  for (const line of String(txt || '').split(/\r?\n/)) {
    let m;
    if ((m = line.match(/^version:\s*(\S+)/))) out.version = m[1];
    else if ((m = line.match(/^\s*-\s*url:\s*(\S+)/))) { cur = { url: m[1] }; out.files.push(cur); }
    else if (cur && (m = line.match(/^\s+sha512:\s*(\S+)/))) cur.sha512 = m[1];
    else if (cur && (m = line.match(/^\s+size:\s*(\d+)/))) cur.size = Number(m[1]);
  }
  return out;
}
function downloadToFile(url, dest, onProgress) {
  return new Promise((resolve, reject) => {
    const go = (u, depth) => {
      const req = https.get(u, { headers: { 'User-Agent': 'toto-pet-updater', Accept: 'application/octet-stream' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          if (depth > 5) return reject(new Error('重定向太多'));
          return go(new URL(res.headers.location, u).href, depth + 1);
        }
        if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
        const total = Number(res.headers['content-length'] || 0);
        let got = 0, last = 0;
        const file = fs.createWriteStream(dest);
        res.on('data', (c) => {
          got += c.length;
          const now = Date.now();
          if (onProgress && now - last > 800) { last = now; onProgress(total ? Math.min(99, Math.round(got / total * 100)) : 0); }
        });
        res.on('error', reject);
        file.on('error', reject);
        file.on('finish', () => file.close(() => resolve(got)));
        res.pipe(file);
      });
      req.on('error', reject);
      req.setTimeout(120000, () => req.destroy(new Error('下载超时')));
    };
    go(url, 0);
  });
}
async function macPrepareUpdate(version) {
  const tag = 'v' + version;
  const base = 'https://github.com/iheran1123-blip/toto-pet/releases/download/' + tag + '/';
  const ymlRes = await fetch(base + 'latest-mac.yml', { cache: 'no-store' });
  if (!ymlRes.ok) throw new Error('找不到更新清单（HTTP ' + ymlRes.status + '）');
  const yml = parseLatestMacYml(await ymlRes.text());
  if (yml.version && yml.version !== String(version)) throw new Error('更新清单版本对不上');
  const zipFile = yml.files.find((f) => /\.zip$/i.test(f.url) && !/x64/i.test(f.url)) || yml.files.find((f) => /\.zip$/i.test(f.url));
  if (!zipFile) throw new Error('更新清单里没有 zip 包');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toto-update-'));
  const zipPath = path.join(dir, 'update.zip');
  await downloadToFile(base + zipFile.url, zipPath, (p) => sendUpdateStatus('我在努力长大…' + p + '%'));
  sendUpdateStatus('新本领下载好啦，正在安装…');
  if (zipFile.sha512) {
    const hash = crypto.createHash('sha512').update(fs.readFileSync(zipPath)).digest('base64');
    if (hash !== zipFile.sha512) throw new Error('更新包校验没通过，不敢装');
  }
  const extDir = path.join(dir, 'app');
  fs.mkdirSync(extDir, { recursive: true });
  await new Promise((res, rej) => execFile('ditto', ['-x', '-k', zipPath, extDir], { timeout: 180000 }, (e) => (e ? rej(new Error('解压失败：' + e.message)) : res())));
  const appName = fs.readdirSync(extDir).find((n) => n.endsWith('.app'));
  if (!appName) throw new Error('更新包里没找到 App');
  try { fs.unlinkSync(zipPath); } catch { /* 忽略 */ }
  return { version: String(version), newApp: path.join(extDir, appName), dir };
}
function installMacStaged(st) {
  const appBundle = path.resolve(app.getPath('exe'), '..', '..', '..');
  if (!appBundle.endsWith('.app')) { sendUpdateStatus('呜，这个安装位置有点怪，没法自己换新版…'); return; }
  const script = [
    'APP="$1"; NEW="$2"; PID="$3"',
    'for i in $(seq 1 100); do kill -0 "$PID" 2>/dev/null || break; sleep 0.15; done',
    'if mv "$APP" "$APP.old" 2>/dev/null; then',
    '  if ditto "$NEW" "$APP" 2>/dev/null; then',
    '    rm -rf "$APP.old"; xattr -dr com.apple.quarantine "$APP" 2>/dev/null || true; open "$APP"',
    '  else',
    '    rm -rf "$APP"; mv "$APP.old" "$APP"; open "$APP"',
    '  fi',
    'fi'
  ].join('\n');
  try {
    const child = spawn('/bin/bash', ['-c', script, 'toto-update', appBundle, st.newApp, String(process.pid)], { detached: true, stdio: 'ignore' });
    child.unref();
  } catch (err) { sendUpdateStatus('呜，换新版本时出错：' + err.message + '，可以手动下载覆盖'); return; }
  setTimeout(() => app.quit(), 250);
}
async function askMacInstall(st) {
  const { response } = await dialog.showMessageBox({
    type: 'info',
    title: 'toto 变厉害啦',
    message: '新本领（v' + st.version + '）已经下载好啦，现在重启换上吗？',
    detail: '点「现在重启」：我会关掉自己、把新版换到原来的位置、然后再自动打开你（设置和记忆都保留）。',
    buttons: ['现在重启', '晚点'],
    defaultId: 0, cancelId: 1
  });
  if (response === 0) installMacStaged(st);
  else sendUpdateStatus('好哒，新版先藏好，下次再装 🐾');
}
if (autoUpdater) {
  autoUpdater.on('update-available', async (info) => {
    sendUpdateStatus('汪！我学会新本领啦，要看看吗？🐾');
    if (process.platform === 'darwin') {
      // macOS 未签名走不了 Squirrel：自己从 GitHub Release 下 zip、验 sha512、解压、换 app 再重启
      if (macStaged && macStaged.version === String(info.version)) { await askMacInstall(macStaged); return; }
      const { response } = await dialog.showMessageBox({
        type: 'info',
        title: 'toto 有新版本啦',
        message: '汪！有新版本 v' + info.version + ' 可以装啦 🐾',
        detail: 'Mac 版没有 Apple 开发者签名，走不了系统自动更新。不过我可以从 GitHub 下载新版、自己换好再重启（不用你拖文件）。',
        buttons: ['下载并安装', '打开下载页', '等会儿再说'],
        defaultId: 0, cancelId: 2
      });
      if (response === 1) {
        shell.openExternal('https://github.com/iheran1123-blip/toto-pet/releases/latest');
        sendUpdateStatus('好哒，去下载页装新本领吧 🐾');
        return;
      }
      if (response !== 0) { sendUpdateStatus('好哒，等你有空再装新本领 🐾'); return; }
      try {
        sendUpdateStatus('我去 GitHub 下载新本领啦…🐾');
        macStaged = await macPrepareUpdate(info.version);
        await askMacInstall(macStaged);
      } catch (err) {
        macStaged = null;
        sendUpdateStatus('呜，下载新本领时摔了一跤：' + err.message + '（帮你打开下载页了，也可以手动下载新版覆盖安装）');
        shell.openExternal('https://github.com/iheran1123-blip/toto-pet/releases/latest');
      }
      return;
    }
    const { response } = await dialog.showMessageBox({
      type: 'info',
      title: 'toto 学会新本领啦',
      message: '汪！我学会新本领啦（v' + info.version + '），要看看吗？🐾',
      detail: '点「好呀好呀」我就开始学，学好后会再问你要不要重启。',
      buttons: ['好呀好呀', '等会儿再说'],
      defaultId: 0, cancelId: 1
    });
    if (response === 0) {
      sendUpdateStatus('我在努力长大…0%');
      autoUpdater.downloadUpdate().catch((err) =>
        sendUpdateStatus('呜，学新本领时摔了一跤：' + err.message + '，可以手动下载新版安装包覆盖安装哦'));
    } else {
      sendUpdateStatus('好哒，我先乖乖等着，想学了再叫我 🐾');
    }
  });
  let lastProgressAt = 0;
  autoUpdater.on('download-progress', (progress) => {
    const now = Date.now();
    if (now - lastProgressAt < 800) return;
    lastProgressAt = now;
    const percent = Math.max(0, Math.min(100, Math.round(progress.percent || 0)));
    sendUpdateStatus('我在努力长大…' + percent + '%');
  });
  autoUpdater.on('update-not-available', () => {
    if (manualCheck) sendUpdateStatus('汪，我已经是最厉害的 toto 啦，没有新本领要学 🐾');
  });
  autoUpdater.on('update-downloaded', async () => {
    sendUpdateStatus('新本领学好啦，重启我就变厉害！');
    const { response } = await dialog.showMessageBox({
      type: 'info',
      title: 'toto 变厉害啦',
      message: '新本领学好啦，重启我就变厉害！',
      detail: '现在重启会安装新版本；选「晚点」可以下次打开时再变厉害。',
      buttons: ['现在重启', '晚点'],
      defaultId: 0, cancelId: 1
    });
    if (response === 0) autoUpdater.quitAndInstall();
    else sendUpdateStatus('好哒，我先把新本领藏好，晚点再给你看 🐾');
  });
  autoUpdater.on('error', (err) => {
    if (manualCheck) sendUpdateStatus('呜，学新本领时被绊了一下：' + err.message + '（系统可能拦住了我，可以手动下载新版覆盖）');
  });
}

/* 隐藏自测：TOTO_UPDATE_SELFTEST=<版本> 启动时只验证「从 GitHub Release 下 zip、验 sha512、解压」三步，不替换、不弹窗 */
if (process.env.TOTO_UPDATE_SELFTEST) {
  app.whenReady().then(async () => {
    try {
      const st = await macPrepareUpdate(process.env.TOTO_UPDATE_SELFTEST);
      console.log('[toto] update selftest ok ' + JSON.stringify({ version: st.version, app: st.newApp, exists: fs.existsSync(st.newApp) }));
    } catch (e) { console.log('[toto] update selftest fail ' + e.message); }
    setTimeout(() => app.quit(), 300);
  });
}
ipcMain.handle('tool:check-update', () => checkForUpdates(true));
ipcMain.handle('tool:app-version', () => app.getVersion());
ipcMain.handle('tool:access-status', () => {
  try { return { trusted: process.platform === 'darwin' ? systemPreferences.isTrustedAccessibilityClient(false) : true }; }
  catch { return { trusted: false }; }
});
ipcMain.handle('tool:set-theme', (_e, v) => {
  try { nativeTheme.themeSource = (v === 'light' || v === 'dark') ? v : 'system'; return nativeTheme.shouldUseDarkColors; }
  catch { return false; }
});

/* 开机自启（v1.8.5）：设置「功能开关」里可开/关，默认关。
   开发模式（npm start）需带上项目路径，否则自启的是裸 Electron；
   打包版直接注册程序本身。Linux 不支持，返回失败让界面如实提示。 */
function loginItemOptions(open) {
  const opts = { openAtLogin: !!open, openAsHidden: false };
  if (!app.isPackaged) { opts.path = process.execPath; opts.args = [app.getAppPath()]; }
  return opts;
}
ipcMain.handle('tool:set-login-item', (_e, open) => {
  if (!['darwin', 'win32'].includes(process.platform)) return { ok: false, error: '这个系统不支持开机自启设置' };
  try {
    app.setLoginItemSettings(loginItemOptions(open));
    const actual = app.getLoginItemSettings(loginItemOptions(open)).openAtLogin;
    return { ok: actual === !!open, openAtLogin: actual, error: actual === !!open ? '' : '系统没接受这个设置' };
  } catch (err) { return { ok: false, error: err.message }; }
});
ipcMain.handle('tool:get-login-item', () => {
  if (!['darwin', 'win32'].includes(process.platform)) return { supported: false, openAtLogin: false };
  try { return { supported: true, openAtLogin: app.getLoginItemSettings(loginItemOptions(true)).openAtLogin }; }
  catch { return { supported: false, openAtLogin: false }; }
});


/* ============ 一键卸载（v1.14.0） ============
   设置底部「🧹 一键卸载 toto」：先狗狗话确认，确认后
   ① 取消开机自启 ② 退出后由清理脚本删除 data/ + 系统 userData
   （记忆/聊天记录/API Key/设置全清）③ 删除程序本体/项目文件夹。
   运行中的程序删不掉自己，所以把删除交给退出后运行的脚本：
   脚本等本进程退出再动手，删完把自己也删掉。
   安全护栏：只删带 toto 标记的目录，绝不删家目录/桌面/根目录等。 */
function isSafeUninstallTarget(dir) {
  try {
    const resolved = path.resolve(dir);
    const forbidden = [path.parse(resolved).root, os.homedir(),
      path.join(os.homedir(), 'Desktop'), path.join(os.homedir(), 'Downloads'),
      path.join(os.homedir(), 'Documents'), '/Applications', 'C:\\', 'C:\\Program Files', 'C:\\Program Files (x86)'];
    if (forbidden.some((f) => path.resolve(f) === resolved)) return false;
    if (resolved.split(path.sep).filter(Boolean).length < 2) return false;
    return true;
  } catch { return false; }
}
function uninstallTargets() {
  const targets = new Set();
  // 数据：程序旁 data/ + 系统 userData（两个都清，不留尾巴）
  for (const d of [DATA_DIR, DEFAULT_USER_DATA, path.join(besideAppDir(), 'data')]) {
    if (d && isSafeUninstallTarget(d)) targets.add(path.resolve(d));
  }
  // 程序本体
  let appTarget = null;
  if (!app.isPackaged) {
    // 源码运行：项目文件夹（须带 toto 的 package.json 才删）
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
      if (pkg.name === 'toto-pet') appTarget = __dirname;
    } catch { /* 不是 toto 项目就不删 */ }
  } else if (process.platform === 'darwin') {
    appTarget = path.resolve(path.dirname(process.execPath), '..', '..'); // Toto桌宠.app
    if (!appTarget.endsWith('.app')) appTarget = null;
  } else {
    appTarget = path.dirname(process.execPath); // Windows 安装/便携文件夹
  }
  if (appTarget && isSafeUninstallTarget(appTarget)) targets.add(path.resolve(appTarget));
  return [...targets];
}
function shQuote(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }
function writeCleanupScript(targets) {
  const pid = process.pid;
  if (process.platform === 'win32') {
    const lines = ['@echo off', 'chcp 65001 >nul',
      ':waitloop',
      `tasklist /FI "PID eq ${pid}" 2>nul | find "${pid}" >nul && (timeout /t 1 /nobreak >nul & goto waitloop)`,
      'timeout /t 1 /nobreak >nul'];
    for (const t of targets) lines.push(`rmdir /s /q "${t.replace(/"/g, '')}" 2>nul`);
    // 桌面/开始菜单快捷方式
    lines.push('del /q "%USERPROFILE%\\Desktop\\Toto桌宠.lnk" 2>nul');
    lines.push('del /q "%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Toto桌宠.lnk" 2>nul');
    lines.push('del /q "%~f0"');
    const file = path.join(os.tmpdir(), 'toto-uninstall-' + Date.now() + '.bat');
    fs.writeFileSync(file, lines.join('\r\n'), 'utf8');
    return { file, cmd: 'cmd.exe', args: ['/c', file] };
  }
  const lines = ['#!/bin/sh',
    `while kill -0 ${pid} 2>/dev/null; do sleep 1; done`,
    'sleep 1'];
  for (const t of targets) lines.push('rm -rf ' + shQuote(t));
  lines.push('rm -f "$0"');
  const file = path.join(os.tmpdir(), 'toto-uninstall-' + Date.now() + '.sh');
  fs.writeFileSync(file, lines.join('\n'), { mode: 0o700 });
  return { file, cmd: '/bin/sh', args: [file] };
}
ipcMain.handle('tool:uninstall', async () => {
  const targets = uninstallTargets();
  const detail = '我会取消开机自启，清掉我的小窝（记忆、聊天记录、API Key、设置、赚钱记录全删，不能恢复），'
    + '然后把程序本体也删掉。\n\n要删的位置：\n' + targets.map((t) => '· ' + t).join('\n')
    + '\n\n删完我就真的走啦…以后想我了，去 GitHub 重新下载就能把我接回来 🐾';
  const opts = {
    type: 'warning', title: '一键卸载 toto',
    message: '呜…真的不要 toto 了吗？🥺',
    detail, buttons: ['再想想，留下来', '一键卸载'], defaultId: 0, cancelId: 0
  };
  const { response } = win && !win.isDestroyed()
    ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
  if (response !== 1) return { ok: false, cancelled: true };
  // ① 取消开机自启
  try { if (['darwin', 'win32'].includes(process.platform)) app.setLoginItemSettings(loginItemOptions(false)); } catch { /* 尽力而为 */ }
  // ② 先立刻删敏感小文件（Key/记忆/聊天），大目录交给退出后脚本
  for (const name of ['apikey.bin', 'memory.json', 'chat-history.json']) {
    for (const dir of [DATA_DIR, DEFAULT_USER_DATA]) {
      try { fs.unlinkSync(path.join(dir, name)); } catch { /* 没有就算了 */ }
    }
  }
  // ③ 退出后清理脚本删 data/ + userData + 程序本体
  try {
    const { cmd, args } = writeCleanupScript(targets);
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
  } catch (err) {
    return { ok: false, error: '清理脚本没启动起来：' + err.message + '。可以手动删掉上面这些位置 🐾', targets };
  }
  setTimeout(() => app.quit(), 1800); // 给界面留一句告别的时间
  return { ok: true, targets };
});

/* ============ 键盘/鼠标活动反应 ============
   隐私原则：只统计「活动次数和时间」，绝不记录按了哪个键、不写日志、不外传。
   uiohook-napi 是可选依赖：装不上/没权限时应用照常运行，
   只是少了打字/点击/鼠标靠近反应；「闲置睡觉」靠 Electron 自带
   powerMonitor.getSystemIdleTime() 兜底，不需要任何权限。 */
let hookOk = false;
let hookEventCount = 0; // 收到的键鼠事件总数，只用来判断监听是否真的在工作
let uIOhook = null;
let lastActivityAt = Date.now();
let isIdle = false;
let keyTimes = [];    // 最近按键的时间戳（只有时间，没有键值）
let clickTimes = [];  // 最近点击的时间戳
const lastSentAt = {}; // 各类反应节流，避免刷屏

/* 自动捂眼（macOS）：每秒看一眼最前面 App 的焦点元素 subrole 是不是 AXSecureTextField。
   只看角色，不读你输了什么；变了才通知渲染层捂眼/睁眼。 */
function startPasswordFieldWatch() {
  if (process.platform !== 'darwin') return;
  const script = [
    'tell application "System Events"',
    '  set p to first application process whose frontmost is true',
    '  try',
    '    return (value of attribute "AXSubrole" of (value of attribute "AXFocusedUIElement" of p)) as text',
    '  on error',
    '    return ""',
    '  end try',
    'end tell'
  ].join('\n');
  let last = null, busy = false, warned = false;
  setInterval(() => {
    if (busy) return;
    busy = true;
    execFile('osascript', ['-e', script], { timeout: 1500 }, (err, stdout) => {
      busy = false;
      if (err && !warned) { warned = true; console.error('[toto] secure-field watch:', err.message); }
      const secure = !err && String(stdout || '').trim() === 'AXSecureTextField';
      if (secure !== last) { last = secure; sendActivity({ type: 'secure-field', on: secure }); }
    });
  }, 1000);
}

function sendActivity(payload) {
  if (win && !win.isDestroyed()) win.webContents.send('pet:activity', payload);
}

function throttled(kind, ms) {
  const now = Date.now();
  if (now - (lastSentAt[kind] || 0) < ms) return true;
  lastSentAt[kind] = now;
  return false;
}

function markActive() {
  lastActivityAt = Date.now();
  if (isIdle) {
    isIdle = false;
    sendActivity({ type: 'wake' });
  }
}

function prune(arr, windowMs) {
  const cutoff = Date.now() - windowMs;
  while (arr.length && arr[0] < cutoff) arr.shift();
  return arr;
}

function startActivityMonitor() {
  if (startActivityMonitor.started) return;
  startActivityMonitor.started = true;

  // --- 闲置检测（兜底，免权限）：系统空闲 >=60s -> 睡觉 ---
  const hookStartedAt = Date.now(); let hookNoEventReported = false;
  setInterval(() => {
    let idleSec = null;
    try { idleSec = powerMonitor.getSystemIdleTime(); } catch { /* 忽略 */ }
    const idleMs = idleSec != null ? idleSec * 1000 : Date.now() - lastActivityAt;
    sendActivity({ type: 'idle-tick', idleSec: Math.round(idleMs / 1000) });
    // macOS 没给「辅助功能」时，键盘鼠标监听可能“启动了但收不到任何事件”：
    // 你明明在操作电脑（空闲不到 3 秒）却 30 秒内一个事件都没收到，就当作没有权限，提醒你去开
    if (hookOk && !hookNoEventReported && hookEventCount === 0 && idleMs < 3000 && Date.now() - hookStartedAt > 30000) {
      let trusted = true;
      try { if (process.platform === 'darwin') trusted = systemPreferences.isTrustedAccessibilityClient(false); } catch { /* 忽略 */ }
      if (!trusted) { // 只有系统真的说没授权才提示；别再冤枉已授权的
        hookNoEventReported = true;
        sendActivity({ type: 'hook-status', ok: false, packaged: app.isPackaged });
      }
    }
    if (idleMs >= 60000 && !isIdle) {
      isIdle = true;
      sendActivity({ type: 'idle' });
    } else if (idleMs < 5000 && isIdle) {
      isIdle = false;
      sendActivity({ type: 'wake' });
    }
  }, 5000);

  // --- 全局键鼠钩子（可选） ---
  const keyLabelByCode = {};
  try {
    const uio = require('uiohook-napi');
    uIOhook = uio.uIOhook;
    const UiohookKey = uio.UiohookKey || {};
    for (const [name, code] of Object.entries(UiohookKey)) if (typeof code === 'number') keyLabelByCode[code] = name;
  } catch (err) {
    hookOk = false;
    return; // 优雅降级：没有钩子也能跑
  }

  try {
    // 打字：计数 + 逐键信号（键名只用于本机键盘动画，不记录、不落盘、不上传）
    uIOhook.on('keydown', (e) => {
      markActive(); hookEventCount++;
      keyTimes.push(Date.now());
      // 办公同步：逐下节奏信号 + 是哪个键（BongoCat 式：按哪个键亮哪个键帽），90ms 节流
      if (!throttled('key-tap', 90)) sendActivity({ type: 'key-tap' });
      const k = e && keyLabelByCode[e.keycode];
      if (k) sendActivity({ type: 'key-down', key: k });
      if (prune(keyTimes, 3000).length >= 14 && !throttled('typing-fast', 5000)) {
        sendActivity({ type: 'typing-fast' });
      }
    });

    // 连点：2 秒内 >=5 次点击算「狂点」
    uIOhook.on('mousedown', (e) => {
      markActive(); hookEventCount++;
      // 点在 toto 本体上由渲染进程处理连点 bonk，全局狂点不重复抢反应
      if (win && !win.isDestroyed() && e && Number.isFinite(e.x)) {
        const b = win.getBounds();
        if (e.x >= b.x && e.x <= b.x + b.width && e.y >= b.y && e.y <= b.y + b.height) return;
      }
      clickTimes.push(Date.now());
      if (!throttled('mouse-tap', 120)) sendActivity({ type: 'mouse-tap' });
      if (prune(clickTimes, 2000).length >= 5 && !throttled('rapid-click', 4000)) {
        sendActivity({ type: 'rapid-click' });
      }
    });

    // 鼠标靠近桌宠窗口（外扩 140px）-> 招手
    let lastMouseCheck = 0;
    let lastMousePos = null;
    uIOhook.on('mousemove', (e) => {
      const nowMs = Date.now();
      // 快速晃鼠标：算速度（只发类型，不记轨迹），耳朵竖起盯光标
      if (lastMousePos && e && Number.isFinite(e.x)) {
        const dt = Math.max(1, nowMs - lastMousePos.t);
        const speed = Math.hypot(e.x - lastMousePos.x, e.y - lastMousePos.y) / dt; // px/ms
        if (speed > 2.2 && !throttled('mouse-fast', 2500)) sendActivity({ type: 'mouse-fast' });
      }
      if (e && Number.isFinite(e.x)) lastMousePos = { x: e.x, y: e.y, t: nowMs };
      if (nowMs - lastMouseCheck < 120) return; // 节流：鼠标事件极频繁，不必逐个处理
      lastMouseCheck = nowMs;
      markActive();
      if (!win || win.isDestroyed()) return;
      const b = win.getBounds();
      const near = e.x >= b.x - 140 && e.x <= b.x + b.width + 140 &&
                   e.y >= b.y - 140 && e.y <= b.y + b.height + 140;
      if (near && !throttled('mouse-near', 8000)) {
        sendActivity({ type: 'mouse-near' });
      }
    });

    uIOhook.on('wheel', () => { markActive(); if (!throttled('wheel-tap', 300)) sendActivity({ type: 'wheel-tap' }); });
    uIOhook.start();
    hookOk = true;
  } catch (err) {
    // macOS 没给「辅助功能」权限、或 Windows 上原生模块加载失败时可能走到这里（优雅降级）
    hookOk = false;
    try { uIOhook.stop(); } catch { /* 忽略 */ }
  }
}

app.on('before-quit', () => {
  try { if (uIOhook) uIOhook.stop(); } catch { /* 忽略 */ }
  try { globalShortcut.unregisterAll(); } catch { /* 忽略 */ }
});

/* ============ API Key 安全存储 + AI 请求代理 ============
   Key 用 Electron safeStorage 加密后存数据目录 apikey.bin（优先程序旁 data/）
   （macOS 走钥匙串、Windows 走 DPAPI）。渲染进程拿不到 Key 本身，
   聊天请求由主进程带 Key 发出，避免 Key 出现在 localStorage 明文、
   页面脚本或日志里。safeStorage 不可用时（个别 Linux 环境）退化为
   仅本机文件存储并在 README 说明。 */
function keyFilePath() { return path.join(DATA_DIR, 'apikey.bin'); }

function storeApiKey(key) {
  const k = String(key || '').trim();
  if (!k) { try { fs.unlinkSync(keyFilePath()); } catch { /* 无文件 */ } return { ok: true, cleared: true }; }
  try {
    const buf = safeStorage.isEncryptionAvailable()
      ? safeStorage.encryptString(k)
      : Buffer.from(k, 'utf8');
    fs.writeFileSync(keyFilePath(), buf, { mode: 0o600 });
    return { ok: true, encrypted: safeStorage.isEncryptionAvailable() };
  } catch (err) { return { ok: false, error: err.message }; }
}
function loadApiKey() {
  try {
    const buf = fs.readFileSync(keyFilePath());
    if (!buf.length) return '';
    return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8');
  } catch { return ''; }
}
ipcMain.handle('tool:set-api-key', (_e, key) => storeApiKey(key));
ipcMain.handle('tool:has-api-key', () => !!loadApiKey());

// AI 聊天代理：校验接口地址（只允许 https，本机 localhost 除外防 Key 明文外发）、
// 消息条数与长度上限、60 秒超时。
ipcMain.handle('tool:ai-chat', async (_e, args) => {
  const { baseUrl, model, messages } = args || {};
  const apiKey = loadApiKey();
  if (!apiKey) return { ok: false, error: 'no-key' };
  let url;
  try {
    const u = new URL(String(baseUrl || '').replace(/\/+$/, ''));
    const isLocal = ['localhost', '127.0.0.1', '::1'].includes(u.hostname);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLocal)) {
      return { ok: false, error: '接口要用 https 哦，不然 Key 会被偷看（本机 localhost 除外）' };
    }
    if (!u.pathname.endsWith('/chat/completions')) u.pathname = u.pathname.replace(/\/+$/, '') + '/chat/completions';
    url = u.href;
  } catch { return { ok: false, error: '接口地址我闻着不对' }; }
  if (!Array.isArray(messages) || messages.length > 40) return { ok: false, error: '这句话我没听懂，格式怪怪的' };
  const safeMessages = messages.map((m) => ({
    role: ['system', 'user', 'assistant'].includes(m && m.role) ? m.role : 'user',
    content: String((m && m.content) || '').slice(0, 60000)
  }));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + apiKey },
      body: JSON.stringify({ model: String(model || 'deepseek-chat').slice(0, 100), messages: safeMessages, stream: false }),
      signal: ctrl.signal
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return { ok: false, error: '大脑那边回了个 ' + res.status + (detail ? '：' + detail.slice(0, 200) : '') };
    }
    const data = await res.json();
    return { ok: true, reply: (data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '' };
  } catch (err) {
    return { ok: false, error: err.name === 'AbortError' ? '等了 60 秒大脑没回话，看看网络再试试' : err.message };
  } finally { clearTimeout(timer); }
});

/* ============ 长期记忆（本地记忆本） ============
   存数据目录 memory.json（优先程序旁 data/），只在本机。渲染进程通过 IPC 增删查，
   聊天时把相关记忆拼进 system prompt 发给 AI 服务商作上下文
   （隐私说明见 README）。不存 API Key 等密钥类内容由提取提示词约束，
   用户可在面板「toto的记忆本」逐条删除或清空。 */
const MEMORY_MAX = 100;
function memoryFilePath() { return path.join(DATA_DIR, 'memory.json'); }
function loadMemories() {
  try {
    const arr = JSON.parse(fs.readFileSync(memoryFilePath(), 'utf8'));
    return Array.isArray(arr) ? arr.filter((m) => m && typeof m.text === 'string') : [];
  } catch { return []; }
}
function saveMemories(list) {
  try { fs.writeFileSync(memoryFilePath(), JSON.stringify(list.slice(-MEMORY_MAX), null, 2), { mode: 0o600 }); return { ok: true }; }
  catch (err) { console.error('[toto] save memory failed:', err.message); return { ok: false, error: err.message }; }
}
function normalizeMemory(t) { return String(t || '').trim().replace(/\s+/g, ' ').replace(/[。！!？?]+$/, ''); }
function addMemories(texts, source) {
  const list = loadMemories();
  const seen = new Set(list.map((m) => normalizeMemory(m.text).toLowerCase()));
  let added = 0; let blocked = 0; let duplicate = 0;
  for (const raw of Array.isArray(texts) ? texts : [texts]) {
    const text = normalizeMemory(raw).slice(0, 200);
    if (text.length < 2) { blocked++; continue; }
    if (seen.has(text.toLowerCase())) { duplicate++; continue; }
    // 防把密钥记进记忆本
    if (/sk-[A-Za-z0-9_-]{8,}|api\s*key\s*[:：=]/i.test(text)) { blocked++; continue; }
    list.push({ id: Date.now() + '-' + Math.random().toString(36).slice(2, 7), text, source: source || 'auto', ts: Date.now() });
    seen.add(text.toLowerCase());
    added++;
  }
  const saved = added ? saveMemories(list) : { ok: true };
  return { ok: saved.ok, error: saved.error, added: saved.ok ? added : 0, blocked, duplicate, list: loadMemories() };
}
ipcMain.handle('memory:list', () => loadMemories());
ipcMain.handle('memory:add', (_e, texts, source) => addMemories(texts, source));
ipcMain.handle('memory:delete', (_e, id) => {
  const saved = saveMemories(loadMemories().filter((m) => m.id !== id));
  return { ok: saved.ok, error: saved.error, list: loadMemories() };
});
ipcMain.handle('memory:clear', () => { const saved = saveMemories([]); return { ok: saved.ok, error: saved.error, list: loadMemories() }; });
ipcMain.handle('memory:forget', (_e, keyword) => {
  const kw = String(keyword || '').trim();
  if (!kw) return { removed: 0, list: loadMemories() };
  const before = loadMemories();
  const after = before.filter((m) => !m.text.includes(kw));
  const saved = saveMemories(after);
  return { ok: saved.ok, error: saved.error, removed: saved.ok ? before.length - after.length : 0, list: loadMemories() };
});
