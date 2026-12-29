#!/usr/bin/env node
/* toto 桌宠自检（npm run check）
   发版前跑一遍，全绿再打包。检查的都是「静态就能发现、但一跑就炸」的那类问题：
   语法、版本号一致性、IPC 契约、素材引用、逐帧动画缺帧、DOM 引用、打包/更新配置。
   零依赖，只用 Node 内置模块。 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(ROOT, p));

let failures = 0;
let warnings = 0;
const ok = (m) => console.log('  \u2705 ' + m);
const bad = (m) => { failures++; console.log('  \u274c ' + m); };
const soft = (m) => { warnings++; console.log('  \u26a0\ufe0f  ' + m); };
const section = (t) => console.log('\n' + t);

/* ---------- 1 语法 ---------- */
section('1 · 语法');
for (const f of ['main.js', 'preload.js', 'src/renderer.js', 'src/clips.js', 'tools/check.js']) {
  if (!exists(f)) { bad(f + ' 不存在'); continue; }
  try { new vm.Script(read(f), { filename: f }); ok(f); }
  catch (e) { bad(f + ' → ' + e.message); }
}

/* ---------- 2 版本号 ---------- */
section('2 · 版本号');
const pkg = JSON.parse(read('package.json'));
if (!/^\d+\.\d+\.\d+$/.test(pkg.version)) bad('package.json version 不是纯 semver：' + pkg.version);
else ok('package.json = ' + pkg.version);
if (/-/.test(pkg.version)) soft('version 带预发布后缀，electron-updater 的版本比较会不稳');
for (const f of ['main.js', 'preload.js']) {
  const m = read(f).match(/^\/\/ toto桌宠 (v[\d.]+)/);
  if (!m) soft(f + ' 头注释没有版本号');
  else if (m[1] !== 'v' + pkg.version) bad(`${f} 头注释 ${m[1]} ≠ v${pkg.version}`);
  else ok(f + ' 头注释一致');
}

