#!/usr/bin/env node
// toto UI QA — 改完 UI 后跑一遍：连 9222 里的 toto 渲染进程，做可复现的几何 / 颜色检查。
// 前置：/Applications/Toto桌宠.app 以 --remote-debugging-port=9222 在跑。
// 用法：node tools/ui-qa.mjs [--json] [--single]
//   默认自动切 light + dark 各验一遍（CDP Emulation，不改用户主题）；--single 只验当前主题
//   退出码 0=通过（允许 note） 1=有 FAIL 2=连不上
const CDP = process.env.TOTO_CDP || 'http://127.0.0.1:9222';
const asJson = process.argv.includes('--json');

const PROBE = String.raw`
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const R = [], N = [];
  const add = (name, ok, detail) => R.push({ name, ok: !!ok, detail: detail || '' });
  const note = (name, detail) => N.push({ name, detail: detail || '' });
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1; };

  if (typeof panelOpen !== 'undefined' && !panelOpen) { togglePanel(true); await wait(900); }

  // 1) 不横向溢出
  const hs = document.documentElement.scrollWidth - innerWidth;
  add('无横向溢出', hs <= 0, hs + 'px');

  // 2) 头部 5 个按钮：都是 SVG、互不重样（曾被用户抓包：设置齿轮长得和主题的太阳一样）
  const ids = ['btn-rail','btn-theme','btn-settings','btn-collapse','btn-panel-close'];
  const H = ids.map((id) => (document.getElementById(id) || {}).innerHTML || '');
  add('头部按钮都是 SVG', H.every((h) => /<svg/i.test(h)), ids.filter((id, i) => !/<svg/i.test(H[i])).join(', ') || '5/5');
  const dup = [];
  for (let i = 0; i < H.length; i++) for (let j = i + 1; j < H.length; j++) if (H[i] && H[i] === H[j]) dup.push(ids[i] + ' = ' + ids[j]);
  add('头部图标不重样', dup.length === 0, dup.join(' ') || '5 个各不同');

  // 3) 打开设置抽屉，量 28 个开关（会临时展开所有 details，测完恢复）
  try { if (typeof closeDrawer === 'function') closeDrawer(true); } catch (e) {}
  openSettingsDrawer(); await wait(500);
  const ds = [...document.querySelectorAll('#settings details')];
  const dopen = ds.map((d) => d.open);
  ds.forEach((d) => { d.open = true; });
  await wait(120);
  // 账号与连接：Key 状态 + 测试连接按钮（QA 不真点，免得每次跑都发一次请求）
  const ctState = document.getElementById('conn-test-state');
  const ctBtn = document.getElementById('btn-test-conn');
  const ctr = ctBtn ? ctBtn.getBoundingClientRect() : null;
  add('账号与连接有 Key 状态 + 测试连接按钮', !!ctState && !!ctBtn && /Key/.test(ctState.textContent || '') && (ctBtn.textContent || '').trim() === '测试连接' && !!ctr && ctr.width > 0 && ctr.height >= 24, ctState ? ctState.textContent + ' · btn ' + (ctr ? Math.round(ctr.width) + '×' + Math.round(ctr.height) : 'hidden') : 'no row');
  // 设置按钮配色统一：保存设置 = 其它按钮（不能是玻璃棕 #C98A4B；亮色也不能是旧绿字/旧绿边）
  const saveCS = getComputedStyle(document.getElementById('btn-save-settings'));
  const delCS = getComputedStyle(document.getElementById('btn-delete-key'));
  const sameBtnColor = saveCS.backgroundColor === delCS.backgroundColor && saveCS.color === delCS.color && saveCS.borderTopColor === delCS.borderTopColor;
  const oldColor = /rgb\(201, 138, 75\)/.test(saveCS.backgroundColor) || /rgb\(201, 138, 75\)/.test(saveCS.borderTopColor) || /rgb\(36, 53, 44\)/.test(delCS.color) || /rgb\(220, 235, 210\)/.test(delCS.borderTopColor);
  add('设置按钮配色统一（保存设置=其它按钮，无棕色/旧绿）', sameBtnColor && !oldColor, 'save ' + saveCS.backgroundColor + ' / ' + saveCS.color + ' / ' + saveCS.borderTopColor + ' · del ' + delCS.backgroundColor + ' / ' + delCS.color + ' / ' + delCS.borderTopColor);
  add('反馈可直达（bridge.sendFeedback 已接上）', !!(window.petBridge && typeof window.petBridge.sendFeedback === 'function'), window.petBridge && typeof window.petBridge.sendFeedback === 'function' ? 'ok' : 'missing');

  const rows = [...document.querySelectorAll('#settings .switch-row')].filter(vis);
  let worst = 0; const badRows = [];
  for (const row of rows) {
    const b = row.querySelector('b'), sw = row.querySelector('input.switch');
    if (!b || !sw) continue;
    // <b> 是 grid item（blockified），getClientRects 只有整块 → 用 line-height 取第一行
    const br = b.getBoundingClientRect();
    const lh = Math.min(br.height, parseFloat(getComputedStyle(b).lineHeight) || br.height);
    const sr = sw.getBoundingClientRect();
    const d = Math.abs((sr.top + sr.height / 2) - (br.top + lh / 2));
    worst = Math.max(worst, d);
    if (d > 1) badRows.push(b.textContent.slice(0, 10) + ' ' + d.toFixed(1));
  }
  add('开关中心 = 标题第一行中心', badRows.length === 0 && rows.length > 0,
    rows.length + ' 个 · 最大差 ' + worst.toFixed(2) + 'px' + (badRows.length ? ' · ' + badRows.slice(0, 3).join(' / ') : ''));

  const sws = rows.map((r) => r.querySelector('input.switch')).filter(Boolean);
  const kbad = [];
  for (const sw of sws) {
    const a = getComputedStyle(sw, '::after');
    const top = parseFloat(a.top), h = parseFloat(a.height), Ht = parseFloat(getComputedStyle(sw).height);
    const d = Math.abs((top + h / 2) - Ht / 2);
    if (d > 0.6) kbad.push(d.toFixed(1));
  }
  add('圆钮在轨道里垂直居中', kbad.length === 0, kbad.length ? kbad.slice(0, 4).join(', ') + 'px 偏' : sws.length + ' 个 · 上下对称');

  const hbad = [];
  for (const sw of sws) {
    if (!sw.checked) continue; // 关态圆钮贴左本来就是左 2 右 30
    const a = getComputedStyle(sw, '::after');
    const W = parseFloat(getComputedStyle(sw).width);
    const left = parseFloat(a.left), kw = parseFloat(a.width);
    const m = a.transform && a.transform !== 'none' ? a.transform.match(/matrix\(([^)]+)\)/) : null;
    const tx = m ? parseFloat(m[1].split(',')[4]) : 0;
    const right = W - (left + tx + kw);
    if (Math.abs(right - left) > 0.6) hbad.push((sw.checked ? '开' : '关') + ' 左 ' + left + ' 右 ' + right.toFixed(1));
  }
  add('圆钮（开态）右缝 = 关态左缝 2px', hbad.length === 0, hbad.slice(0, 4).join(' / ') || '左 = 右 = 2px');

  // 3b) 设置列表的层级 / 栅格（2026-12-30 详细版）
  const sms = rows.map((r) => r.querySelector('small')).filter(Boolean);
  let maxLines = 0;
  for (const sm of sms) maxLines = Math.max(maxLines, Math.round(sm.getBoundingClientRect().height / (parseFloat(getComputedStyle(sm).lineHeight) || 1)));
  add('说明文字 ≤ 2 行', maxLines <= 2, sms.length + ' 条 · 最多 ' + maxLines + ' 行');
  const redges = new Set(sws.map((x) => Math.round(x.getBoundingClientRect().right)));
  add('开关右对齐同一条竖线', redges.size === 1, [...redges].slice(0, 3).join(',') + 'px');
  const b0 = rows[0] && rows[0].querySelector('b'), s0 = sms[0];
  if (b0 && s0) add('层级：标题更大更重、说明更小更轻',
    parseFloat(getComputedStyle(b0).fontSize) > parseFloat(getComputedStyle(s0).fontSize) && +getComputedStyle(b0).fontWeight >= 600 && +getComputedStyle(s0).fontWeight <= 400,
    getComputedStyle(b0).fontSize + '/' + getComputedStyle(b0).fontWeight + ' vs ' + getComputedStyle(s0).fontSize + '/' + getComputedStyle(s0).fontWeight);
  add('开关已缩到 ≤ 44×24', parseFloat(getComputedStyle(sws[0]).width) <= 44 && parseFloat(getComputedStyle(sws[0]).height) <= 24,
    getComputedStyle(sws[0]).width + ' × ' + getComputedStyle(sws[0]).height);
  const thSeg = [...document.querySelectorAll('#theme-setting [data-theme-val]')].map((b) => b.dataset.themeVal).join(',');
  const thChecked = document.querySelectorAll('#theme-setting [data-theme-val][aria-checked="true"]').length;
  const thSw = document.querySelector('#theme-setting .theme-switch');
  add('亮暗三挡开关：左白天/中跟随系统/右黑夜', thSeg === 'light,system,dark' && thChecked === 1 && !!thSw && !!thSw.dataset.mode, thSeg + ' · checked ' + thChecked + ' · mode ' + (thSw && thSw.dataset.mode));

  // 4) 对比度：只算可见的「直接文本」节点，背景按 alpha 合成（qa-probe 不合成会误报）
  const parse = (c) => { const m = c.match(/[\d.]+/g) || []; return { r: +m[0] || 0, g: +m[1] || 0, b: +m[2] || 0, a: m[3] === undefined ? 1 : +m[3] }; };
  const comp = (t, b) => ({ r: t.r * t.a + b.r * (1 - t.a), g: t.g * t.a + b.g * (1 - t.a), b: t.b * t.a + b.b * (1 - t.a), a: 1 });
  const bgOf = (el) => { const L = []; for (let e = el; e; e = e.parentElement) { const p = parse(getComputedStyle(e).backgroundColor); if (p.a > 0) L.push(p); } let acc = { r: 255, g: 255, b: 255, a: 1 }; for (let i = L.length - 1; i >= 0; i--) acc = comp(L[i], acc); return acc; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return +(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2)); };
  const scanContrast = () => {
    const low = []; let n = 0;
    for (const el of document.querySelectorAll('#panel *')) {
      if (!vis(el)) continue;
      const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || +cs.opacity === 0) continue;
      const direct = [...el.childNodes].filter((x) => x.nodeType === 3).map((x) => x.textContent.trim()).join(' ').trim();
      if (!direct) continue;
      const fg = parse(cs.color); const bg = bgOf(el); const blended = fg.a < 1 ? comp(fg, bg) : fg;
      const cr = ratio(blended, bg); const px = parseFloat(cs.fontSize); const bold = +cs.fontWeight >= 700;
      const min = (px >= 24 || (px >= 18.66 && bold)) ? 3 : 4.5;
      n++;
      if (cr < min) low.push(direct.slice(0, 18) + ' ' + cr + ':' + min);
    }
    return { low, n };
  };
  const sc0 = scanContrast();
  add('可见文本对比度 AA', sc0.low.length === 0, sc0.n + ' 个文本节点 · ' + (sc0.low.slice(0, 4).join(' / ') || '0 个低于阈值'));
  // 自定义确认弹窗（退出/删 Key 用）：亮暗都要看得到字（曾暗色白卡浅字）
  askConfirm('确认一下', '测试文字，退出或删除前确认。', '确定'); await wait(80);
  const cTitle = document.getElementById('confirm-title'), cText = document.getElementById('confirm-text');
  const cBg = bgOf(document.querySelector('.confirm-card'));
  const ctCr = ratio(parse(getComputedStyle(cTitle).color), cBg);
  const ctTxt = ratio(parse(getComputedStyle(cText).color), cBg);
  const cCancel = getComputedStyle(document.getElementById('btn-confirm-cancel'));
  const ctCan = ratio(parse(cCancel.color), bgOf(document.getElementById('btn-confirm-cancel')));
  add('确认弹窗亮/暗都可读（标题/正文/取消按钮 AA）', ctCr >= 4.5 && ctTxt >= 4.5 && ctCan >= 4.5, 'title ' + ctCr + ' / text ' + ctTxt + ' / cancel ' + ctCan);
  settleConfirm(false); await wait(60);
  const anyMsg = document.querySelector('#messages .msg');
  add('消息不做 opacity 渐显（动画卡住会看不清）', !!anyMsg && getComputedStyle(anyMsg).animationName === 'none', anyMsg ? getComputedStyle(anyMsg).animationName : 'no message');

  // 5) 玻璃残留（结论：toto 不用 Liquid Glass）
  const bf = [...document.querySelectorAll('body *')].filter((e) => { const s = getComputedStyle(e); const v = s.backdropFilter || s.webkitBackdropFilter; return v && v !== 'none'; });
  add('无 backdrop-filter 残留', bf.length === 0, bf.slice(0, 5).map((e) => e.id || e.className).join(', ') || '0 个');

  // 6) 同心圆角：panel 22 − 抽屉内缩 10 = 抽屉 12
  const panel = document.getElementById('panel'), drawer = document.getElementById('drawer');
  const pr = parseFloat(getComputedStyle(panel).borderTopLeftRadius) || 0;
  const dr = parseFloat(getComputedStyle(drawer).borderTopLeftRadius) || 0;
  const inset = drawer.getBoundingClientRect().left - panel.getBoundingClientRect().left;
  add('抽屉圆角同心', Math.abs(dr - (pr - inset)) <= 1, '面板 ' + pr + ' − 内缩 ' + inset + ' → 抽屉 ' + dr);

  // 7) 可见控件都有可读名字
  const btn = [...document.querySelectorAll('#panel button, #panel [role=button], #panel a')].filter(vis);
  const nameless = btn.filter((b) => !((b.getAttribute('aria-label') || b.title || b.textContent || '').trim()));
  add('控件都有可读名字', nameless.length === 0, btn.length + ' 个可见控件 · 无名字 ' + nameless.length);

  // —— notes（不卡闸，但要知道）——
  const emo = /[\u{1F300}-\u{1FAFF}\u2600-\u27BF\uFE0F]/u;
  const uiText = [...document.querySelectorAll('#panel button, #panel summary, #panel legend, #panel label, #panel .hint, #panel .rail-label, #panel .section-label, #panel .tool-group-title, #panel .drawer-heading')].filter(vis);
  const emoHits = [];
  for (const e of uiText) { const t = (e.textContent || '').trim(); if (t && emo.test(t)) emoHits.push(t.replace(/\s+/g, ' ').slice(0, 22)); }
  const uniq = [...new Set(emoHits)];
  note('UI 文案里的 emoji（规则：控件/标签只留文字）', uniq.length + ' 处' + (uniq.length ? ' · ' + uniq.slice(0, 5).join(' / ') : ''));

  const green = [];
  for (const e of document.querySelectorAll('#panel *')) {
    if (!vis(e)) continue;
    const s = getComputedStyle(e);
    for (const k of ['color', 'backgroundColor', 'borderTopColor', 'boxShadow']) {
      const m = (s[k] || '').match(/rgba?\([^)]+\)/g) || [];
      for (const c of m) { const v = c.match(/[\d.]+/g).map(Number); if (v.length > 3 && v[3] < 0.02) continue; if (v[1] > v[0] + 18 && v[1] > v[2] + 18) green.push((e.id || e.className || e.tagName) + ' ' + k); }
    }
  }
  note('面板里仍偏绿的旧色', [...new Set(green)].slice(0, 6).join(' / ') || '无');
  note('可见控件数', btn.length + ' 个（头部 ' + [...document.querySelectorAll('.head-btns button')].filter(vis).length + ' / chips ' + [...document.querySelectorAll('#tool-chips .chip')].filter(vis).length + ' / 右栏 ' + [...document.querySelectorAll('#tool-rail .tool-rail-btn')].filter(vis).length + '）');

  // 8) 工作模式只在右栏；快捷栏两个 chip
  try { closeDrawer(true); } catch (e) {}
  const railWork = document.querySelector('#tool-rail [data-tool="work"]');
  const wcr = railWork ? ratio(parse(getComputedStyle(railWork).color), bgOf(railWork)) : 0;
  add('右栏工作模式按钮文字可见', wcr >= 4.5, railWork ? getComputedStyle(railWork).color + ' on ' + JSON.stringify(bgOf(railWork)) + ' = ' + wcr : 'no work btn');
  add('工作模式只留右栏（无设置开关/无 quick 抽屉/侧栏无重复入口）', !!railWork && !document.querySelector('#settings [data-feature="workScene"]') && !document.getElementById('quick') && !document.getElementById('btn-work-mode') && !document.querySelector('[data-rail="quick"]') && !document.querySelector('[data-rail="work"]'), 'rail=' + !!railWork + ' setting=' + !!document.querySelector('#settings [data-feature="workScene"]') + ' quick=' + !!document.getElementById('quick') + ' railQuick=' + !!document.querySelector('[data-rail="quick"]') + ' railWork=' + !!document.querySelector('[data-rail="work"]'));
  // 悬停短简介：主界面按钮都有 data-hint（发送除外），hover 时顶上那一栏（#persona-line）显示它
  const hbtns = [...document.querySelectorAll('#panel-head button, #tool-chips .chip, #tool-rail .tool-rail-btn, #btn-feedback-link')];
  const hinted = hbtns.filter((b) => b.dataset.hint).length;
  const sendHas = !!document.getElementById('btn-send').dataset.hint;
  add('主界面按钮都有 data-hint（发送除外）', hinted === hbtns.length && !sendHas, hinted + '/' + hbtns.length + ' · send=' + sendHas);
  const hb = document.getElementById('btn-settings'); const pl = document.getElementById('persona-line');
  const moodBeforeHover = pl.textContent;
  const tipEl = document.getElementById('hint-tip');
  const tipShown = () => !!tipEl && !tipEl.hidden && tipEl.getBoundingClientRect().width > 0;
  hb.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, clientX: 200, clientY: 120 }));
  const tipImmediate = tipShown();
  await wait(500);
  const tipAt500 = tipShown();
  await wait(650);
  const tipAfter1s = tipShown();
  const tipText = tipEl ? tipEl.textContent : '';
  const tipRect = tipEl ? tipEl.getBoundingClientRect() : null;
  const tipNear = !!tipRect && tipRect.left >= 196 && tipRect.top >= 116 && tipRect.top <= 180;
  const moodUnchanged = pl.textContent === moodBeforeHover;
  const tipCS = tipEl ? getComputedStyle(tipEl) : null;
  const tipCr = tipCS && tipEl ? ratio(parse(tipCS.color), bgOf(tipEl)) : 0;
  add('鼠标简介悬停 1 秒后才出来（1 秒前不显示）', !tipImmediate && !tipAt500 && tipAfter1s, '0ms=' + tipImmediate + ' · 500ms=' + tipAt500 + ' · 1.15s=' + tipAfter1s);
  add('悬停 1 秒后 → 鼠标旁浮层显示备注（左上角状态字不被占用）', tipAfter1s && tipText === '设置' && tipNear && moodUnchanged && tipCr >= 4.5, '浮层「' + tipText + '」@' + (tipRect ? Math.round(tipRect.left) + ',' + Math.round(tipRect.top) : '-') + ' · 状态字「' + pl.textContent + '」· 对比 ' + tipCr);
  hb.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body }));
  const tipHiddenAfter = !tipShown();
  add('移开按钮 → 浮层立刻收起，状态字一直显示心情', tipHiddenAfter && pl.textContent === lifeMood(), 'hidden=' + tipHiddenAfter + ' · 状态字「' + pl.textContent + '」');
  // 每条备注浮层贴右下角（视口边缘）也要自动翻转、不掉出屏幕（每条都要等 1 秒延迟）
  const hintFit = [];
  for (const b of hbtns) {
    b.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, clientX: innerWidth - 4, clientY: innerHeight - 4 }));
    await wait(1060);
    const r = tipEl.getBoundingClientRect();
    hintFit.push({ hint: b.dataset.hint, w: Math.round(r.width), h: Math.round(r.height), inView: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight });
    b.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body }));
    await wait(30);
  }
  const badHints = hintFit.filter((x) => !x.inView || x.h > 30);
  add('备注浮层都在视口内（靠边自动翻转）', badHints.length === 0, hintFit.length + ' 条 · 最宽 ' + Math.max(...hintFit.map((x) => x.w)) + 'px · 在视口内=' + (badHints.length === 0));
  add('主界面按钮不用原生 title（避免和浮层双 tooltip）', hbtns.every((b) => !b.hasAttribute('title')), hbtns.filter((b) => b.hasAttribute('title')).map((b) => b.id || b.dataset.tool || b.dataset.chip).join(',') || '0 个 title');
  const hrb = document.querySelector('#tool-rail [data-tool="hide"]');
  const hideHint = hrb ? (hrb.dataset.hint || '') : '';
  add('隐藏的备注教人怎么叫回（⌘⌥Q）', /⌘/.test(hideHint) && /(叫回|找回|回来)/.test(hideHint) && /⌘⌥Q/.test(hideHint) && (hrb.getAttribute('aria-label') || '') === '隐藏', hideHint + ' · aria-label=' + (hrb ? hrb.getAttribute('aria-label') : ''));
  const pbtn = document.querySelector('#tool-rail [data-tool="password"]');
  const pHint = pbtn ? (pbtn.dataset.hint || '') : '';
  add('输密码备注说明它是干嘛的（捂眼不看你的输入）', pHint.includes('捂眼') && pHint.includes('不看'), pHint);
  // 反馈：仍在最右下角单独两个字「反馈」（不是图标按钮）；悬停不等 1 秒直接显示「发我微信🫰」
  const fbIb = document.getElementById('btn-feedback-link');
  const fbHintTxt = fbIb ? (fbIb.dataset.hint || '') : '';
  const fbIsTextBtn = !!fbIb && fbIb.classList.contains('rail-feedback') && !fbIb.classList.contains('tool-rail-btn') && (fbIb.textContent || '').trim() === '反馈' && !fbIb.querySelector('svg');
  const fbIbR = fbIb.getBoundingClientRect();
  const fbAtBottomRight = fbIbR.right > innerWidth * 0.75 && fbIbR.bottom > innerHeight * 0.5;
  fbIb.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, clientX: fbIbR.left + 10, clientY: fbIbR.top + 10 }));
  await wait(80);
  const fbIbShown = !!tipEl && !tipEl.hidden && tipEl.textContent === '发我微信🫰';
  fbIb.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body }));
  await wait(30);
  add('反馈仍是右下角「反馈」两个字（非图标）：悬停不等 1 秒直接显示「发我微信🫰」', fbIsTextBtn && fbAtBottomRight && fbHintTxt === '发我微信🫰' && fbIbShown, 'textBtn=' + fbIsTextBtn + ' · bottomRight=' + fbAtBottomRight + ' · hint=' + fbHintTxt + ' · immediate=' + fbIbShown);
  // 右下角反馈：点一下弹出小气泡，里面写「发我微信」；不占底部输入框；Esc/再点关闭
  const fbBtn = document.getElementById('btn-feedback-link');
  const fbPop = document.getElementById('fb-pop');
  const chatInp = document.getElementById('chat-input');
  if (chatInp) chatInp.value = '';
  fbBtn.click(); await wait(80);
  const fbOpen = !!fbPop && !fbPop.hidden;
  const fbRect = fbPop ? fbPop.getBoundingClientRect() : null;
  const fbText = fbPop ? (fbPop.textContent || '').trim() : '';
  const fbHasInput = !!document.getElementById('fb-input');
  const fbNoPrefill = !chatInp || chatInp.value === '';
  const fbNear = !!fbRect && fbRect.right <= innerWidth && fbRect.left >= 0 && fbRect.top >= 0 && fbRect.bottom <= innerHeight;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await wait(60);
  const fbClosed = fbPop.hidden;
  const fbEcho = typeof window.petBridge.echoEffect === 'function';
  add('右下角反馈：点一下弹出小气泡写「发我微信🫰」+ 全屏回声特效已接上（不占底部输入框，Esc 关）', fbOpen && fbText === '发我微信🫰' && !fbHasInput && fbNoPrefill && fbNear && fbClosed && fbEcho, 'open=' + fbOpen + ' · text=' + fbText + ' · hasInput=' + fbHasInput + ' · near=' + fbNear + ' · escClose=' + fbClosed + ' · echo=' + fbEcho);
  add('能做什么清单已删掉 打开应用/网址 与 搜索 两条', typeof HELP_TEXT === 'string' && !/打开微信|bilibili\.com|用浏览器搜索|打开应用或网址/.test(HELP_TEXT), typeof HELP_TEXT === 'string' ? '仍含=' + /打开微信|bilibili\.com|用浏览器搜索|打开应用或网址/.test(HELP_TEXT) + ' · 行数=' + HELP_TEXT.split('\n').length : 'no HELP_TEXT');
  const chipKinds = [...document.querySelectorAll('#tool-chips .chip')].map((c) => c.dataset.chip).join(',');
  const chipSvgs = [...document.querySelectorAll('#tool-chips .chip')].every((c) => c.querySelector('svg.ico'));
  add('快捷栏只剩 能做什么 / 记忆本，且都有图标', chipKinds === 'help,memory' && chipSvgs, chipKinds + ' · 每个都有 svg=' + chipSvgs);
  add('工作模式在右栏 · 反馈在右下角', !!railWork && !!document.getElementById('btn-feedback-link'), 'work=' + !!railWork + ' feedback=' + !!document.getElementById('btn-feedback-link') + ' rail=' + [...document.querySelectorAll('#tool-rail .tool-rail-btn')].map((b) => b.dataset.tool).join('/'));
  const qsw = document.querySelector('#settings [data-feature="quietWatch"]');
  const qrb = document.querySelector('#tool-rail [data-tool="quiet"]');
  const qLabel = qrb ? qrb.querySelector('.tr-label').textContent.trim() : '';
  const qHint = qrb ? (qrb.dataset.hint || '') : '';
  add('安静：按钮只叫「安静」，解释放备注浮层（设置里无重复开关）', !qsw && !!qrb && qLabel === '安静' && (qrb.getAttribute('aria-label') || '').includes('安静') && qHint.length >= 5, qrb ? 'label=' + qLabel + ' / aria=' + qrb.getAttribute('aria-label') + ' / hint=' + qHint + ' / pressed=' + qrb.getAttribute('aria-pressed') : 'no quiet btn');
  if (typeof frameAnimReady === 'function' && !frameAnimReady('quiet')) await wait(400);
  const qaCfg = (typeof FRAME_ANIMS === 'object' && FRAME_ANIMS.quiet) || null;
  add('安静姿态素材就位：quiet1~8 八帧眨眼（8fps loop）', typeof POSES === 'object' && !!POSES.quiet && !!qaCfg && qaCfg.count === 8 && typeof frameAnimReady === 'function' && frameAnimReady('quiet'), (qaCfg ? JSON.stringify(qaCfg) : 'no config') + ' · POSES.quiet=' + (typeof POSES === 'object' && !!POSES.quiet) + ' · ready=' + (typeof frameAnimReady === 'function' && frameAnimReady('quiet')));
  // 9) 左上角状态字实时：idleSec≥600 时 1 秒内应显示「趴着等你回来」
  const pEl = document.getElementById('persona-line');
  const oldIdle = idleSec; const beforeMood = pEl ? pEl.textContent : '';
  if (pEl) { let live = false; for (let i = 0; i < 14; i++) { idleSec = 700; await wait(100); if (pEl.textContent === '趴着等你回来') { live = true; break; } } idleSec = oldIdle; add('左上角状态字是实时的（idleSec 变 → 1s 内变）', live, '之前「' + beforeMood + '」→ 改 idleSec 后 → ' + (live ? '趴着等你回来' : '没变: ' + pEl.textContent)); await wait(300); }
  try { closeDrawer(true); } catch (e) {}

  ds.forEach((d, i) => { d.open = dopen[i]; });
  try { closeDrawer(true); } catch (e) {}
  return JSON.stringify({ R, N });
})()
`;

async function main() {
  let list;
  try {
    list = await (await fetch(CDP + '/json/list')).json();
  } catch (e) {
    console.error('连不上 ' + CDP + ' —— toto 要先带 --remote-debugging-port=9222 启动');
    process.exit(2);
  }
  const page = list.find((t) => t.type === 'page');
  if (!page) { console.error('没有 page target'); process.exit(2); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pend = new Map();
  const send = (m, p = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  await new Promise((r) => { ws.onopen = r; });
  const single = process.argv.includes('--single');
  const themes = single ? ['current'] : ['light', 'dark'];
  const runs = {};
  for (const th of themes) {
    if (th !== 'current') await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: th }] });
    await new Promise((r) => setTimeout(r, 600)); // 等样式按新配色重算
    // 把真鼠标先挪到面板空白处（不是按钮），避免用户停在「反馈」上（0 秒弹）插队破坏悬停延迟测试
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 6, y: 450, button: 'none' });
    await new Promise((r) => setTimeout(r, 60));
    const r = await send('Runtime.evaluate', { expression: PROBE, returnByValue: true, awaitPromise: true });
    if (r.result.exceptionDetails) {
      console.error('探针异常(' + th + '):', r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description || r.result.exceptionDetails.text);
      process.exit(1);
    }
    runs[th] = JSON.parse(r.result.result.value);
  }
  if (!single) await send('Emulation.setEmulatedMedia', { features: [] });
  ws.close();

  let data;
  if (single) data = runs.current;
  else {
    const L = runs.light.R, D = runs.dark.R;
    const R = L.map((x, i) => {
      const d = D[i] || {};
      const ok = x.ok && !!d.ok && d.name === x.name;
      const detail = x.detail === d.detail ? x.detail : '亮 ' + x.detail + ' ｜ 暗 ' + d.detail;
      return { name: x.name, ok, detail };
    });
    data = { R, N: runs.light.N };
  }
  const failed = data.R.filter((x) => !x.ok);
  if (asJson) { console.log(JSON.stringify(single ? data : runs, null, 1)); }
  else {
    console.log('toto UI QA' + (single ? '（当前主题）' : '（亮 + 暗 双主题）'));
    for (const x of data.R) console.log((x.ok ? '  PASS ' : '  FAIL ') + x.name + ' — ' + x.detail);
    for (const x of data.N) console.log('  note ' + x.name + ' — ' + x.detail);
    console.log(failed.length ? '\n' + failed.length + ' 项 FAIL' : '\n全部 PASS' + (data.N.length ? '（另 ' + data.N.length + ' 条 note）' : ''));
  }
  process.exit(failed.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