/* ---------- 3 IPC 契约 ---------- */
section('3 · IPC 契约');
const mainSrc = read('main.js');
const preSrc = read('preload.js');
const handled = new Set([...mainSrc.matchAll(/ipcMain\.(?:handle|on)\(\s*['"]([^'"]+)/g)].map((m) => m[1]));
const invoked = new Set([...preSrc.matchAll(/ipcRenderer\.(?:invoke|send)\(\s*['"]([^'"]+)/g)].map((m) => m[1]));
const orphanInvoke = [...invoked].filter((c) => !handled.has(c));
const orphanHandle = [...handled].filter((c) => !invoked.has(c));
if (orphanInvoke.length) bad('preload 调用但主进程没注册：' + orphanInvoke.join(', '));
else ok(`preload 调用的 ${invoked.size} 个通道全部有主进程处理`);
if (orphanHandle.length) soft('主进程注册但 preload 未暴露：' + orphanHandle.join(', '));
const pushed = new Set([...mainSrc.matchAll(/webContents\.send\(\s*['"]([^'"]+)/g)].map((m) => m[1]));
const listened = new Set([...preSrc.matchAll(/ipcRenderer\.on\(\s*['"]([^'"]+)/g)].map((m) => m[1]));
const orphanPush = [...pushed].filter((c) => !listened.has(c));
if (orphanPush.length) bad('主进程推送但 preload 没监听：' + orphanPush.join(', '));
else ok(`主进程推送的 ${pushed.size} 个事件全部有监听`);

/* ---------- 4 素材引用 ---------- */
section('4 · 素材引用');
const assetRefs = new Set();
for (const f of ['src/renderer.js', 'src/index.html', 'src/styles.css', 'src/clips.js']) {
  const src = read(f);
  for (const m of src.matchAll(/assets\/([A-Za-z0-9_\-.\/]+\.(?:png|jpg|jpeg|webp|gif|webm|mp4|svg))/g)) assetRefs.add(m[1]);
}
const missingAssets = [...assetRefs].filter((r) => !exists(path.join('assets', r)));
if (missingAssets.length) bad('引用了不存在的素材：' + missingAssets.join(', '));
else ok(`${assetRefs.size} 个静态素材引用全部存在`);

/* ---------- 5 逐帧动画缺帧 ---------- */
/* 已知缺口：这些帧图还没画出来，代码里有优雅回退（走静态图），
   所以只提醒不判失败。补完素材后从这里删掉即可自动转成通过。 */
const KNOWN_GAPS = { surprised: '等 8 帧定版惊讶图，或先用 tools/clip.py 从绿幕视频抠成 webm' };

section('5 · 逐帧动画');
const frameBlock = read('src/renderer.js').match(/const FRAME_ANIMS = \{[\s\S]*?\n\};/);
if (!frameBlock) bad('找不到 FRAME_ANIMS 定义');
else {
  const anims = [...frameBlock[0].matchAll(/^\s{2}(\w+):\s*\{\s*count:\s*(\d+)/gm)].map((m) => [m[1], Number(m[2])]);
  let broken = 0;
  for (const [name, count] of anims) {
    const miss = [];
    for (let i = 1; i <= count; i++) if (!exists(path.join('assets', `${name}${i}.png`))) miss.push(i);
    if (!miss.length) continue;
    if (KNOWN_GAPS[name]) soft(`${name} 缺第 ${miss.join('/')} 帧（已知缺口：${KNOWN_GAPS[name]}）`);
    else { broken++; bad(`${name} 缺第 ${miss.join('/')} 帧（声明 ${count} 帧）`); }
  }
  if (!broken) ok(`${anims.length} 组逐帧动画没有未知缺帧`);
}

/* ---------- 6 透明视频片段 ---------- */
section('6 · 透明视频片段');
const clipsSrc = read('src/clips.js');
const clipNames = [...clipsSrc.matchAll(/(\w+):\s*'([^']+)'/g)].map((m) => [m[1], m[2]]);
if (!clipNames.length) soft('clips.js 里没有登记任何片段（全部走帧图回退）');
for (const [name, rel] of clipNames) {
  const p = rel.replace(/^\.\.\//, '');
  if (!exists(p)) bad(`片段 ${name} → ${p} 不存在`);
  else ok(`片段 ${name} → ${p}`);
}
for (const need of ['pick', 'drop']) {
  if (!clipNames.some(([n]) => n === need)) soft(`代码里会调 startClip('${need}')，但 clips.js 没登记 → 该动作只能走静态回退`);
}

/* ---------- 7 DOM 引用 ---------- */
section('7 · DOM 引用');
const html = read('src/index.html');
const htmlIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
const rendererSrc = read('src/renderer.js');
const usedIds = new Set([...rendererSrc.matchAll(/(?:\$|getElementById)\(\s*'([a-zA-Z][\w-]*)'\s*\)/g)].map((m) => m[1]));
const ghostIds = [...usedIds].filter((id) => !htmlIds.has(id));
if (ghostIds.length) bad('renderer 取了 HTML 里不存在的元素：' + ghostIds.join(', '));
else ok(`renderer 引用的 ${usedIds.size} 个元素全部存在`);

/* ---------- 8 打包/更新配置 ---------- */
section('8 · 打包/更新配置');
const b = pkg.build || {};
if (!Array.isArray(b.publish) || !b.publish.length) bad('没有配置 publish，electron-updater 无法自动更新');
else ok('publish 已配置：' + b.publish.map((x) => x.provider).join(', '));
const unpack = b.asarUnpack || [];
if (!unpack.some((x) => /node_modules|\.node/.test(x))) soft('asarUnpack 没有解包原生模块（uiohook 等）');
else ok('asarUnpack 解包了原生模块');

/* ---------- 总结 ---------- */
console.log('\n' + '─'.repeat(48));
console.log(failures ? `❌ 有 ${failures} 项必须修，${warnings} 项提醒` : `✅ 全部通过${warnings ? `（${warnings} 项提醒）` : ''}`);
process.exitCode = failures ? 1 : 0;
