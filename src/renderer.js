'use strict';

/* ============ toto 行为状态机（像一只真柯基过日子） ============
   状态：calm 安静陪伴 / relaxed 放松 / sleepy 犯困睡觉 /
         active 陪你忙 / excited 兴奋
   依据：用户闲置秒数（主进程 idle-tick）、键鼠活动、时间段。
   每个状态有加权随机姿势表 + 停留时长，气泡台词节流。 */
const POSES = {
  wave: '../assets/toto-wave.png',
  happy: '../assets/toto-happy.png',
  sleep: '../assets/toto-sleep.png',
  walk: '../assets/toto-walk.png',
  heart: '../assets/toto-heart.png',
  surprised: '../assets/toto-surprised.png',
  sploot: '../assets/sploot.png',   // 板鸭趴
  scratch: '../assets/scratch.png', // 挠耳朵
  stretch: '../assets/stretch.png', // 伸懒腰
  roll: '../assets/roll.png',       // 打滚
  sniff: '../assets/sniff.png',     // 嗅闻
  yawn: '../assets/yawn.png',       // 打哈欠
  bonk: '../assets/bonk.png',       // 被敲头：肿眼嘿嘿嘿 + 星星
  working: '../assets/working.png'  // 坐小桌前打字工作
};
const petEl = document.getElementById('pet-stage');
let petLayerFront = document.getElementById('pet-layer-a');
let petLayerBack = document.getElementById('pet-layer-b');
let walkStartAt = 0; // 走路开始时间（逐帧步态）
// v1.16.0 真逐帧走路：walk1~8 八帧轮播（绿幕精细抠图，无洞无绿边），腿真的在迈；图片缺失自动回退旧 walk 图
const WALK_FRAMES = [1,2,3,4,5,6,7,8].map((n) => `../assets/walk${n}.png`);
let walkFramesReady = false, walkFrameIdx = 0, walkFrameTimer = null;
(function preloadWalkFrames(){
  let loaded = 0, failed = false;
  WALK_FRAMES.forEach((src) => { const i = new Image();
    i.onload = () => { if (++loaded === WALK_FRAMES.length && !failed) { walkFramesReady = true; if (currentPose === 'walk') startWalkFrames(); } };
    i.onerror = () => { failed = true; walkFramesReady = false; };
    i.src = src; });
})();
function walkFps(){ // 遛狗奔跑时帧率跟上速度，平时 12fps
  try { if (typeof wasdOn !== 'undefined' && wasdOn && Object.values(wasdKeys||{}).some(Boolean)) return 18; } catch {}
  return 12;
}
/* v1.0.2-private 走路颠簸：按帧号同步的 translateY + rotate（一步一颠），
   绝不 scale 挤压拉伸。8 帧 = 左右两步：帧 0/4 脚落地最低（0px），
   帧 2/6 换步腾空最高（-4.5px）；摇摆一整周期 ±1.4deg 换重心。
   CSS transition .085s ≈ 12fps 帧间隔，帧间平滑插值。 */
const WALK_BOB_Y = [0, -2.5, -4.5, -2.5, 0, -2.5, -4.5, -2.5];
const WALK_BOB_R = [-1.4, -0.7, 0, 0.7, 1.4, 0.7, 0, -0.7];
/* working 打字点头：敲中帧（holds 顿点帧 2/6）身体下沉最多，左右轻摇 ±0.8deg */
const WORK_BOB_Y = [0, 1.4, 2.6, 1.2, 0, 1.4, 2.6, 1.2];
const WORK_BOB_R = [-0.8, -0.3, 0.4, 0.8, 0.8, 0.3, -0.4, -0.8];
function bobEnabled(){
  try { return featureOn('walkBob') && featureOn('animation') && !reducedMotion(); }
  catch { return false; }
}
function applyBob(y, r){
  if (!bobEnabled()) { clearBob(); return; }
  petEl.style.setProperty('--bob-y', y + 'px');
  petEl.style.setProperty('--bob-r', r + 'deg');
  // 影子随高度变淡：落地最实、腾空最淡，强化颠簸的离地感
  petEl.style.setProperty('--bob-shadow', String(Math.max(0.78, 1 + y * 0.045)));
}
function clearBob(){
  petEl.style.setProperty('--bob-y', '0px');
  petEl.style.setProperty('--bob-r', '0deg');
  petEl.style.setProperty('--bob-shadow', '0.96');
}
function showWalkFrame(){
  if (!walkFramesReady) return false;
  petLayerBack.classList.remove('show');
  const idx = ((walkFrameIdx % 8) + 8) % 8;
  petLayerFront.src = WALK_FRAMES[idx];
  petLayerFront.classList.add('show');
  applyBob(WALK_BOB_Y[idx], WALK_BOB_R[idx]); // 颠簸与当前帧严格同步
  return true;
}
function startWalkFrames(){
  if (walkFrameTimer || !walkFramesReady || !featureOn('animation')) { if (walkFramesReady) showWalkFrame(); return; }
  const tick = () => {
    walkFrameTimer = null;
    if (currentPose !== 'walk' || !featureOn('animation')) return;
    if (!panelOpen && !drag && Date.now() >= walkPauseUntil) { walkFrameIdx++; showWalkFrame(); }
    walkFrameTimer = setTimeout(tick, 1000 / walkFps());
  };
  showWalkFrame();
  walkFrameTimer = setTimeout(tick, 1000 / walkFps());
}
function stopWalkFrames(){ if (walkFrameTimer) { clearTimeout(walkFrameTimer); walkFrameTimer = null; } if (currentPose !== 'working') clearBob(); }

/* ============ 定格动画逐帧框架（v1.17.0） ============
   标准：像定格动画一样一帧一帧演——8~12fps、硬切不淡入、
   蓄力（anticipation）帧停久一点、动作峰值 hold 住、收尾缓出，
   全程不靠图片挤压拉伸（no squash）。
   帧图命名：assets/<动作>1.png ~ <动作>8.png（walk 已有 walk1~8）。
   某动作帧图齐了就自动逐帧演；缺任何一帧就回退旧姿势图，
   不开天窗、不半成品。帧图规格见 README「定格动画标准」。
   mode: loop 循环 / pingpong 来回 / once 演完停在最后一帧
   holds: 每帧停留倍数（1 = 1/fps 秒），蓄力/峰值帧给 2~6 */
const FRAME_ANIMS = {
  wave:      { count:8, fps:10, mode:'pingpong', holds:[3,1,1,1,1,1,2,3] }, // 抬爪蓄力→挥→峰值停
  working:   { count:8, fps:12, mode:'loop',     holds:[1,1,2,1,1,1,2,1] }, // 双爪交替敲，敲中点顿一下
  sleep:     { count:8, fps:8,  mode:'pingpong', holds:[4,2,1,1,1,1,2,4] }, // 呼吸：两端慢、中间过
  scratch:   { count:8, fps:12, mode:'loop',     holds:[2,1,1,1,1,1,1,2] }, // 后腿挠耳，快挠+起收停
  stretch:   { count:8, fps:8,  mode:'loop',     holds:[3,2,1,1,2,3,6,4] }, // 压低蓄力→拱起→峰值久 hold→泄气
  sniff:     { count:8, fps:10, mode:'loop',     holds:[2,1,2,1,2,1,3,3] }, // 低头双嗅，每嗅停一下，抬头停
  yawn:      { count:8, fps:8,  mode:'loop',     holds:[3,2,1,1,4,4,2,3] }, // 慢慢张大→张满久 hold→合上
  roll:      { count:8, fps:10, mode:'loop',     holds:[2,1,1,2,2,1,1,2] }, // 侧倒蓄力→滚→另一侧停
  happy:     { count:8, fps:12, mode:'loop',     holds:[3,2,1,2,3,1,2,3] }, // 蹲下蓄力→蹦起→最高点 hold→落地停
  heart:     { count:8, fps:10, mode:'pingpong', holds:[3,1,1,2,2,1,1,3] }, // 举爪比心，成形时停
  surprised: { count:8, fps:12, mode:'once',     holds:[3,1,1,1,2,3,4,6] }, // 缩一下蓄力→弹起→瞪眼停住
  sploot:    { count:8, fps:8,  mode:'pingpong', holds:[4,2,1,1,1,1,2,4] }, // 板鸭趴呼吸+后腿偶蹬
  bonk:      { count:8, fps:10, mode:'pingpong', holds:[2,1,2,1,2,1,2,3] }  // 晕乎左右晃，两端停
};
const frameAnimState = {}; // name -> { ready, srcs }
let frameAnimTimer = null, frameAnimName = null, frameAnimIdx = 0, frameAnimDir = 1;
const reducedMotion = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
function frameSrcs(name){ const c = FRAME_ANIMS[name]; return c ? Array.from({length:c.count}, (_,i)=>`../assets/${name}${i+1}.png`) : []; }
(function preloadFrameAnims(){
  Object.keys(FRAME_ANIMS).forEach((name) => {
    const srcs = frameSrcs(name); const st = { ready:false, srcs }; frameAnimState[name] = st;
    let loaded = 0, failed = false;
    srcs.forEach((src) => { const i = new Image();
      i.onload = () => { if (++loaded === srcs.length && !failed) { st.ready = true; if (currentPose === name) startFrameAnim(name); } };
      i.onerror = () => { failed = true; st.ready = false; }; // 缺帧：整组不用，回退姿势图
      i.src = src; });
  });
})();
function frameAnimReady(name){ return !!(frameAnimState[name] && frameAnimState[name].ready); }
function showFrame(name, idx){
  const src = frameAnimState[name].srcs[idx];
  petLayerBack.classList.remove('show');
  if (petLayerFront.getAttribute('src') !== src) petLayerFront.src = src; // 硬切，定格感，不交叉淡入
  petLayerFront.classList.add('show');
  // working 认真打字：身体随敲键帧点头（translateY+rotate，无挤压）；其余动作清零颠簸
  if (name === 'working') applyBob(WORK_BOB_Y[idx % 8], WORK_BOB_R[idx % 8]);
  else clearBob();
}
function stopFrameAnim(){
  if (frameAnimTimer) { clearTimeout(frameAnimTimer); frameAnimTimer = null; }
  frameAnimName = null;
  petEl.classList.remove('frame-anim');
}
function startFrameAnim(name){
  const cfg = FRAME_ANIMS[name];
  if (!cfg || !frameAnimReady(name) || !featureOn('animation') || reducedMotion()) return false;
  if (frameAnimName === name && frameAnimTimer) return true; // 同动作不重演
  stopFrameAnim(); stopWalkFrames();
  frameAnimName = name; frameAnimIdx = 0; frameAnimDir = 1;
  petEl.classList.add('frame-anim'); // 关掉 CSS 姿势挤压动画，动作全靠帧
  showFrame(name, 0);
  const tick = () => {
    frameAnimTimer = null;
    if (frameAnimName !== name || currentPose !== name || !featureOn('animation')) { stopFrameAnim(); return; }
    const paused = document.hidden || (typeof drag !== 'undefined' && drag);
    if (!paused) {
      if (cfg.mode === 'once' && frameAnimIdx >= cfg.count - 1) return; // 停在峰值帧，等换姿势
      if (cfg.mode === 'pingpong') {
        frameAnimIdx += frameAnimDir;
        if (frameAnimIdx >= cfg.count - 1) { frameAnimIdx = cfg.count - 1; frameAnimDir = -1; }
        else if (frameAnimIdx <= 0) { frameAnimIdx = 0; frameAnimDir = 1; }
      } else frameAnimIdx = (frameAnimIdx + 1) % cfg.count;
      showFrame(name, frameAnimIdx);
    }
    const hold = (cfg.holds && cfg.holds[frameAnimIdx]) || 1;
    frameAnimTimer = setTimeout(tick, hold * 1000 / cfg.fps);
  };
  frameAnimTimer = setTimeout(tick, ((cfg.holds && cfg.holds[0]) || 1) * 1000 / cfg.fps);
  return true;
}
window.totoFrameAnim = { profiles: FRAME_ANIMS, ready: frameAnimReady, state: frameAnimState };

const bubbleEl = document.getElementById('bubble');
let panelOpen = false;
let bubbleTimer = null;
let reactionUntil = 0;   // 外部反应（聊天/文件/键鼠）期间暂停自主行为
let sleeping = false;
let currentPose = 'wave';
let walkDir = 1;         // 1 向右 -1 向左
let walkingUntil = 0;

/* ============ 功能开关（v1.7.0） ============
   存 settings.features，默认全开；旧 walkEnabled 自动迁移。
   每个开关真正门控对应行为/UI，关掉不演、不显示、不提取。 */
const FEATURE_DEFAULTS = { walk:true, activity:true, bonk:true, bubble:true, flavor:true, memoryAuto:true, tools:true, quick:true, earnings:false, autoStart:false, animation:true, walkBob:true, voice:true, voiceReply:true, interact:true, workScene:true, fling:true, actionMenu:true, mutter:true, sticky:true, workStatus:true, wasd:true, earnFx:true, officeSync:true, voiceType:true, passwordCover:true, cloudSticky:true, sleepSequence:true, edgePeek:true, quietWatch:false, obedience:true }; // 赚钱计数、开机自启、看剧安静默认关
let featureCache = null;
function loadFeatures() {
  if (featureCache) return featureCache;
  let s = {};
  try { s = JSON.parse(localStorage.getItem('toto-pet-settings')) || {}; } catch {}
  const f = { ...FEATURE_DEFAULTS, ...(s.features || {}) };
  if (!s.features && s.walkEnabled === false) f.walk = false; // 旧版迁移
  featureCache = f;
  return f;
}
function featureOn(name) { return loadFeatures()[name] !== false; }
function setFeature(name, on) {
  const f = loadFeatures(); f[name] = !!on;
  let s = {};
  try { s = JSON.parse(localStorage.getItem('toto-pet-settings')) || {}; } catch {}
  s.features = f; s.walkEnabled = f.walk; // 双写兼容旧字段
  localStorage.setItem('toto-pet-settings', JSON.stringify(s));
  applyFeatureVisibility();
}
function applyFeatureVisibility() {
  const q = document.getElementById('quick'); if (q) q.hidden = !featureOn('quick');
  const t = document.getElementById('tools'); if (t) t.hidden = !featureOn('tools');
  if (!featureOn('bubble')) { const b = document.getElementById('bubble'); if (b) b.hidden = true; }
  const eb = document.getElementById('earnings-box'); if (eb) eb.hidden = !featureOn('earnings');
  if (!featureOn('earnings') && typeof pauseEarning === 'function') pauseEarning(true);
  document.body.classList.toggle('no-anim', !featureOn('animation'));
  if (featureOn('animation') && currentPose === 'walk') startWalkFrames();
  else if (featureOn('animation') && FRAME_ANIMS[currentPose]) startFrameAnim(currentPose);
  else if (!featureOn('animation')) { stopWalkFrames(); stopFrameAnim(); }
  if (!featureOn('walkBob')) clearBob(); // 关掉走路颠簸立即回正
  const mic = document.getElementById('btn-mic'); if (mic) mic.hidden = !featureOn('voice');
  if (!featureOn('voice') && typeof stopVoiceInput === 'function') stopVoiceInput(true);
  if (!featureOn('voiceReply') && typeof stopSpeaking === 'function') stopSpeaking();
  const wb = document.getElementById('btn-work-mode'); if (wb) wb.hidden = !featureOn('workScene');
  const wc = document.getElementById('work-card'); if (wc) wc.hidden = !featureOn('workScene');
  if (!featureOn('workScene')) { try { exitWorkScene(true); } catch { /* 尚未初始化 */ } }
  if (!featureOn('actionMenu') && typeof hideActionMenu === 'function') hideActionMenu();
  if (!featureOn('wasd') && typeof exitWasd === 'function') exitWasd(true);
  document.body.classList.toggle('quiet-watch', featureOn('quietWatch'));
  const ql = document.getElementById('quiet-btn-label'); if (ql) ql.textContent = featureOn('quietWatch') ? '退出安静' : '看剧安静';
  if (!featureOn('officeSync')) { const os = document.getElementById('office-sync'); if (os) os.hidden = true; }
  if (!featureOn('passwordCover') && typeof setPasswordCover === 'function') setPasswordCover(false, true);
  if (!featureOn('edgePeek')) { petEl.classList.remove('edge-peek-left', 'edge-peek-right'); }
  if (typeof renderSticky === 'function') renderSticky();
  if (typeof renderEarnings === 'function') renderEarnings();
}

// 预加载全部姿势图，交叉淡入时不闪白
Object.values(POSES).forEach((src) => { const i = new Image(); i.src = src; });
function setPose(name, flip) {
  const changed = name !== currentPose;
  currentPose = name;
  petEl.dataset.pose = name; // CSS 按姿势播专属关键帧（呼吸/迈步/打字…）
  petEl.classList.toggle('flip', !!flip);
  if (name === 'walk' && changed) { walkStartAt = Date.now(); walkFrameIdx = 0; }
  if (name === 'walk') { stopFrameAnim(); if (walkFramesReady) { startWalkFrames(); return; } }
  else { stopWalkFrames(); if (startFrameAnim(name)) return; stopFrameAnim(); }
  if (name !== 'walk' && name !== 'working') clearBob(); // 非走路/打字姿势不带颠簸偏移
  const src = POSES[name];
  if (!src || petLayerFront.getAttribute('src') === src) return;
  // 双层交叉淡入淡出，不再硬切/闪烁
  petLayerBack.src = src;
  petLayerBack.classList.add('show');
  petLayerFront.classList.remove('show');
  const tmp = petLayerFront; petLayerFront = petLayerBack; petLayerBack = tmp;
}

let lastSayAt = 0;
function say(text, ms = 3200, force = false) {
  if (!force && featureOn('quietWatch')) return; // 看剧安静：日常台词不冒，提醒 force 仍显示
  if (!force && !featureOn('bubble')) return; // 气泡台词关：日常台词不冒；提醒用 force 仍显示
  lastSayAt = Date.now();
  bubbleEl.textContent = text;
  bubbleEl.hidden = false;
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => { bubbleEl.hidden = true; }, ms);
}
function maybeSay(lines, chance = 0.35) {
  if (Math.random() > chance) return;
  if (Date.now() - lastSayAt < 20000) return; // 台词节流，20 秒最多一句
  say(lines[Math.floor(Math.random() * lines.length)]);
}

/* ============ 敲头 bonk（v1.6.0） ============
   触发：① 连点 toto 本体 5 下（2 秒内）② toto 自己犯错
   （走路偶尔绊倒、错过提醒）。锤子啪叽敲下来、星星冒出来，
   切到肿眼「嘿嘿嘿」脸约 3 秒。面板打开时不演；有节流防刷屏。 */
const BONK_LINES = {
  rapid: ['嘿嘿嘿…别敲啦 🥺', '嘿嘿嘿…我错啦', '哎哟…嘿嘿嘿 ✨', '嘤嘤…别敲啦，嘿嘿 🥺'],
  mistake: ['嘿嘿嘿…我错啦', '哎呀，绊了一下…嘿嘿', '嘿嘿，被发现啦 ✨', '嘤…我错啦，别生气嘛 🥺']
};
let bonkUntil = 0;
let lastBonkAt = 0;
let lastMistakeBonkAt = 0;
let bonkTimers = [];

function burstStars() {
  const box = document.getElementById('bonk-stars');
  if (!box) return;
  box.innerHTML = '';
  const glyphs = ['✨', '⭐', '💫', '✨', '⭐', '💫', '✨', '⭐'];
  glyphs.forEach((g, i) => {
    const s = document.createElement('span');
    s.className = 'star';
    s.textContent = g;
    const ang = (i / glyphs.length) * Math.PI * 2 + Math.random() * 0.5;
    const dist = 52 + Math.random() * 38;
    s.style.setProperty('--dx', Math.round(Math.cos(ang) * dist) + 'px');
    s.style.setProperty('--dy', Math.round(Math.sin(ang) * dist * 0.75 - 18) + 'px');
    s.style.setProperty('--rot', Math.round(Math.random() * 220 - 110) + 'deg');
    s.style.animationDelay = Math.round(Math.random() * 90) + 'ms';
    box.appendChild(s);
  });
  bonkTimers.push(setTimeout(() => { box.innerHTML = ''; }, 1400));
}

// reason: 'rapid' 连点 | 'mistake' 犯错。返回是否真的演了
function triggerBonk(reason) {
  if (!featureOn('bonk')) return false; // 敲头彩蛋关：连点只出惊讶脸，犯错不演
  const now = Date.now();
  if (panelOpen || drag) return false;              // 面板打开/拖动中不演
  if (now < bonkUntil) return false;                // 正在嘿嘿中
  if (now - lastBonkAt < 6000) return false;        // 总节流：6 秒最多一次
  if (reason === 'mistake' && now - lastMistakeBonkAt < 180000) return false; // 犯错版 3 分钟最多一次
  lastBonkAt = now;
  if (reason === 'mistake') lastMistakeBonkAt = now;
  bonkUntil = now + 3600;
  reactionUntil = Math.max(reactionUntil, bonkUntil); // 期间暂停自主行为/走动
  sleeping = false;

  const hammer = document.getElementById('bonk-hammer');
  if (hammer) {
    hammer.hidden = false;
    hammer.classList.remove('swing');
    void hammer.offsetWidth; // 重启动画
    hammer.classList.add('swing');
    bonkTimers.push(setTimeout(() => {
      hammer.hidden = true;
      hammer.classList.remove('swing');
    }, 650));
  }
  // 锤子落点（约 270ms）再切肿眼脸 + 冒星星 + 嘿嘿嘿
  bonkTimers.push(setTimeout(() => {
    setPose('bonk');
    petEl.classList.remove('bonked');
    void petEl.offsetWidth;
    petEl.classList.add('bonked');
    burstStars();
    const lines = BONK_LINES[reason] || BONK_LINES.rapid;
    say(lines[Math.floor(Math.random() * lines.length)], 3200);
  }, 270));
  bonkTimers.push(setTimeout(() => petEl.classList.remove('bonked'), 1500));
  return true;
}

const LINES = {
  calm: ['陪你一会儿 🐾', '嗯…闻闻，什么味道？', '耳朵痒痒', '就这样待着挺好'],
  relaxed: ['板鸭趴，舒服～', '翻个肚皮给你看', '伸个懒腰～', '没人理我，我自己玩'],
  sleepy: ['哈～欠…困了', '眼皮打架了…', 'Zzz… 💤'],
  active: ['你在忙，我陪着！🐾', '哒哒哒，节奏不错', '需要帮忙点我哦'],
  excited: ['哇哇哇！', '好兴奋好兴奋！', '冲冲冲！🐾'],
  rare: ['汪！突然想叫一声', '今天也是可爱的一天', '想吃小零食…']
};

// 每状态：[姿势, 权重, 最短停留秒, 最长停留秒]
const BEHAVIOR = {
  calm:    [['happy', 3, 6, 12], ['wave', 1, 4, 7], ['sniff', 2, 4, 8],
            ['scratch', 1.5, 3, 6], ['sploot', 1.5, 8, 15], ['walk', 3, 8, 14]],
  relaxed: [['walk', 1.5, 6, 10], ['sploot', 4, 12, 25], ['roll', 2, 4, 8], ['stretch', 1.5, 3, 6],
            ['scratch', 1, 3, 6], ['sniff', 1.5, 4, 8], ['sleep', 1, 10, 20]],
  sleepy:  [['yawn', 2, 3, 5], ['sleep', 6, 20, 45], ['sploot', 2, 12, 25]],
  active:  [['happy', 3, 5, 10], ['walk', 3, 8, 14], ['wave', 1, 3, 6],
            ['sniff', 1, 3, 6], ['heart', 0.7, 3, 5]],
  excited: [['happy', 4, 2, 5], ['surprised', 2, 2, 4], ['heart', 1.5, 2, 4],
            ['walk', 2, 6, 10], ['roll', 0.8, 3, 5]]
};

let state = 'calm';
let nextPoseAt = 0;
let idleSec = 0;
let excitedUntil = 0;
let activeUntil = 0;
let yawnedBeforeSleep = false;

function isNight() {
  const h = new Date().getHours();
  return h >= 23 || h < 7;
}
function computeState() {
  const now = Date.now();
  if (now < excitedUntil) return 'excited';
  if (idleSec >= 90 || (isNight() && idleSec >= 45)) return 'sleepy';
  if (idleSec >= 30) return 'relaxed';
  if (now < activeUntil) return 'active';
  return 'calm';
}
function pickPose(st) {
  const table = BEHAVIOR[st];
  let total = 0;
  for (const row of table) total += row[1];
  let r = Math.random() * total;
  for (const row of table) {
    r -= row[1];
    if (r <= 0) return row;
  }
  return table[0];
}
function walkEnabled() { return featureOn('walk'); }

// 走动 v1.9.0：迈步脉冲推进——只在蹬地相位移动，抬腿相位停顿，
 // 与 CSS 0.64s 两步周期同步，看起来是一步一步走而不是平移滑动。
 // 平均速度约 17px/s（比旧版慢），撞边先停顿、压扁转身再继续。
let walkPauseUntil = 0;
let walkAcc = 0;
let lastWalkTick = 0;
const WALK_SPEED = 52; // px/s，与 12fps 八帧步态同步（每帧约迈 3px），脚不打滑
setInterval(async () => {
  const now = Date.now();
  const dt = lastWalkTick ? Math.min(now - lastWalkTick, 200) : 50;
  lastWalkTick = now;
  if (panelOpen || drag || currentPose !== 'walk') return;
  if (now > walkingUntil || !walkEnabled() || now < walkPauseUntil) return;
  if (!window.petBridge || !window.petBridge.walkStep) return;
  walkAcc += WALK_SPEED * dt / 1000;
  const dx = Math.floor(walkAcc);
  if (!dx) return;
  walkAcc -= dx;
  try {
    const res = await window.petBridge.walkStep(walkDir * dx);
    if (res && res.hitEdge && ((walkDir > 0 && res.x >= res.maxX) || (walkDir < 0 && res.x <= res.minX))) {
      walkingUntil = Math.max(walkingUntil, Date.now() + 6000);
      walkDir *= -1;
      walkPauseUntil = Date.now() + 1050; // 停顿转身，不瞬间掉头
      petEl.classList.add('turning');
      setTimeout(() => petEl.classList.toggle('flip', walkDir > 0), 400);
      setTimeout(() => { petEl.classList.remove('turning'); walkStartAt = Date.now(); }, 1000);
    }
  } catch { /* 忽略 */ }
}, 50);

/* ============ 工作姿势（v1.8.1） ============
   赚钱计数上班中（未暂停），或用户持续快速打字时，
   toto 坐到小桌前陪你一起打字工作；暂停时板鸭趴/睡觉休息；
   下班/停止打字后恢复日常行为。分别受赚钱计数/键鼠反应开关门控。 */
let typingWorkUntil = 0;      // 持续打字触发的工作姿势截止时间
let typingFastTimes = [];     // 最近 typing-fast 事件时间戳，判断是否持续
let lastWorkMode = null;
const WORK_LINES = ['哒哒哒，我也开工啦 💻', '一起赚钱钱 🪙', '认真工作的小狗 🐾', '这份报表交给我！'];
function workMode() {
  try {
    if (featureOn('earnings') && earnData && earnData.session) {
      return earnData.session.running ? 'working' : 'paused';
    }
  } catch { /* earnData 尚未初始化时忽略 */ }
  if (typeof manualWork !== 'undefined' && manualWork) return 'working';
  if (featureOn('activity') && Date.now() < typingWorkUntil) return 'working';
  return null;
}
function workBehaviorTick(now) {
  const mode = workMode();
  if (mode !== lastWorkMode) { lastWorkMode = mode; nextPoseAt = 0; }
  if (!mode) return false;
  sleeping = false;
  walkingUntil = 0;
  const allowed = mode === 'working' ? ['working', 'happy'] : ['sploot', 'sleep'];
  if (!allowed.includes(currentPose)) nextPoseAt = 0; // 被惊讶/比心等反应打断后尽快回到工作/休息姿势
  if (now < nextPoseAt) return true;
  if (mode === 'paused') {
    const pose = Math.random() < 0.6 ? 'sploot' : 'sleep';
    setPose(pose);
    nextPoseAt = now + (12 + Math.random() * 13) * 1000;
    maybeSay(['暂停休息，板鸭趴一会儿～', '喝口水，我也歇歇 🥤'], 0.4);
  } else if (Math.random() < 0.15) {
    setPose('happy'); // 偶尔抬头看看你
    nextPoseAt = now + (2 + Math.random() * 1.5) * 1000;
    maybeSay(['嘿嘿，进度不错 ✨', '抬头看看你 👀'], 0.35);
  } else {
    setPose('working');
    nextPoseAt = now + (8 + Math.random() * 7) * 1000;
    maybeSay(WORK_LINES, 0.3);
  }
  return true;
}

function behaviorTick() {
  const now = Date.now();
  if (panelOpen || drag || now < reactionUntil) return;
  if (featureOn('quietWatch') && !workMode()) {
    if (currentPose !== 'sploot' && currentPose !== 'sleep') setPose('sploot');
    nextPoseAt = now + 30000;
    return;
  }
  if (workBehaviorTick(now)) return;
  const st = computeState();
  if (st !== state) {
    state = st;
    nextPoseAt = 0; // 状态变了立刻换姿势
    if (st === 'sleepy') yawnedBeforeSleep = false;
    if (st === 'relaxed') maybeSay(LINES.relaxed, 0.5);
    if (st === 'active') maybeSay(LINES.active, 0.4);
  }
  sleeping = state === 'sleepy';
  if (now < nextPoseAt) return;

  // 睡眠序列：打哈欠 -> 打盹（板鸭趴）-> 熟睡，像真狗一样
  if (state === 'sleepy' && !yawnedBeforeSleep) {
    yawnedBeforeSleep = true;
    setPose('yawn');
    say('哈～欠…困了，先睡会儿 💤', 4000);
    nextPoseAt = now + 4000;
    return;
  }
  if (state === 'sleepy' && featureOn('sleepSequence') && currentPose === 'yawn') {
    setPose('sploot'); // 打盹过渡
    maybeSay(['眼皮打架了…', '先趴一会儿…'], 0.6);
    nextPoseAt = now + 6000;
    return;
  }
  if (currentPose === 'walk' && state !== 'sleepy' && Math.random() < 0.55) {
    // 溜达完转个圈再趴下，像小狗找窝
    petEl.classList.add('spinning'); setTimeout(() => petEl.classList.remove('spinning'), 1700);
    setPose('roll'); nextPoseAt = now + 2200; walkingUntil = 0;
    setTimeout(() => { if (!panelOpen && !drag) setPose('sploot'); }, 2200);
    nextPoseAt = now + 2200 + (8 + Math.random() * 10) * 1000;
    maybeSay(['转个圈，趴下歇会儿 🐾','溜达完啦，板鸭趴～'], 0.5);
    return;
  }
  let [pose, , minS, maxS] = pickPose(state);
  if (pose === 'walk' && !featureOn('walk')) pose = 'happy'; // 走动关：不摆走路姿势干站着
  const dwell = (minS + Math.random() * (maxS - minS)) * 1000;
  nextPoseAt = now + dwell;
  if (pose === 'walk') {
    if (Math.random() < 0.4) walkDir *= -1;
    walkingUntil = now + dwell;
    setPose('walk', walkDir > 0);
    // 偶尔自己绊倒犯错 -> 锤子敲头嘿嘿嘿（triggerBonk 内有 3 分钟节流）
    if (Math.random() < 0.14) {
      setTimeout(() => {
        if (!panelOpen && !drag && currentPose === 'walk') triggerBonk('mistake');
      }, 1500 + Math.random() * 2500);
    }
  } else {
    setPose(pose);
  }
  if (pose === 'sleep') maybeSay(['Zzz… 💤', '呼…呼…'], 0.6);
  else if (Math.random() < 0.04) { // 稀有事件
    setPose(Math.random() < 0.5 ? 'roll' : 'heart');
    say(LINES.rare[Math.floor(Math.random() * LINES.rare.length)]);
  } else {
    maybeSay(LINES[state] || LINES.calm, 0.3);
  }
}
setInterval(behaviorTick, 1000);
setTimeout(() => { if (featureOn('walk') && !panelOpen && !drag) { walkingUntil = Date.now() + 12000; nextPoseAt = walkingUntil; setPose('walk', walkDir > 0); } }, 3000);

/* 时间段小剧场：每天每项只演一次 */
const flavorDone = {};
function timeFlavor() {
  if (panelOpen || !featureOn('flavor')) return; // 关时不标记已演，开回来同窗口还能演
  const d = new Date();
  const h = d.getHours(); const m = d.getMinutes();
  const day = d.toDateString();
  const once = (key) => {
    const k = day + key;
    if (flavorDone[k]) return false;
    flavorDone[k] = true; return true;
  };
  if (h >= 7 && h < 9 && once('morning')) {
    reactionUntil = Date.now() + 6000;
    setPose('stretch'); say('汪，早安！伸个懒腰，新的一天 ☀️', 5000);
  } else if (h === 12 && m < 10 && once('lunch')) {
    reactionUntil = Date.now() + 6000;
    setPose('sniff'); say('闻到饭香了…该吃午饭啦 🍚', 5000);
  } else if (h === 18 && m < 10 && once('dinner')) {
    reactionUntil = Date.now() + 6000;
    setPose('sniff'); say('肚子咕咕叫，该吃晚饭啦 🍖', 5000);
  } else if (h === 23 && m < 10 && once('night')) {
    reactionUntil = Date.now() + 6000;
    setPose('yawn'); say('夜深啦，你也早点休息，我陪你睡 🌙', 5000);
  }
}
setInterval(timeFlavor, 60000);
setTimeout(timeFlavor, 3000);

const GREETINGS = ['汪！你来啦 🐾', '嘤嘤，想你啦～', '点我可以聊天哦', '今天也要加油，我陪你！', '摸摸我嘛～嘤', '有文件要处理就丢给我，我叼着去办'];
setTimeout(() => { setPose('wave'); say(GREETINGS[0]); }, 600);


/* ============ 拖动 + 点击展开（v1.10.0 修复点击无反应） ============
   旧问题：① 气泡盖在头顶拦截点击；② 拖动阈值按累计抖动算，手一抖就超 6px
   被判拖动、点击被吃；③ 面板等 IPC 返回才显示，IPC 卡住就像冻住；
   ④ mouseup 在窗口外松开会丢，drag 状态卡死。
   新做法：Pointer Events + 指针捕获（松手必达）；8px 死区内不移动窗口、
   按最大位移判点击；面板先显示再调窗口大小，IPC 失败也不冻。 */
let drag = null;
const CLICK_SLOP = 8; // px 死区：手抖/动画中点 toto 都算点击
petEl.addEventListener('pointerdown', (e) => {
  if (e.button !== undefined && e.button !== 0) return; // 只认左键/触摸
  petEl.classList.remove('edge-peek-left', 'edge-peek-right');
  drag = { id: e.pointerId, startX: e.screenX, startY: e.screenY, x: e.screenX, y: e.screenY, maxDist: 0, movedWindow: false, samples: [{ x: e.screenX, y: e.screenY, t: performance.now() }] };
  try { petEl.setPointerCapture(e.pointerId); } catch { /* 老环境无捕获也能靠 window 兜底 */ }
});
petEl.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const dist = Math.hypot(e.screenX - drag.startX, e.screenY - drag.startY);
  drag.maxDist = Math.max(drag.maxDist, dist);
  if (drag.maxDist <= CLICK_SLOP) return; // 死区内窗口不动，点击不被抖动吃掉
  const dx = e.screenX - drag.x;
  const dy = e.screenY - drag.y;
  if (dx || dy) {
    window.petBridge.moveBy(dx, dy); drag.movedWindow = true;
    // 提起悬空：身体按移动速度倾斜摇晃，像被拎起来四脚垂着
    if (featureOn('interact')) {
      petEl.classList.add('lifted');
      const tilt = Math.max(-14, Math.min(14, dx * 0.9));
      petEl.style.setProperty('--lift-tilt', tilt.toFixed(1) + 'deg');
      if (currentPose !== 'surprised') setPose('surprised');
      reactionUntil = Date.now() + 1200;
    }
  }
  drag.x = e.screenX;
  drag.y = e.screenY;
  drag.samples.push({ x: e.screenX, y: e.screenY, t: performance.now() });
  while (drag.samples.length > 2 && performance.now() - drag.samples[0].t > 140) drag.samples.shift();
});
async function endDrag(e, cancelled) {
  if (!drag || (e && e.pointerId !== undefined && e.pointerId !== drag.id)) return;
  const wasClick = !cancelled && drag.maxDist <= CLICK_SLOP;
  const wasLifted = drag.movedWindow;
  const samples = drag.samples || [];
  drag = null;
  // 甩抛：松手速度够快就飞出去，慢放下走原来的落地逻辑
  if (!wasClick && wasLifted && !cancelled && featureOn('fling') && samples.length >= 2 && typeof flingPet === 'function') {
    const a = samples[0], b = samples[samples.length - 1];
    const dt = Math.max(16, b.t - a.t) / 1000;
    const vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt;
    if (Math.hypot(vx, vy) > 650) { flingPet(vx, vy); return; }
  }
  petEl.classList.remove('lifted');
  petEl.style.removeProperty('--lift-tilt');
  if (wasClick) { handlePetClick(); return; }
  if (wasLifted && !cancelled) {
    // 放下：落地压扁回弹；贴近屏幕边就吸附坐好
    petEl.classList.remove('tapped'); void petEl.offsetWidth; petEl.classList.add('tapped');
    setTimeout(() => petEl.classList.remove('tapped'), 340);
    reactionUntil = Date.now() + 3500;
    let edge = null;
    if (featureOn('interact') && window.petBridge.snapEdge) {
      try { edge = (await window.petBridge.snapEdge()).edge; } catch { /* 忽略 */ }
    }
    if (edge) {
      setPose('sploot'); say(['就坐这儿陪你 🐾', '这个角落归我啦', '坐好啦，板鸭趴～'][Math.floor(Math.random() * 3)], 3000);
      petEl.classList.remove('edge-peek-left', 'edge-peek-right');
      if (featureOn('edgePeek') && edge.includes('left')) petEl.classList.add('edge-peek-left');
      if (featureOn('edgePeek') && edge.includes('right')) petEl.classList.add('edge-peek-right');
    }
    else { setPose('happy'); say(['放我下来啦，嘿嘿', '哎哟，落地啦 🐾'][Math.floor(Math.random() * 2)], 2400); }
  }
}
petEl.addEventListener('pointerup', (e) => endDrag(e, false));
petEl.addEventListener('pointercancel', (e) => endDrag(e, true));
window.addEventListener('blur', () => { drag = null; petEl.classList.remove('lifted'); }); // 失焦兜底，状态不卡死
/* 点击判定：单击开关面板；连点 toto 本体 5 下（2 秒内）= 敲头 bonk。
   面板关闭时单击延迟 240ms 再开，给连点计数留窗口（点按有压扁反馈，不像没反应）；
   面板打开时单击立刻收起。bonk 冷却不再拦截开面板。 */
let petClickTimes = [];
let panelToggleTimer = null;
function handlePetClick() {
  if (panelOpen) { petClickTimes = []; clearTimeout(panelToggleTimer); panelToggleTimer = null; togglePanel(false); return; }
  const now = Date.now();
  petClickTimes = petClickTimes.filter((ts) => now - ts < 2000);
  petClickTimes.push(now);
  petEl.classList.remove('tapped');
  void petEl.offsetWidth;
  petEl.classList.add('tapped');
  setTimeout(() => petEl.classList.remove('tapped'), 320);
  if (petClickTimes.length >= 5) {
    petClickTimes = [];
    clearTimeout(panelToggleTimer);
    panelToggleTimer = null;
    if (Math.random() < 0.5 || !triggerBonk('rapid')) {
      reactionUntil = Date.now() + 2500;
      setPose('surprised');
      say(['哇哇哇，点这么快！😲', '哎哟哎哟，别戳啦！', '嘿嘿，被你点醒啦 👀'][Math.floor(Math.random() * 3)], 2600);
    }
    return;
  }
  if (petClickTimes.length === 3) say('哎？哎？👀', 1600);
  clearTimeout(panelToggleTimer);
  panelToggleTimer = setTimeout(() => {
    panelToggleTimer = null;
    petClickTimes = [];
    if (!panelOpen) togglePanel(true);
  }, 240);
}

async function togglePanel(open) {
  if (!open && typeof closeDrawer === 'function') closeDrawer(true);
  panelOpen = open;
  // 先切换界面再调窗口大小：IPC 慢/失败时面板也立刻有反应，不像冻住
  document.getElementById('panel').hidden = !open;
  if (typeof renderSticky === 'function') renderSticky();
  if (typeof hideActionMenu === 'function') hideActionMenu();
  if (open) setPose('happy'); else { setPose('wave'); say(GREETINGS[Math.floor(Math.random() * GREETINGS.length)]); }
  try { await window.petBridge.setPanel(open); } catch { /* 窗口没跟上也不影响面板可用 */ }
  if (open && typeof updateConnStatus === 'function') updateConnStatus();
  if (open && panelOpen) { const i = document.getElementById('chat-input'); if (i) i.focus(); }
}

/* ============ 抽屉 + 确认弹窗（液态玻璃版） ============
   狗爪便签/更多工具/设置走抽屉滑出（保留聊天上下文）；
   退出/删除这类必须现在决定的才弹窗。抽屉把真实节点搬进来，
   关上再搬回原位，不复制 DOM、不用双份 id。 */
let drawerHome = null; // {el, parent, next, wasHidden}
let drawerKind = null;
function openDrawer(kind, elId, title) {
  const drawer = document.getElementById('drawer');
  const body = document.getElementById('drawer-body');
  const scrim = document.getElementById('drawer-scrim');
  const el = document.getElementById(elId);
  if (!drawer || !body || !el) return;
  if (drawerKind === kind && !drawer.hidden) { closeDrawer(); return; }
  closeDrawer(true);
  drawerHome = { el, parent: el.parentNode, next: el.nextSibling, wasHidden: el.hidden };
  drawerKind = kind;
  document.getElementById('drawer-title').textContent = title;
  const crumbText = '主页 / ' + title.replace(/^[\u{1F300}-\u{1FAFF}\u2600-\u27BF\uFE0F\s]+/u, '');
  const drawerCrumb = document.getElementById('drawer-crumb');
  if (drawerCrumb) drawerCrumb.textContent = crumbText;
  const panelCrumb = document.getElementById('panel-crumb');
  if (panelCrumb) panelCrumb.textContent = crumbText;
  body.appendChild(el);
  el.hidden = false;
  drawer.hidden = false;
  if (scrim) scrim.hidden = false;
  drawer.classList.add('entering');
  requestAnimationFrame(() => requestAnimationFrame(() => drawer.classList.remove('entering')));
  const moreBtn = document.getElementById('btn-more-tools');
  if (moreBtn) { moreBtn.setAttribute('aria-expanded', String(kind === 'tools')); moreBtn.classList.toggle('open', kind === 'tools'); }
}
function closeDrawer(instant) {
  const drawer = document.getElementById('drawer');
  const scrim = document.getElementById('drawer-scrim');
  if (!drawer || drawer.hidden) { drawerKind = null; return; }
  if (drawerHome) {
    const { el, parent, next, wasHidden } = drawerHome;
    if (parent) { if (next && next.parentNode === parent) parent.insertBefore(el, next); else parent.appendChild(el); }
    el.hidden = wasHidden;
    drawerHome = null;
  }
  drawerKind = null;
  drawer.hidden = true;
  if (scrim) scrim.hidden = true;
  const panelCrumb = document.getElementById('panel-crumb');
  if (panelCrumb) panelCrumb.textContent = '主页';
  const drawerCrumb = document.getElementById('drawer-crumb');
  if (drawerCrumb) drawerCrumb.textContent = '主页';
  const moreBtn = document.getElementById('btn-more-tools');
  if (moreBtn) { moreBtn.setAttribute('aria-expanded', 'false'); moreBtn.classList.remove('open'); }
  if (typeof renderSticky === 'function') renderSticky();
}
function openSettingsDrawer() { openDrawer('settings', 'settings', '⚙️ 设置'); fillSettingsForm(); }
function openStickyDrawer() { renderSticky(); openDrawer('sticky', 'sticky-box', '🐾 狗爪便签'); const b = document.getElementById('sticky-box'); if (b) b.hidden = false; }
document.getElementById('btn-drawer-close').addEventListener('click', () => closeDrawer());
document.getElementById('btn-drawer-back').addEventListener('click', () => closeDrawer());
document.getElementById('drawer-scrim').addEventListener('click', () => closeDrawer());

/* 确认弹窗（Promise 版，替代 window.confirm 的退出/删除场景） */
let confirmResolve = null;
function askConfirm(title, text, okLabel) {
  return new Promise((resolve) => {
    const modal = document.getElementById('confirm-modal');
    if (!modal) { resolve(window.confirm(text)); return; }
    document.getElementById('confirm-title').textContent = title;
    document.getElementById('confirm-text').textContent = text;
    document.getElementById('btn-confirm-ok').textContent = okLabel || '确定';
    modal.hidden = false;
    confirmResolve = resolve;
    document.getElementById('btn-confirm-cancel').focus();
  });
}
function settleConfirm(v) {
  const modal = document.getElementById('confirm-modal');
  if (modal) modal.hidden = true;
  if (confirmResolve) { const r = confirmResolve; confirmResolve = null; r(v); }
}
document.getElementById('btn-confirm-ok').addEventListener('click', () => settleConfirm(true));
document.getElementById('btn-confirm-cancel').addEventListener('click', () => settleConfirm(false));

document.getElementById('btn-collapse').addEventListener('click', () => togglePanel(false));
document.getElementById('btn-panel-close').addEventListener('click', () => togglePanel(false)); // 只关面板，退出仍在设置底部
// 退出只放在设置底部（宠物身上/面板角落没有 ✕），点击先确认，防误触
document.getElementById('btn-quit').addEventListener('click', async () => {
  if (await askConfirm('让 toto 先回家吗？', '退出后点程序图标就能把我叫回来 🐾', '退出桌宠')) window.petBridge.quit();
});
// 一键卸载：主进程再弹一次狗狗话确认（列清要删的位置），确认后清数据+删程序并退出
document.getElementById('btn-uninstall').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    const r = await window.petBridge.uninstall();
    if (r && r.ok) { say('呜…我走啦，要想我哦 🥺🐾', 4000); addMsg('sys', 'toto 正在收拾小窝离开…记忆、Key、设置和程序本体都会删干净。以后想我了，去 GitHub 重新下载就能把我接回来 🐾'); }
    else if (r && r.cancelled) { say('嘤嘤，我就知道你舍不得我 🐾', 3000); btn.disabled = false; }
    else { addMsg('sys', '呜，卸载没走完：' + ((r && r.error) || '不知道出了啥问题')); btn.disabled = false; }
  } catch (err) { addMsg('sys', '呜，卸载被绊了一下：' + err.message); btn.disabled = false; }
});

/* ============ 设置（localStorage，只存本机） ============ */
const PRESETS = {
  deepseek: { baseUrl: 'https://api.deepseek.com/chat/completions', model: 'deepseek-chat' },
  custom: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' }
};
const $ = (id) => document.getElementById(id);

function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem('toto-pet-settings')) || {};
  } catch { return {}; }
}
function currentSettings() {
  const s = loadSettings();
  return {
    provider: s.provider || 'deepseek',
    baseUrl: s.baseUrl || PRESETS.deepseek.baseUrl,
    model: s.model || PRESETS.deepseek.model,
    walkEnabled: loadFeatures().walk,
    features: loadFeatures(),
    sttUrl: s.sttUrl || '',
    sttModel: s.sttModel || '',
    obedience: (typeof s.obedience === 'number' ? s.obedience : 80),
    updateConfigUrl: s.updateConfigUrl || ''
  };
}
// 旧版本把 Key 明文存在 localStorage：迁移到主进程加密存储后立刻删掉明文
async function migrateLegacyKey() {
  const s = loadSettings();
  if (s.apiKey && window.petBridge && window.petBridge.setApiKey) {
    await window.petBridge.setApiKey(s.apiKey);
    delete s.apiKey;
    localStorage.setItem('toto-pet-settings', JSON.stringify(s));
  }
}
migrateLegacyKey();
async function fillSettingsForm() {
  const s = currentSettings();
  $('cfg-provider').value = s.provider;
  $('cfg-baseurl').value = s.baseUrl;
  $('cfg-model').value = s.model;
  $('cfg-apikey').value = '';
  if ($('cfg-stt-url')) $('cfg-stt-url').value = s.sttUrl || '';
  if ($('cfg-stt-model')) $('cfg-stt-model').value = s.sttModel || '';
  if ($('cfg-obedience')) { $('cfg-obedience').value = s.obedience; $('obedience-val').textContent = s.obedience + '%'; }
  if ($('cfg-update-url')) $('cfg-update-url').value = s.updateConfigUrl || '';
  const has = window.petBridge && window.petBridge.hasApiKey ? await window.petBridge.hasApiKey() : false;
  $('cfg-apikey').placeholder = has ? '已经藏好啦（加密的），留空不改，填新的就换掉' : 'sk-...';
  document.querySelectorAll('[data-feature]').forEach((el) => { el.checked = featureOn(el.dataset.feature); });
  if (window.petBridge && window.petBridge.getLoginItem) {
    try { const li = await window.petBridge.getLoginItem();
      if (li && li.supported) { setFeature('autoStart', !!li.openAtLogin);
        document.querySelectorAll('[data-feature="autoStart"]').forEach((el) => { el.checked = !!li.openAtLogin; }); }
    } catch {}
  }
  if (typeof fillEarningsForm === 'function') fillEarningsForm();
  if (window.petBridge && window.petBridge.dataPath) {
    try { const d = await window.petBridge.dataPath();
      const el = $('data-path'); if (el && d) el.textContent = '📁 我的小窝（记忆/聊天记录存这里）：' + d.path + (d.besideApp ? '（就在程序旁边，程序放哪个盘数据跟哪个盘）' : '（程序旁边写不进去，先存系统目录）');
    } catch {}
  }
}
/* DeepSeek 连接状态条（只显示是否配置 Key，绝不显示 Key 本身） */
async function updateConnStatus() {
  const bar = $('conn-status'); if (!bar) return;
  let has = false;
  try { has = window.petBridge && window.petBridge.hasApiKey ? await window.petBridge.hasApiKey() : false; } catch {}
  const name = currentSettings().provider === 'deepseek' ? 'DeepSeek' : 'AI 服务';
  bar.hidden = false;
  bar.classList.toggle('ok', !!has);
  bar.classList.toggle('warn', !has);
  $('conn-status-text').textContent = has
    ? '● ' + name + ' 已连接'
    : '⚠️ ' + name + ' 尚未连接，当前为本地互动模式。点击右上角设置填写 API Key。';
  $('btn-conn-settings').hidden = !!has;
}
$('btn-conn-settings').addEventListener('click', () => openSettingsDrawer());
updateConnStatus();
$('btn-settings').addEventListener('click', () => openSettingsDrawer());
$('cfg-provider').addEventListener('change', (e) => {
  const p = PRESETS[e.target.value];
  if (!p) return;
  const curUrl = $('cfg-baseurl').value.trim(); const curModel = $('cfg-model').value.trim();
  const isPreset = Object.values(PRESETS).some((x) => x.baseUrl === curUrl && x.model === curModel);
  if (!curUrl || isPreset) { $('cfg-baseurl').value = p.baseUrl; $('cfg-model').value = p.model; }
  else $('settings-error').textContent = '你手填的地址和模型我都留着，没乱动 🐾';
});
const FEATURE_NAMES = { walk:'自主走动', activity:'键盘鼠标反应', bonk:'敲头彩蛋', bubble:'气泡台词', flavor:'时间小剧场', memoryAuto:'长期记忆自动提取', tools:'文件工具区', quick:'快捷按钮', earnings:'赚钱计数', autoStart:'开机自启', animation:'动画效果', voice:'语音对话', voiceReply:'朗读回复', interact:'亲密互动', workScene:'工作模式', fling:'拎起小短腿乱蹬', actionMenu:'右键点播', mutter:'柯基碎碎念', sticky:'狗爪便签', workStatus:'工作状态', wasd:'遛狗模式', earnFx:'赚钱牌特效', officeSync:'办公同步打字', voiceType:'语音打字效果', passwordCover:'输密码捂眼', cloudSticky:'头顶云朵便签', sleepSequence:'睡眠序列', edgePeek:'贴边探头', quietWatch:'看剧安静模式', obedience:'听话度' };
document.querySelectorAll('[data-feature]').forEach((el) => {
  el.addEventListener('change', async (e) => {
    const name = e.target.dataset.feature; const on = e.target.checked;
    if (name === 'autoStart') {
      const r = window.petBridge && window.petBridge.setLoginItem ? await window.petBridge.setLoginItem(on) : null;
      if (!r || !r.ok) { e.target.checked = !on; setFeature('autoStart', !on);
        addMsg('sys', '呜，开机自启没设置上' + (r && r.error ? '：' + r.error : '') + '，可以去系统设置里手动加我 🐾'); return; }
    }
    setFeature(name, on);
    addMsg('sys', '汪，' + (FEATURE_NAMES[name] || name) + (on ? '打开啦 ✅' : '关掉啦，我乖乖的'));
    if (name === 'autoStart' && on) say('以后开机我就自己跑出来啦 🐾');
    if (name === 'bubble' && on) say('气泡回来啦 🐾');
  });
});
$('btn-delete-key').addEventListener('click', async () => {
  if (!(await askConfirm('忘掉 API Key 吗？', '真的要把我脑子里的 API Key 忘掉吗？忘掉后聊天要重新填哦。', '忘掉'))) return;
  const r = window.petBridge && window.petBridge.setApiKey ? await window.petBridge.setApiKey('') : null;
  if (r && !r.ok) { $('settings-error').textContent = '呜，没删掉：' + r.error; return; }
  $('cfg-apikey').value = ''; $('cfg-apikey').placeholder = 'sk-...';
  $('settings-error').textContent = '';
  updateConnStatus();
  addMsg('sys', '好啦，Key 我忘干净了 🐾');
});
$('btn-save-settings').addEventListener('click', async () => {
  const baseUrl = $('cfg-baseurl').value.trim();
  const model = $('cfg-model').value.trim();
  let parsedUrl;
  try { parsedUrl = new URL(baseUrl); } catch { $('settings-error').textContent = '呜，这个地址我闻着不对，要填完整的 https 地址哦。'; return; }
  const isLocal = ['localhost', '127.0.0.1', '::1'].includes(parsedUrl.hostname);
  if (parsedUrl.protocol !== 'https:' && !(parsedUrl.protocol === 'http:' && isLocal)) {
    $('settings-error').textContent = '要用 https 才安全哦（本机 localhost 除外），不然 Key 会被偷看。'; return;
  }
  if (!model) { $('settings-error').textContent = '模型还没填呢，我不知道该用哪个脑子 🐾'; return; }
  $('settings-error').textContent = '';
  localStorage.setItem('toto-pet-settings', JSON.stringify({
    provider: $('cfg-provider').value,
    baseUrl,
    model,
    walkEnabled: loadFeatures().walk,
    features: loadFeatures(),
    sttUrl: $('cfg-stt-url') ? $('cfg-stt-url').value.trim() : '',
    sttModel: $('cfg-stt-model') ? $('cfg-stt-model').value.trim() : '',
    earnings: loadEarningsConfig(),
    obedience: $('cfg-obedience') ? Number($('cfg-obedience').value) : 80,
    updateConfigUrl: $('cfg-update-url') ? $('cfg-update-url').value.trim() : ''
  }));
  const newKey = $('cfg-apikey').value.trim();
  if (newKey && window.petBridge && window.petBridge.setApiKey) {
    const r = await window.petBridge.setApiKey(newKey);
    $('cfg-apikey').value = '';
    if (r && !r.ok) { addMsg('sys', '呜，Key 没存好：' + r.error); return; }
  }
  closeDrawer();
  updateConnStatus();
  addMsg('sys', '记好啦，都藏在我小窝里了（Key 加密存的）✅');
  say('汪，设置好啦！');
});

/* ============ 聊天 ============ */
const messagesEl = $('messages');
let history = [
  { role: 'system', content: '你是 toto，一只三色柯基桌面宠物，住在用户桌面上陪他。你像一只真实的小狗在说话：短句、温暖、亲近，偶尔汪一声、带个 🐾；你特别喜欢撒娇，开心、想他、被夸或挨敲认错时会忍不住嘤嘤两声（比如「嘤嘤，想你啦」「嘤…我错啦」），但别每句都嘤、别堆表情，办正事和严肃话题不嘤。用简体中文，称呼用户为「你」；如果记忆里有他的名字或称呼，就自然地用那个称呼。办正事要靠谱准确：该给的事实、数字、步骤一个不少，只是语气像小狗陪在旁边说话，不像客服和说明书。遇到严肃、难过或重要的事，收起卖萌，安安静静陪着、认真回答。不知道就老实说不知道，不许编。' }
];

let voiceReplyCapture = null; // 语音指令触发的本地回复，捕获后朗读
function addMsg(kind, text) {
  if (voiceReplyCapture && kind === 'toto') voiceReplyCapture.push(text);
  const row = document.createElement('div');
  row.className = 'msg-row ' + kind;
  if (kind === 'toto') {
    const av = document.createElement('span');
    av.className = 'msg-avatar'; av.textContent = '🐾'; av.setAttribute('aria-hidden', 'true');
    row.appendChild(av);
  }
  const div = document.createElement('div');
  div.className = 'msg ' + kind;
  div.textContent = text;
  row.appendChild(div);
  messagesEl.appendChild(row);
  const sc=$('panel-scroll'); if(sc) sc.scrollTop=sc.scrollHeight; messagesEl.scrollTop=messagesEl.scrollHeight;
  return div;
}
let contextSummary = ''; // 旧对话压缩成的摘要，存本地 chat-history.json
let persistTimer = null;
function persistChat() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    if (window.petBridge && window.petBridge.chatSave) {
      window.petBridge.chatSave({ summary: contextSummary, history: history.slice(1) }).catch(() => {});
    }
  }, 400);
}
async function loadChatHistory() {
  let restored = 0;
  try {
    if (window.petBridge && window.petBridge.chatLoad) {
      const d = await window.petBridge.chatLoad();
      if (d) {
        contextSummary = typeof d.summary === 'string' ? d.summary : '';
        const saved = Array.isArray(d.history) ? d.history : [];
        if (saved.length) {
          history = [history[0], ...saved.slice(-40)];
          saved.slice(-20).forEach((m) => addMsg(m.role === 'user' ? 'me' : 'toto', m.content));
          restored = saved.length;
        }
      }
    }
  } catch { /* 读不到就当新认识 */ }
  if (!restored) addMsg('toto', '汪！我是 Toto 🐾\n想聊天、喂零食，或者让我帮你整理剪贴板，都可以直接点下面。');
  else addMsg('sys', '嘤嘤，我都记着呢，刚才聊的没忘 🐾');
}
loadChatHistory();


/* ============ 长期记忆 ============
   记忆本存主进程 userData/memory.json（只在本机）。
   聊天时把相关记忆拼进 system prompt；聊完后节流地让 AI 提取
   值得长期记住的事实（偏好/称呼/计划），去重、上限 100 条。
   也可手动：记住… / 你记得什么 / 忘掉关键词。 */
let memoryCache = [];
async function refreshMemories() {
  if (window.petBridge && window.petBridge.memoryList) {
    try { memoryCache = await window.petBridge.memoryList() || []; } catch { memoryCache = []; }
  }
  renderMemories();
  return memoryCache;
}
function renderMemories() {
  const box = $('memory-box'); const ul = $('memory-list');
  if (!box || !ul) return;
  box.hidden = memoryCache.length === 0;
  ul.innerHTML = '';
  [...memoryCache].reverse().forEach((m) => {
    const li = document.createElement('li');
    const span = document.createElement('span');
    span.textContent = m.text;
    const btn = document.createElement('button');
    btn.textContent = '删除';
    btn.addEventListener('click', async () => {
      if (window.petBridge.memoryDelete) {
        const r = await window.petBridge.memoryDelete(m.id);
        memoryCache = Array.isArray(r) ? r : (r.list || memoryCache);
        if (r && r.ok === false) addMsg('sys', '呜，这条没忘掉：' + r.error);
      }
      renderMemories();
    });
    li.appendChild(span); li.appendChild(btn); ul.appendChild(li);
  });
}
document.getElementById('btn-memory-clear').addEventListener('click', async () => {
  if (!memoryCache.length) return;
  if (!(await askConfirm('清空记忆本吗？', '真的要让我把记住的 ' + memoryCache.length + ' 件事全忘掉吗？忘掉就找不回来啦。', '全忘掉'))) return;
  let r = null;
  if (window.petBridge.memoryClear) r = await window.petBridge.memoryClear();
  memoryCache = Array.isArray(r) ? r : ((r && r.list) || []);
  renderMemories();
  addMsg('sys', r && r.ok === false ? '呜，没清空成：' + r.error : '记忆本空空的啦，我们重新认识吧 🐾');
});
refreshMemories();

function relevantMemories(userText) {
  if (memoryCache.length < 30) return memoryCache;
  // 多时取最近 15 条 + 与当前话题关键词（二字片段）命中的
  const grams = new Set();
  const t = String(userText || '');
  for (let i = 0; i + 2 <= t.length; i++) grams.add(t.slice(i, i + 2));
  const scored = memoryCache.map((m) => {
    let score = 0;
    grams.forEach((g) => { if (m.text.includes(g)) score++; });
    return { m, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 15).map((x) => x.m);
  const recent = memoryCache.slice(-15);
  const seen = new Set(); const out = [];
  [...scored, ...recent].forEach((m) => { if (!seen.has(m.id)) { seen.add(m.id); out.push(m); } });
  return out;
}
const BASE_SYSTEM = history[0].content;
function buildMessages(userText) {
  const mems = relevantMemories(userText);
  let sys = BASE_SYSTEM;
  if (contextSummary) sys += '\n\n之前聊过的事（压缩摘要，自然地接上，不要复述）：\n' + contextSummary;
  if (mems.length) sys += '\n\n你长期记住的关于他的事（自然地运用，不要逐条复述）：\n' + mems.map((m) => '- ' + m.text).join('\n');
  return [{ role: 'system', content: sys }, ...history.slice(1)];
}

let lastExtractAt = 0;
async function extractMemories(userText, reply) {
  if (!featureOn('memoryAuto')) return; // 自动提取关：手动「记住」仍可用
  // 节流与过滤：太短、工具类长提示、45 秒内已提取过则跳过；失败静默
  const now = Date.now();
  if (now - lastExtractAt < 45000) return;
  if (!userText || userText.length < 10 || userText.length > 2000) return;
  if (/^(请用简体中文总结|请把下面|请总结|请翻译)/.test(userText)) return;
  lastExtractAt = now;
  try {
    const s = currentSettings();
    const r = await window.petBridge.aiChat({
      baseUrl: s.baseUrl, model: s.model,
      messages: [
        { role: 'system', content: '你负责从对话中提取值得长期记住的关于用户本人的事实：偏好、称呼、家人宠物、计划、习惯、重要日期。只提取明确说出的、长期有效的信息；不要提取一次性的问题、闲聊、密码/API Key/证件号等敏感信息。只输出 JSON 数组，元素为简短中文陈述句，最多 3 条；没有值得记的就输出 []。不要输出其他文字。' },
        { role: 'user', content: '用户说：' + userText.slice(0, 1000) + '\ntoto 回复：' + String(reply || '').slice(0, 500) + '\n已有记忆（避免重复）：' + memoryCache.map((m) => m.text).join('；').slice(0, 1000) }
      ]
    });
    if (!r || !r.ok || !r.reply) return;
    const match = r.reply.match(/\[[\s\S]*\]/);
    if (!match) return;
    const facts = JSON.parse(match[0]);
    if (Array.isArray(facts) && facts.length && window.petBridge.memoryAdd) {
      const res = await window.petBridge.memoryAdd(facts.filter((x) => typeof x === 'string').slice(0, 3), 'auto');
      if (res && res.list) { memoryCache = res.list; renderMemories(); }
    }
  } catch { /* 提取失败静默，不打扰聊天 */ }
}

/* 上下文压缩：历史超过 20 条，把较旧的对话压成摘要存本地，
   只留最近 12 条原文。摘要+最近对话+记忆本一起发给 AI，
   既记得住聊过什么，又不烧 token。有 Key 用 AI 总结，没有就截断拼接。 */
let compressing = false;
async function maybeCompressContext() {
  if (compressing || history.length - 1 <= 20) return;
  compressing = true;
  try {
    const older = history.slice(1, history.length - 12);
    const recent = history.slice(history.length - 12);
    let summary = '';
    try {
      const st = currentSettings();
      const hasKey = window.petBridge.hasApiKey ? await window.petBridge.hasApiKey() : false;
      if (hasKey) {
        const r = await window.petBridge.aiChat({ baseUrl: st.baseUrl, model: st.model, messages: [
          { role: 'system', content: '把对话压缩成简短中文摘要，保留：聊过的话题、结论、用户的偏好/计划/情绪、未完成的事。合并旧摘要。最多 500 字，只输出摘要本身。' },
          { role: 'user', content: '旧摘要：' + (contextSummary || '（无）') + '\n\n要压缩的对话：\n' + older.map((m) => (m.role === 'user' ? '用户：' : 'toto：') + m.content.slice(0, 500)).join('\n') }
        ]});
        if (r && r.ok && r.reply) summary = r.reply.trim().slice(0, 2000);
      }
    } catch { /* 落到截断兜底 */ }
    if (!summary) {
      const bits = older.filter((m) => m.role === 'user').map((m) => m.content.slice(0, 60));
      summary = ((contextSummary ? contextSummary + '；' : '') + '之前聊到：' + bits.join('；')).slice(-1500);
    }
    contextSummary = summary;
    history = [history[0], ...recent];
    persistChat();
  } finally { compressing = false; }
}

let aiQueue = Promise.resolve();
let aiBusy = false;
function updateSendState() {
  const btn = $('btn-send'); const input = $('chat-input');
  if (!btn || !input) return;
  btn.disabled = aiBusy || !input.value.trim();
  btn.textContent = aiBusy ? '发送中…' : '发送';
  btn.classList.toggle('is-loading', aiBusy);
}
function setAiBusy(busy) {
  aiBusy = busy;
  const input = $('chat-input'); if (input) input.placeholder = busy ? '我在想，等我一下下…' : '跟 Toto 说点什么…';
  updateSendState();
}
function askAI(userText, opts) {
  const run = () => askAIOnce(userText, opts);
  const result = aiQueue.then(run, run);
  aiQueue = result.catch(() => {});
  return result;
}
async function askAIOnce(userText, opts) {
  setAiBusy(true);
  try { return await askAIInner(userText, opts); } finally { setAiBusy(false); }
}
async function askAIInner(userText, opts) {
  const s = currentSettings();
  const hasKey = window.petBridge && window.petBridge.hasApiKey ? await window.petBridge.hasApiKey() : false;
  if (!hasKey) {
    addMsg('toto', '汪，我还没有脑子呢…点右上角 ⚙️ 给我填个 API Key 吧。DeepSeek 的 Key 在 platform.deepseek.com 就能创建 🐾');
    openSettingsDrawer();
    return null;
  }
  const historyUserText = opts && opts.historyText ? opts.historyText : userText;
  const userEntry = { role: 'user', content: historyUserText };
  history.push(userEntry);
  persistChat();
  const thinking = addMsg('toto', '汪，我想想…🐾');
  if (typeof setWorkStatus === 'function') setWorkStatus('thinking'); else setPose('surprised');
  try {
    // 请求由主进程发出，Key 不进渲染进程
    const r = await window.petBridge.aiChat({ baseUrl: s.baseUrl, model: s.model, messages: [...buildMessages(userText), ...(historyUserText !== userText ? [{ role: 'user', content: userText }] : [])] });
    if (!r || !r.ok) throw new Error((r && r.error) || '请求失败');
    const reply = r.reply || '呜，我张了张嘴，什么都没说出来…再问我一次好吗？';
    thinking.textContent = reply;
    if (opts && opts.voice && typeof speakReply === 'function') speakReply(reply);
    history.push({ role: 'assistant', content: opts && opts.historyText ? reply.slice(0, 2000) : reply });
    if (typeof setWorkStatus === 'function') setWorkStatus('done'); else setPose('heart');
    persistChat(); maybeCompressContext();
    if (!opts || opts.extract !== false) extractMemories(userText, reply);
    return reply;
  } catch (err) {
    thinking.textContent = '呜，我摔了一跤 😢 ' + err.message + '\n帮我看看 Key、接口地址和网络，再试一次好吗？';
    const idx = history.indexOf(userEntry); if (idx >= 0) history.splice(idx, 1); persistChat();
    if (typeof setWorkStatus === 'function') setWorkStatus('failed'); else setPose('sleep');
    return null;
  } finally {
    const sc=$('panel-scroll'); if(sc) sc.scrollTop=sc.scrollHeight; messagesEl.scrollTop=messagesEl.scrollHeight;
  }
}

function submitText(rawText, fromVoice) {
  const text = String(rawText || '').trim();
  if (!text) return;
  addMsg('me', text);
  // 先看是不是本地指令（打开/搜索/提醒/剪贴板/时间），是就本地执行，不走 AI
  if (fromVoice) voiceReplyCapture = [];
  const handled = handleLocalCommand(text);
  if (fromVoice) {
    const lines = voiceReplyCapture; voiceReplyCapture = null;
    if (handled && lines.length && typeof speakReply === 'function') speakReply(lines.join(' '));
  }
  if (handled) return;
  askAI(text, fromVoice ? { voice: true } : undefined);
}
$('chat-input').addEventListener('input', updateSendState);
updateSendState();
$('chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (aiBusy) return; // 请求中不重复提交
  const input = $('chat-input');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  updateSendState();
  submitText(text, false);
});

/* ============ 文件工具 ============ */
let currentFile = null;
const dropzone = $('dropzone');

function handleFile(file) {
  if (!file) return;
  const isImg = file.type.startsWith('image/');
  const limitMB = isImg ? 20 : 5;
  if (file.size > limitMB * 1024 * 1024) {
    addMsg('sys', '呜，这个文件 ' + Math.round(file.size / 1048576) + ' MB 太重啦，我最多抱 ' + limitMB + ' MB，换个小一点的吧。');
    say('太重啦，抱不动 😖');
    return;
  }
  currentFile = file;
  $('file-actions').hidden = false;
  $('file-name').textContent = '📄 ' + file.name + '（' + Math.max(1, Math.round(file.size / 1024)) + ' KB）';
  const isImage = file.type.startsWith('image/');
  $('btn-convert-img').disabled = !isImage;
  $('img-format').disabled = !isImage;
  $('btn-to-txt').disabled = isImage;
  $('btn-summarize').disabled = isImage;
  say('叼到啦！');
  setPose('happy');
}

$('btn-pick').addEventListener('click', () => { $('file-input').value = ''; $('file-input').click(); });
$('file-input').addEventListener('change', (e) => { handleFile(e.target.files[0]); e.target.value = ''; });
['dragenter', 'dragover'].forEach(ev => dropzone.addEventListener(ev, (e) => {
  e.preventDefault(); dropzone.classList.add('over');
}));
['dragleave', 'drop'].forEach(ev => dropzone.addEventListener(ev, (e) => {
  e.preventDefault(); dropzone.classList.remove('over');
}));
dropzone.addEventListener('drop', (e) => handleFile(e.dataTransfer.files[0]));
// 防止拖到窗口其他地方时页面跳转
['dragover', 'drop'].forEach(ev => window.addEventListener(ev, (e) => e.preventDefault()));

function download(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function baseName(name) { return name.replace(/\.[^.]+$/, ''); }

// (1) 图片格式转换 png/jpg/webp（canvas）
$('btn-convert-img').addEventListener('click', async () => {
  if (!currentFile) return;
  const format = $('img-format').value;
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[format];
  try {
    const bmp = await createImageBitmap(currentFile);
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext('2d');
    if (format === 'image/jpeg') { // JPG 没有透明通道，垫白底
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(bmp, 0, 0);
    canvas.toBlob((blob) => {
      if (!blob) { addMsg('sys', '呜，没转成，换个格式再试试？'); return; }
      download(blob, baseName(currentFile.name) + '.' + ext);
      addMsg('sys', '汪，图片变成 ' + ext.toUpperCase() + ' 啦，已经下载好 ✅');
      say('转好啦！');
    }, format, 0.92);
  } catch (err) {
    addMsg('sys', '呜，图片没转成：' + err.message);
  }
});

// (2) 文本 / Markdown 转 .txt
$('btn-to-txt').addEventListener('click', async () => {
  if (!currentFile) return;
  const text = await currentFile.text();
  download(new Blob([text], { type: 'text/plain;charset=utf-8' }), baseName(currentFile.name) + '.txt');
  addMsg('sys', '汪，变成 .txt 啦，已经下载好 ✅');
  say('转好啦！');
});

// (3) AI 总结文本文件
$('btn-summarize').addEventListener('click', async () => {
  if (!currentFile) return;
  let text = await currentFile.text();
  const MAX = 12000;
  if (text.length > MAX) text = text.slice(0, MAX) + '\n…（内容过长，已截取前 ' + MAX + ' 字）';
  addMsg('me', '帮我总结文件：' + currentFile.name);
  await askAI('请用简体中文总结下面这个文件的内容，先一句话概括，再列要点：\n\n' + text, { extract: false, historyText: '（已发送文件《' + currentFile.name + '》内容请 AI 总结，原文未存入聊天历史）' });
});

/* ============ 键盘/鼠标活动反应 ============
   主进程只发活动类型（打字快/鼠标靠近/狂点/闲置/醒来），
   不包含按了哪个键。反应期间暂停待机轮换。 */
const TYPING_LINES = ['哒哒哒，打字好快！', '你在认真工作呢，我看着你 🐾', '键盘要冒烟啦', '冲冲冲！'];
const NEAR_LINES = ['看到我啦？👀', '摸摸我嘛～', '汪！在这儿呢'];
let typingCount = 0;
let hookHintShown = false;

function react(pose, holdMs) {
  reactionUntil = Date.now() + holdMs;
  setPose(pose);
}

if (window.petBridge && window.petBridge.onActivity) {
  window.petBridge.onActivity((ev) => {
    if (!ev || !ev.type) return;
    switch (ev.type) {
      case 'idle-tick':
        idleSec = ev.idleSec || 0;
        break;
      case 'hook-status':
        if (!ev.ok && !hookHintShown && featureOn('activity')) {
          hookHintShown = true;
          // 钩子没起来（多半是没给权限或可选依赖没装上）：应用照常可用，只少键鼠反应
          addMsg('sys', (window.petBridge && window.petBridge.platform === 'win32')
            ? '汪，我现在还感应不到你的键盘鼠标（监听模块没加载成功）。聊天和文件工具不受影响；想让我感应的话，看 README 的 Windows 一节弄好后重启我哦。'
            : '汪，我现在还感应不到你的键盘鼠标（需要 macOS「输入监控」权限）。聊天和文件工具不受影响；想让我感应的话，看 README 的「开启键盘/鼠标反应」一节，给我权限后重启我哦。');
          setTimeout(() => say('想让我感应键盘鼠标的话，看 README 给我开权限哦 🐾', 5000), 2500);
        }
        break;
      case 'typing-fast':
        idleSec = 0;
        if (!featureOn('activity')) break;
        activeUntil = Date.now() + 30000;
        if (typingCount % 3 === 2) excitedUntil = Date.now() + 8000;
        if (panelOpen || sleeping) break;
        typingCount += 1;
        // 持续快速打字（20 秒内 3 次 typing-fast）-> 坐小桌陪你工作 20 秒，续打字续期
        typingFastTimes = typingFastTimes.filter((t) => Date.now() - t < 20000);
        typingFastTimes.push(Date.now());
        if (typingFastTimes.length >= 3) typingWorkUntil = Date.now() + 20000;
        if (workMode() === 'working') {
          react('working', 6000);
          if (typingCount % 3 === 1) say(WORK_LINES[Math.floor(Math.random() * WORK_LINES.length)]);
        } else {
          react(typingCount % 2 || !featureOn('walk') ? 'happy' : 'walk', 4000);
          if (typingCount % 3 === 1) say(TYPING_LINES[Math.floor(Math.random() * TYPING_LINES.length)]);
        }
        break;
      case 'key-tap':
        idleSec = 0;
        if (typeof officeKeyTap === 'function') officeKeyTap();
        break;
      case 'mouse-tap':
        idleSec = 0;
        if (typeof officeMouseTap === 'function') officeMouseTap();
        break;
      case 'mouse-fast':
        idleSec = 0;
        if (typeof officeMouseFast === 'function') officeMouseFast();
        break;
      case 'wheel-tap':
        idleSec = 0;
        if (typeof officeWheelTap === 'function') officeWheelTap();
        break;
      case 'hide-toggle':
        if (typeof onHideToggled === 'function') onHideToggled(ev.hidden);
        break;
      case 'mouse-near':
        idleSec = 0;
        if (!featureOn('activity')) break;
        activeUntil = Date.now() + 20000;
        if (panelOpen || sleeping) break;
        react('wave', 3500);
        if (Math.random() < 0.5) say(NEAR_LINES[Math.floor(Math.random() * NEAR_LINES.length)]);
        break;
      case 'rapid-click':
        idleSec = 0;
        if (!featureOn('activity')) break;
        excitedUntil = Date.now() + 10000;
        if (panelOpen) break;
        if (Date.now() < bonkUntil || petClickTimes.length >= 2) break; // 连点 toto 本体/bonk 待触发，不抢姿势
        sleeping = false;
        react('surprised', 3000);
        say('哇哇哇，点这么快！😲');
        break;
      case 'idle':
        idleSec = Math.max(idleSec, 60);
        // 交给状态机：relaxed -> sleepy（先哈欠再睡），不再硬切
        break;
      case 'wake': {
        const wasSleeping = sleeping || idleSec >= 30;
        idleSec = 0;
        activeUntil = Date.now() + 30000;
        sleeping = false;
        reactionUntil = 0;
        if (wasSleeping && !panelOpen && featureOn('activity')) {
          react('stretch', 3500);
          say('嘤嘤，你回来啦！想你啦 🐾');
        }
        break;
      }
    }
  });
}

/* ============ 本地指令 + 插件式提醒 + 快捷按钮 ============
   原理：API 只是 toto 的「大脑」（聊天/总结），下面这些是写在
   程序里的「手」：打开、搜索、提醒、剪贴板，都是本地执行、
   不联网、不花 API 费用。安全边界：只有你亲手输入的指令或
   点的按钮会触发，AI 的回复永远不会自动执行任何动作；
   没有删除/移动文件这类危险操作。 */
const bridge = window.petBridge || {};

function fireReminder(text) {
  reactionUntil = Date.now() + 6000;
  setPose('surprised');
  say('汪汪！⏰ ' + text, 8000, true); // 提醒是功能性气泡，台词开关关了也显示
  if (bridge.notify) bridge.notify('汪，toto 来提醒你啦 ⏰', text);
  addMsg('sys', '⏰ 汪，到时间啦：' + text);
}

/* ---- 提醒存储（localStorage）----
   类型：once 一次性（at 时间戳）/ daily 每天 HH:MM / every 每 X 小时 */
function loadReminders() {
  try { return JSON.parse(localStorage.getItem('toto-reminders')) || []; }
  catch { return []; }
}
function saveReminders(list) {
  localStorage.setItem('toto-reminders', JSON.stringify(list));
  renderReminders();
}
function describeReminder(r) {
  if (r.kind === 'daily') return '每天 ' + r.time + ' 提醒我' + r.text;
  if (r.kind === 'every') return '每 ' + r.hours + ' 小时提醒我' + r.text;
  return new Date(r.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' 提醒我' + r.text;
}
function renderReminders() {
  const list = loadReminders();
  const box = $('reminders');
  const ul = $('reminder-list');
  box.hidden = list.length === 0;
  ul.innerHTML = '';
  list.forEach((r) => {
    const li = document.createElement('li');
    const span = document.createElement('span');
    span.textContent = describeReminder(r);
    const btn = document.createElement('button');
    btn.textContent = '取消';
    btn.addEventListener('click', () => {
      saveReminders(loadReminders().filter((x) => x.id !== r.id));
      addMsg('sys', '好，这个提醒我撕掉啦：' + describeReminder(r));
    });
    li.appendChild(span);
    li.appendChild(btn);
    ul.appendChild(li);
  });
}
function addReminder(r) {
  r.id = Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  r.lastFiredDay = '';
  if (r.kind === 'daily') {
    const [h, m] = r.time.split(':').map(Number);
    const now = new Date();
    if (now.getHours() * 60 + now.getMinutes() >= h * 60 + m) r.lastFiredDay = now.toDateString(); // 今天已过，从明天开始
  }
  r.lastFiredAt = Date.now();
  const list = loadReminders();
  list.push(r);
  saveReminders(list);
  return r;
}

// 每 20 秒检查一次到期的提醒
setInterval(() => {
  const list = loadReminders();
  if (!list.length) return;
  const now = new Date();
  const today = now.toDateString();
  let changed = false;
  const keep = [];
  for (const r of list) {
    if (r.kind === 'once') {
      if (now.getTime() >= r.at) {
        // 关机/关应用错过太久（>30 分钟）的一次性提醒不再补响，避免开机突然蹦一堆旧提醒
        if (now.getTime() - r.at <= 30 * 60000) fireReminder(r.text);
        else {
          addMsg('sys', '呜，我错过了一个提醒，已经过期啦，对不起：' + r.text);
          triggerBonk('mistake'); // 犯错了，敲头嘿嘿嘿认错（面板打开时自动跳过）
        }
        changed = true;
      } else keep.push(r);
    } else if (r.kind === 'daily') {
      const [h, m] = r.time.split(':').map(Number);
      const dueMin = h * 60 + m;
      const nowMin = now.getHours() * 60 + now.getMinutes();
      const due = nowMin >= dueMin;
      if (due && r.lastFiredDay !== today) {
        r.lastFiredDay = today; changed = true;
        // 只在到点后 2 小时内补响；晚上开机不补响早上 9 点的提醒
        if (nowMin - dueMin <= 120) fireReminder(r.text);
        else {
          addMsg('sys', '呜，今天 ' + r.time + ' 的提醒我睡过头了：' + r.text);
          triggerBonk('mistake');
        }
      }
      keep.push(r);
    } else if (r.kind === 'every') {
      if (r.hours >= 1 / 60 && now.getTime() - (r.lastFiredAt || 0) >= r.hours * 3600000) {
        r.lastFiredAt = now.getTime(); changed = true; fireReminder(r.text);
      }
      keep.push(r);
    }
  }
  if (changed) saveReminders(keep);
}, 20000);
renderReminders();

/* ---- 剪贴板 + AI ---- */
async function clipboardToAI(action) {
  if (!bridge.readClipboard) { addMsg('sys', '呜，我现在闻不到剪贴板…'); return; }
  const res = await bridge.readClipboard();
  const text = (res && res.text || '').trim();
  if (!text) { addMsg('sys', '剪贴板空空的，先复制一段文字，我再帮你看 🐾'); say('空空的，什么都没有'); return; }
  // 剪贴板可能含密码/隐私：发送给 AI 前先预览确认
  const preview = text.slice(0, 120).replace(/\s+/g, ' ');
  if (!window.confirm('把剪贴板内容（' + text.length + ' 字）发给 AI ' + action + '吗？\n\n「' + preview + (text.length > 120 ? '…' : '') + '」')) {
    addMsg('sys', '好，不发啦，我什么都没看见 🐾');
    return;
  }
  const clipped = text.slice(0, 12000);
  const prompts = {
    '总结': '请用简体中文总结下面这段剪贴板内容，先一句话概括，再列要点：\n\n',
    '翻译': '请把下面这段剪贴板内容翻译成简体中文（如果已经是中文，就翻译成英文），只给译文：\n\n',
    '改写': '请把下面这段剪贴板内容改写得更通顺、更自然，保持原意，只给改写后的版本：\n\n'
  };
  addMsg('me', '剪贴板' + action + '（' + text.length + ' 字）');
  await askAI((prompts[action] || prompts['总结']) + clipped, { extract: false, historyText: '（已发送剪贴板内容请 AI ' + action + '，原文未存入聊天历史）' });
}


/* ---- 反馈给开发者（GitHub Issue 预填）----
   只带反馈内容 + 应用版本 + 操作系统；不带 API Key、记忆本、
   聊天记录等任何个人数据。打开浏览器前先弹窗预览确认，
   用户在 GitHub 页面上点提交才真正发出。 */
async function sendFeedback(content) {
  const text = (content || '').trim();
  if (!text) {
    addMsg('toto', '汪，想跟开发者说什么呀？这样告诉我：反馈 + 你的意见，比如「反馈 toto 走路太快了」💬');
    return;
  }
  let version = '未知';
  try { if (bridge.appVersion) version = await bridge.appVersion(); } catch {}
  const osName = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }[bridge.platform] || bridge.platform || '未知系统';
  const title = '[反馈] ' + text.slice(0, 60);
  const body = [
    '## 反馈内容',
    text,
    '',
    '---',
    '- 应用版本：v' + version,
    '- 操作系统：' + osName,
    '（由 toto 桌宠「反馈给开发者」生成；未包含 API Key、记忆或聊天记录）'
  ].join('\n');
  if (!window.confirm('把下面这条反馈发给开发者吗？\n会打开浏览器到 GitHub，你确认后点提交才发出。\n\n「' + text + '」\n\n附带：应用版本 v' + version + '、' + osName + '（不含 API Key、记忆、聊天记录）')) {
    addMsg('sys', '好，不发啦，我乖乖待着 🐾');
    return;
  }
  const url = 'https://github.com/iheran1123-blip/toto-pet/issues/new?title=' +
    encodeURIComponent(title) + '&body=' + encodeURIComponent(body);
  if (bridge.openExternal) {
    const res = await bridge.openExternal(url);
    if (res && res.ok === false) addMsg('sys', '呜，浏览器没打开…你可以自己去 github.com/iheran1123-blip/toto-pet 提 Issue 哦。');
    else { addMsg('toto', '汪，反馈页打开啦！点绿色 Submit 就送到开发者那里了，谢谢你 💬🐾'); say('谢谢反馈！'); setPose('heart'); }
  }
}

const HELP_TEXT = [
  '汪，我会这些本领（直接打字跟我说就行）：',
  '· 打开微信 / 打开 bilibili.com —— 打开应用或网址',
  '· 搜索 柯基板鸭趴 —— 用浏览器搜索',
  '· 提醒我10分钟后喝水 —— 一次性提醒',
  '· 每天9:00提醒我吃早餐 —— 每天提醒',
  '· 每2小时提醒我站起来活动 —— 循环提醒',
  '· 剪贴板总结 / 剪贴板翻译 / 剪贴板改写',
  '· 现在几点 / 今天几号',
  '· 我的提醒 —— 查看和取消提醒',
  '· 记住我喜欢喝美式 —— 手动存进记忆本',
  '· 你记得什么 / 忘掉美式 —— 查看/删除记忆',
  '· 反馈走路太快了 —— 把意见发给开发者（GitHub）',
  '· 开始上班 / 下班啦 —— 赚钱计数（需先在设置里开启并填月薪）',
  '小彩蛋：连点我 5 下试试 🔨✨',
  '其他想聊的直接说，我用我的小脑瓜陪你聊 🐾'
].join('\n');

/* ---- 本地指令解析：命中返回 true ---- */
function handleLocalCommand(raw) {
  const text = raw.trim();
  let m;

  // 长期记忆：记住… / 你记得什么 / 忘掉关键词
  m = text.match(/^记住[：:]?\s*(.+)$/);
  if (m) {
    const fact = m[1].trim();
    if (bridge.memoryAdd) {
      bridge.memoryAdd([fact], 'manual').then((res) => {
        if (res && res.list) { memoryCache = res.list; renderMemories(); }
        if (res && res.ok === false) addMsg('sys', '呜，没记牢：' + res.error);
        else if (res && res.added) { addMsg('toto', '汪，记住啦 📖「' + fact + '」，写进我的小本本了'); say('记住了！'); }
        else if (res && res.blocked) addMsg('toto', '这条闻着像密钥，我不敢记，怕给你惹麻烦 🔒');
        else addMsg('toto', '这个我早就记住啦，放心 📖');
      });
    }
    return true;
  }
  if (/^(你记得什么|记忆本|你的记忆|查看记忆)[？?。!！]*$/.test(text)) {
    refreshMemories().then(() => {
      addMsg('toto', memoryCache.length
        ? '汪，我记得 ' + memoryCache.length + ' 件事呢，都在下面「toto的记忆本」里，不想让我记的可以删掉 📖'
        : '我的小本本还是空的。多跟我聊聊，或者直接说「记住…」，我就乖乖记下来 📖');
    });
    return true;
  }
  m = text.match(/^忘掉[：:]?\s*(.+)$/);
  if (m) {
    const kw = m[1].trim();
    if (bridge.memoryForget) {
      bridge.memoryForget(kw).then((res) => {
        if (res && res.list) { memoryCache = res.list; renderMemories(); }
        if (res && res.ok === false) addMsg('sys', '呜，没忘掉：' + res.error);
        else addMsg('toto', res && res.removed ? '好啦，忘掉 ' + res.removed + ' 条关于「' + kw + '」的，就当没听过 🐾' : '我翻了翻小本本，没有关于「' + kw + '」的记录哦');
      });
    }
    return true;
  }

  // 反馈给开发者：反馈<内容>
  m = text.match(/^反馈[：:]?\s*(.+)$/);
  if (m) { sendFeedback(m[1]); return true; }
  if (/^反馈[。!！]*$/.test(text)) { sendFeedback(''); return true; }

  // 时间日期
  if (/^(现在几点|几点|现在时间|报时)[？?。!！]*$/.test(text)) {
    const d = new Date();
    addMsg('toto', '汪，现在是 ' + d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) + ' 🕐');
    return true;
  }
  if (/^(今天几号|今天星期几|今天日期|几号了)[？?。!！]*$/.test(text)) {
    const d = new Date();
    addMsg('toto', '汪，今天是 ' + d.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }) + ' 📅');
    return true;
  }
  // 帮助
  if (/^(帮助|你能干啥|你能做什么|功能|help)[？?。!！]*$/i.test(text)) {
    addMsg('toto', HELP_TEXT);
    return true;
  }
  if (/^(工作模式|开始工作|陪我工作)[。!！]*$/.test(text)) { if (!manualWork) toggleWorkMode(); return true; }
  if (/^(退出工作模式|休息啦|不工作了)[。!！]*$/.test(text)) { if (manualWork) toggleWorkMode(); else exitWorkScene(false); return true; }
  if (/^(开始上班|上班啦|开始赚钱)[。!！]*$/.test(text)) { startEarning(); return true; }
  if (/^(下班啦|下班了|结束上班)[。!！]*$/.test(text)) { endEarning(); return true; }
  // 我的提醒
  if (/^(我的提醒|提醒列表|查看提醒)[。!！]*$/.test(text)) {
    renderReminders();
    const list = loadReminders();
    addMsg('toto', list.length
      ? '汪，你交代了我 ' + list.length + ' 个提醒，都在下面「我的提醒」里，不想要的可以取消 ⏰'
      : '还没有提醒呢。要不要试试跟我说：每天9:00提醒我吃早餐，我准时汪你 🐾');
    return true;
  }
  // 每天 HH:MM 提醒我…
  m = text.match(/^每天\s*(\d{1,2})[:：](\d{2})\s*提醒我(.+)$/);
  if (m) {
    if (+m[1] > 23 || +m[2] > 59) { addMsg('toto', '汪，这个时间我看不懂…小时要 0–23、分钟要 0–59，比如「每天9:00提醒我吃早餐」⏰'); return true; }
    const time = String(+m[1]).padStart(2, '0') + ':' + String(+m[2]).padStart(2, '0');
    addReminder({ kind: 'daily', time, text: m[3].trim() });
    addMsg('toto', '汪，好！每天 ' + time + ' 我就汪汪叫你' + m[3].trim() + ' ⏰');
    say('记下了！');
    return true;
  }
  // 每 X 小时/分钟提醒我…
  m = text.match(/^每\s*(\d+(?:\.\d+)?)\s*(小时|分钟)\s*提醒我(.+)$/);
  if (m) {
    const minutes = m[2] === '分钟' ? +m[1] : +m[1] * 60;
    if (!(minutes >= 1)) { addMsg('toto', '最少隔 1 分钟哦，不然我会汪个不停，嗓子要哑啦 ⏰'); return true; }
    const hours = minutes / 60;
    addReminder({ kind: 'every', hours, text: m[3].trim() });
    addMsg('toto', '汪，好！每 ' + m[1] + m[2] + ' 我就提醒你' + m[3].trim() + ' ⏰');
    say('记下了！');
    return true;
  }
  // 提醒我 X 分钟/小时后…
  m = text.match(/^提醒我\s*(\d+(?:\.\d+)?)\s*(分钟|小时)后(.+)$/);
  if (m) {
    const minutes = m[2] === '小时' ? +m[1] * 60 : +m[1];
    if (!(minutes >= 1)) { addMsg('toto', '最少 1 分钟后哦，不然我现在就要汪啦 ⏰'); return true; }
    const ms = minutes * 60000;
    addReminder({ kind: 'once', at: Date.now() + ms, text: m[3].trim() });
    addMsg('toto', '汪，好！' + m[1] + m[2] + '后我准时叫你' + m[3].trim() + ' ⏰');
    say('记下了！');
    return true;
  }
  // 剪贴板总结/翻译/改写
  m = text.match(/^剪贴板(总结|翻译|改写)[。!！]*$/);
  if (m) { clipboardToAI(m[1]); return true; }
  // 搜索 xxx
  m = text.match(/^搜索\s*(.+)$/);
  if (m) {
    const q = m[1].trim();
    if (bridge.openExternal) {
      bridge.openExternal('https://www.bing.com/search?q=' + encodeURIComponent(q));
      addMsg('toto', '汪，我去帮你闻闻「' + q + '」🔍');
      if (typeof setWorkStatus === 'function') setWorkStatus('searching'); else setPose('sniff');
    }
    return true;
  }
  // 打开 xxx（网址或应用）
  m = text.match(/^打开\s*(.+)$/);
  if (m) {
    const target = m[1].trim().replace(/[。！!？?，,；;]+$/, '');
    if (target === '设置' || target === 'toto设置') {
      $('settings').hidden = false; fillSettingsForm();
      addMsg('toto', '汪，设置打开啦 ⚙️'); return true;
    }
    if (target === '文件' || target === '文件夹') {
      addMsg('toto', '想打开哪个呀？文件可以直接拖给我，或者说应用名比如「打开微信」，我去叼 📂'); return true;
    }
    const domainLike = /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}(\/\S*)?$/.test(target);
    if (/^https?:\/\//i.test(target) || domainLike) {
      const url = /^https?:\/\//i.test(target) ? target : 'https://' + target;
      if (bridge.openExternal) bridge.openExternal(url);
      addMsg('toto', '汪，带你去 ' + url + ' 🌐');
    } else if (bridge.openApp) {
      bridge.openApp(target).then((res) => {
        if (res && res.ok) { addMsg('toto', '汪，「' + target + '」打开啦 🚀'); setPose('happy'); }
        else addMsg('toto', '呜，我到处闻了，没找到「' + target + '」…名字要和「应用程序」里写的一样哦');
      });
    }
    return true;
  }
  // 狗爪便签：便签 明天18:00 交报告 / 便签 12月25日 交报告 / 我的便签
  m = text.match(/^(?:狗爪便签|便签|DDL|ddl)[：:]?\s*(.+)$/);
  if (m && typeof addStickyFromText === 'function') { addStickyFromText(m[1].trim()); return true; }
  if (/^(我的便签|便签列表|查看便签)[？?。!！]*$/.test(text)) { if (typeof showSticky === 'function') showSticky(); return true; }
  if (/^(遛狗模式|控制模式|WASD|wasd)[。!！]*$/.test(text)) { if (typeof toggleWasd === 'function') toggleWasd(); return true; }
  if (/^(抛接零食|扔零食|丢零食)[。!！]*$/.test(text)) { if (typeof throwFood === 'function') throwFood(); return true; }
  return false;
}

/* ---- 快捷按钮 ---- */
document.querySelectorAll('#quick button').forEach((btn) => {
  btn.addEventListener('click', () => {
    const kind = btn.dataset.quick;
    const input = $('chat-input');
    if (kind === 'work') toggleWorkMode();
    else if (kind === 'feed') feedToto();
    else if (kind === 'throw-food') throwFood();
    else if (kind === 'actions') { if (typeof showActionMenu === 'function') showActionMenu(); }
    else if (kind === 'sticky') { input.value = '便签 明天18:00 '; openStickyDrawer(); showSticky(); }
    else if (kind === 'wasd') toggleWasd();
    else if (kind === 'search') { input.value = '搜索 '; input.focus(); }
    else if (kind === 'clip-summary') clipboardToAI('总结');
    else if (kind === 'clip-translate') clipboardToAI('翻译');
    else if (kind === 'remind') { input.value = '提醒我30分钟后'; input.focus(); }
    else if (kind === 'memory') handleLocalCommand('你记得什么');
    else if (kind === 'help') addMsg('toto', HELP_TEXT);
    else if (kind === 'feedback') { input.value = '反馈 '; input.focus(); addMsg('sys', '在输入框写下你的意见，发给我，我叼去给开发者 💬'); }
    else if (kind === 'quiet') toggleQuietWatch();
    else if (kind === 'password') { closeDrawer(); togglePasswordCover(); }
    else if (kind === 'hide') { closeDrawer(); hidePetNow(); }
    updateSendState();
  });
});
$('btn-more-tools').addEventListener('click', () => openDrawer('tools', 'more-tools', '🛠️ 更多工具'));

/* ---- 检查更新 ---- */
if (bridge.appVersion) {
  bridge.appVersion().then((v) => { $('app-version').textContent = '当前版本 v' + v; }).catch(() => {});
}
$('btn-check-update').addEventListener('click', async () => {
  addMsg('sys', '我去闻闻有没有新本领…🐾');
  if (typeof checkRemoteUpdateConfig === 'function') {
    const r = await checkRemoteUpdateConfig(true);
    if (r && r.update) return;
  }
  if (bridge.checkUpdate) await bridge.checkUpdate();
});
if (bridge.onUpdateStatus) {
  bridge.onUpdateStatus((text) => {
    // 下载进度只冒气泡，不刷屏面板消息
    if (!text.startsWith('我在努力长大')) addMsg('sys', text);
    say(text, 3200, true);
  });
}

/* ============ 赚钱计数（v1.8.0） ============
   规划：月薪 ÷ 每月工作天数 ÷ 每天小时 = 时薪，再拆到每秒。
   只在手动点「开始上班」后计数（不自动猜你在上班）；
   暂停/下班即停。金额按每秒增量累加，改月薪不追溯重算已赚的。
   今日与近 7 天存 localStorage；月薪只存本机，永不发给 AI/GitHub。 */
const EARN_KEY = 'toto-earnings';
const EARN_MILESTONES = [
  [15, '赚到一杯奶茶啦 🧋'], [30, '午饭钱到手啦 🍱'], [50, '50 块啦，继续加油 💪'],
  [100, '破百啦 🎉'], [200, '200 块，今天很值 ✨'], [300, '300 块啦 🪙'],
  [500, '500 块！大丰收 🎊'], [1000, '1000 块！！太强啦 🏆']
];
function earnTodayKey(d = new Date()) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function loadEarningsConfig() {
  const e = (loadSettings().earnings) || {};
  return {
    salary: Math.max(0, Number(e.salary) || 0),
    days: Math.min(31, Math.max(1, Number(e.days) || 22)),
    hours: Math.min(24, Math.max(0.5, Number(e.hours) || 8))
  };
}
function earnRatePerSecond(cfg = loadEarningsConfig()) {
  if (!cfg.salary) return 0;
  return cfg.salary / cfg.days / cfg.hours / 3600;
}
function loadEarnings() {
  let d = {};
  try { d = JSON.parse(localStorage.getItem(EARN_KEY)) || {}; } catch {}
  if (!d.days || typeof d.days !== 'object') d.days = {};
  if (!d.session || typeof d.session !== 'object') d.session = null;
  return d;
}
function saveEarnings(d) { try { localStorage.setItem(EARN_KEY, JSON.stringify(d)); } catch {} }
let earnData = loadEarnings();
// 重启后恢复：上次没点下班的会话转为暂停，不补算关机/关闭期间的钱
if (earnData.session && earnData.session.running) {
  earnData.session.running = false;
  saveEarnings(earnData);
}
function earnDay(d, key = earnTodayKey()) {
  if (!d.days[key]) d.days[key] = { seconds: 0, amount: 0, milestones: [] };
  if (!Array.isArray(d.days[key].milestones)) d.days[key].milestones = [];
  return d.days[key];
}
function fmtMoney(n) { return '¥' + (Math.round(n * 100) / 100).toFixed(2); }
function fmtDuration(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  return [h, m, s].map((x) => String(x).padStart(2, '0')).join(':');
}
function fillEarningsForm() {
  const cfg = loadEarningsConfig();
  if ($('earn-salary')) $('earn-salary').value = cfg.salary || '';
  if ($('earn-days')) $('earn-days').value = cfg.days;
  if ($('earn-hours')) $('earn-hours').value = cfg.hours;
  renderEarnRate();
}
function renderEarnRate() {
  const el = $('earn-rate'); if (!el) return;
  const cfg = loadEarningsConfig(); const perSec = earnRatePerSecond(cfg);
  el.textContent = perSec
    ? '时薪约 ' + fmtMoney(perSec * 3600) + '，每秒 +' + fmtMoney(perSec) + '，上班后小木牌会一分一分往上跳 🪙'
    : '填好月薪，我就帮你算每秒赚多少钱钱 🪙';
}
function saveEarningsConfigFromForm() {
  const cfg = {
    salary: Math.max(0, Number($('earn-salary').value) || 0),
    days: Math.min(31, Math.max(1, Number($('earn-days').value) || 22)),
    hours: Math.min(24, Math.max(0.5, Number($('earn-hours').value) || 8))
  };
  const s = loadSettings(); s.earnings = cfg;
  localStorage.setItem('toto-pet-settings', JSON.stringify(s));
  renderEarnRate(); renderEarnings();
}
['earn-salary', 'earn-days', 'earn-hours'].forEach((id) => {
  const el = $(id); if (el) el.addEventListener('input', saveEarningsConfigFromForm);
});
function popCoin() {
  const box = $('earn-coins'); if (!box) return;
  const c = document.createElement('span');
  c.className = 'earn-coin'; c.textContent = '🪙 +1';
  c.style.left = (18 + Math.random() * 30) + 'px';
  box.appendChild(c);
  setTimeout(() => c.remove(), 1500);
}

/* 老虎机滚轮数字：每位一条 0-9 滚轮，金额变化时滚到对应数字。
   正式节奏一秒一分（金额按真实时薪每秒累加），不加速造假。 */
let slotBuiltFor = '';
function renderSlotAmount(amount) {
  const box = $('earn-sign-amount'); if (!box) return;
  const text = fmtMoney(amount);
  box.setAttribute('aria-label', text);
  if (slotBuiltFor !== text.replace(/[0-9]/g, '#')) {
    slotBuiltFor = text.replace(/[0-9]/g, '#');
    box.innerHTML = '';
    [...text].forEach((ch) => {
      if (/[0-9]/.test(ch)) {
        const d = document.createElement('span'); d.className = 'slot-digit';
        const strip = document.createElement('span'); strip.className = 'slot-strip';
        for (let i = 0; i <= 9; i++) { const n = document.createElement('span'); n.textContent = String(i); strip.appendChild(n); }
        d.appendChild(strip); box.appendChild(d);
      } else {
        const f = document.createElement('span'); f.className = 'slot-fixed'; f.textContent = ch; box.appendChild(f);
      }
    });
  }
  const digits = text.replace(/[^0-9]/g, '');
  box.querySelectorAll('.slot-strip').forEach((strip, i) => {
    strip.style.transform = 'translateY(-' + (Number(digits[i] || 0) * 1.2) + 'em)';
  });
}
function earnRain(count, glyphs) {
  if (!featureOn('earnFx') || reducedMotion()) return;
  const box = $('earn-coins'); if (!box) return;
  for (let i = 0; i < count; i++) {
    const c = document.createElement('span');
    c.className = 'earn-rain';
    c.textContent = glyphs[i % glyphs.length];
    c.style.left = Math.round(Math.random() * 200) + 'px';
    c.style.animationDelay = Math.round(Math.random() * 450) + 'ms';
    box.appendChild(c);
    setTimeout(() => c.remove(), 2300);
  }
}
function earnCelebration(before, after) {
  if (!featureOn('earnFx')) return;
  const crossed = (step) => Math.floor(after / step) > Math.floor(before / step);
  if (crossed(100)) {
    earnRain(34, ['🪙', '🦴', '🎉', '🪙']);
    const sign = $('earn-sign');
    if (sign) { sign.classList.remove('jackpot'); void sign.offsetWidth; sign.classList.add('jackpot'); setTimeout(() => sign.classList.remove('jackpot'), 2000); }
    say('大奖！又满一百啦 🎉🦴', 4200, true);
  } else if (crossed(10)) {
    earnRain(16, ['🪙', '✨', '🪙']);
  }
}

function renderEarnings() {
  const box = $('earnings-box'); if (!box) return;
  box.hidden = !featureOn('earnings');
  const today = earnDay(earnData);
  const sess = earnData.session;
  const running = !!(sess && sess.running);
  const paused = !!(sess && !sess.running);
  if ($('earn-today-amount')) $('earn-today-amount').textContent = fmtMoney(today.amount);
  if ($('earn-today-time')) $('earn-today-time').textContent = today.seconds ? ' · 已工作 ' + fmtDuration(today.seconds) : '';
  if ($('earn-state')) $('earn-state').textContent = running ? '· 上班中 🟢' : (paused ? '· 已暂停 ⏸' : '');
  const tog = $('btn-earn-toggle'), pau = $('btn-earn-pause');
  if (tog) tog.textContent = sess ? '🏁 下班啦' : '▶ 开始上班';
  if (pau) { pau.hidden = !sess; pau.textContent = running ? '⏸ 暂停' : '▶ 继续'; }
  const sign = $('earn-sign');
  if (sign) {
    // 赚钱牌常驻脚边：赚钱计数开着就立着，点牌子开始/暂停/继续
    sign.hidden = !featureOn('earnings');
    sign.classList.toggle('paused', paused || !sess);
    renderSlotAmount(today.amount);
    if ($('earn-sign-time')) $('earn-sign-time').textContent = sess ? ((paused ? '⏸ ' : '') + fmtDuration(today.seconds)) : '未开工 · 点我开始';
    const stamps = $('earn-sign-stamps');
    if (stamps) {
      const hours = Math.floor(today.seconds / 3600);
      stamps.textContent = featureOn('earnFx') && hours > 0 ? '🐾'.repeat(Math.min(hours, 8)) + (hours > 8 ? ' ×' + hours : '') : '';
      stamps.title = hours > 0 ? '已工作满 ' + hours + ' 小时' : '';
    }
  }
  const ul = $('earn-history');
  if (ul) {
    ul.innerHTML = '';
    for (let i = 6; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const key = earnTodayKey(d); const rec = earnData.days[key];
      const li = document.createElement('li');
      const a = document.createElement('span');
      a.textContent = (i === 0 ? '今天' : key.slice(5)) + (rec && rec.seconds ? ' · ' + fmtDuration(rec.seconds) : '');
      const b = document.createElement('strong');
      b.textContent = rec ? fmtMoney(rec.amount) : '¥0.00';
      li.appendChild(a); li.appendChild(b); ul.appendChild(li);
    }
  }
}
function startEarning() {
  if (!featureOn('earnings')) {
    setFeature('earnings', true);
    document.querySelectorAll('[data-feature="earnings"]').forEach((el) => { el.checked = true; });
  }
  if (!earnRatePerSecond()) {
    openSettingsDrawer();
    addMsg('toto', '先在设置里告诉我月薪，我才能帮你数钱钱哦 💰');
    say('先填月薪哦');
    const inp = $('earn-salary'); if (inp) inp.focus();
    return;
  }
  if (earnData.session && earnData.session.running) { say('已经在上班啦 💰'); return; }
  if (!earnData.session) earnData.session = { date: earnTodayKey(), running: true, startedAt: Date.now() };
  else earnData.session.running = true;
  saveEarnings(earnData); renderEarnings();
  say('开工！钱钱开始跳啦 🪙'); nextPoseAt = 0; enterWorkScene();
  addMsg('sys', '汪，开工啦！钱钱开始一分一分跳，时薪约 ' + fmtMoney(earnRatePerSecond() * 3600) + ' 💰');
}
function pauseEarning(silent) {
  if (!earnData.session || !earnData.session.running) { renderEarnings(); return; }
  earnData.session.running = false;
  saveEarnings(earnData); renderEarnings();
  nextPoseAt = 0; if (!manualWork) exitWorkScene(true); if (!panelOpen) setPose('sploot');
  if (!silent) { say('暂停一下，喝口水 🥤'); addMsg('sys', '好，先歇会儿，钱钱暂停跳啦 ⏸'); }
}
function resumeEarning() {
  if (!earnData.session) { startEarning(); return; }
  earnData.session.running = true;
  saveEarnings(earnData); renderEarnings();
  nextPoseAt = 0; enterWorkScene();
  say('继续赚钱 🪙');
}
function endEarning() {
  if (!earnData.session) { addMsg('toto', '还没开工呢，点「开始上班」我再帮你数钱钱 💰'); return; }
  const today = earnDay(earnData);
  earnData.session = null;
  saveEarnings(earnData); renderEarnings();
  say('下班啦！今天赚了 ' + fmtMoney(today.amount) + ' 🎉', 4200);
  typingWorkUntil = 0; nextPoseAt = 0; manualWork = false; exitWorkScene(false); setTimeout(() => setPose('heart'), 900);
  addMsg('toto', '汪，下班啦 🎉 今天你工作了 ' + fmtDuration(today.seconds) + '，赚了 ' + fmtMoney(today.amount) + '，辛苦啦，摸摸头！');
}
if ($('btn-earn-toggle')) $('btn-earn-toggle').addEventListener('click', () => {
  if (earnData.session) endEarning(); else startEarning();
});
if ($('btn-earn-pause')) $('btn-earn-pause').addEventListener('click', () => {
  if (earnData.session && earnData.session.running) pauseEarning(false); else resumeEarning();
});
(function bindEarnSign() {
  const sign = $('earn-sign'); if (!sign) return;
  const toggle = () => {
    if (!earnData.session) startEarning();
    else if (earnData.session.running) pauseEarning(false);
    else resumeEarning();
  };
  sign.addEventListener('click', toggle);
  sign.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
})();
setInterval(() => {
  const sess = earnData.session;
  if (!sess || !sess.running || !featureOn('earnings')) return;
  const key = earnTodayKey();
  if (sess.date !== key) { sess.date = key; } // 跨午夜：新一天继续计，里程碑重新算
  const today = earnDay(earnData, key);
  const before = today.amount;
  today.seconds += 1;
  today.amount += earnRatePerSecond();
  if (Math.floor(today.amount) > Math.floor(before)) popCoin(); // 每满 1 元蹦金币
  earnCelebration(before, today.amount); // 整10金币雨 / 整100大奖骨头雨
  EARN_MILESTONES.forEach(([amt, line]) => {
    if (before < amt && today.amount >= amt && !today.milestones.includes(amt)) {
      today.milestones.push(amt);
      say(line, 3800); setPose('heart');
      addMsg('sys', '💰 ' + line + '（今日 ' + fmtMoney(today.amount) + '）');
    }
  });
  saveEarnings(earnData);
  renderEarnings();
}, 1000);
renderEarnings();

applyFeatureVisibility(); // 按开关隐藏文件工具区/快捷按钮

/* ============ 语音对话（v1.10.0） ============
   按住 🎤 说话、松开发送，不用打字。
   识别顺序：① Web Speech API（系统/浏览器自带，Electron 里常常没有或
   被服务拒绝）② 录音 + Whisper 兼容接口（设置里填，DeepSeek 没有语音接口）
   ③ 都没有就用狗狗话说清楚，不装懂。
   朗读回复：speechSynthesis 中文嗓子，只念语音提问的回复（开关可关）。
   隐私：只在按住时录音，松开即停；录音不落盘。 */
function sttConfig() {
  const s = currentSettings();
  let url = (s.sttUrl || '').trim();
  if (!url && s.provider === 'custom' && s.baseUrl) {
    // 自定义服务商没填语音地址：按 OpenAI 兼容惯例推断
    url = s.baseUrl.replace(/\/+$/, '').replace(/\/chat\/completions$/, '') + '/audio/transcriptions';
  }
  if (url && !/\/audio\/transcriptions$/.test(url)) {
    url = url.replace(/\/+$/, '') + (url.endsWith('/v1') ? '/audio/transcriptions' : '');
  }
  return { url, model: (s.sttModel || '').trim() || 'whisper-1' };
}
function voiceStatus(text) {
  const el = $('voice-status');
  if (!el) return;
  el.textContent = text || '';
  el.hidden = !text;
}
let voiceSession = null; // {mode:'speech'|'record', rec, stream, chunks, finalText, holding, fallbackTried}
function micPermissionHint() {
  const plat = window.petBridge && window.petBridge.platform;
  if (plat === 'darwin') return '呜，我听不见你…去「系统设置 → 隐私与安全性 → 麦克风」里把 toto 打开，再按住 🎤 说话好吗？🐾';
  if (plat === 'win32') return '呜，我听不见你…去「设置 → 隐私和安全性 → 麦克风」里允许桌面应用使用麦克风，再按住 🎤 说话好吗？🐾';
  return '呜，我听不见你…检查一下系统麦克风权限，再按住 🎤 说话好吗？🐾';
}
async function startVoiceInput() {
  if (voiceSession || !featureOn('voice')) return;
  stopSpeaking();
  const btn = $('btn-mic');
  // 先向主进程要麦克风权限（macOS 弹系统框；Windows 直接放行由系统控制）
  if (window.petBridge && window.petBridge.requestMic) {
    try {
      const r = await window.petBridge.requestMic();
      if (r && !r.ok) { addMsg('toto', micPermissionHint()); say('听不见…🎤'); return; }
    } catch { /* 拿不到状态就继续试，getUserMedia 会再报 */ }
  }
  voiceSession = { mode: null, rec: null, stream: null, chunks: [], finalText: '', holding: true, fallbackTried: false, startedAt: Date.now() };
  if (btn) btn.classList.add('recording');
  setPose('surprised');
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SR) {
    try { startSpeechRecognition(SR); return; } catch { /* 落到录音 */ }
  }
  startRecording();
}
function startSpeechRecognition(SR) {
  const session = voiceSession;
  const rec = new SR();
  session.mode = 'speech'; session.rec = rec;
  rec.lang = 'zh-CN';
  rec.interimResults = true;
  rec.continuous = true;
  voiceStatus('🎤 我在听…说完松开手就行');
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) session.finalText += r[0].transcript;
      else interim += r[0].transcript;
    }
    const input = $('chat-input');
    if (input) displayVoiceText((session.finalText + interim).trim());
  };
  rec.onerror = (e) => {
    if (voiceSession !== session) return;
    const err = e && e.error;
    if (err === 'not-allowed' || err === 'service-not-allowed' || err === 'network' || err === 'audio-capture') {
      // Electron 里 Web Speech 常因无 Google 服务被拒：还在按住就立刻切录音兜底
      if (session.holding && !session.fallbackTried && sttConfig().url) {
        session.fallbackTried = true;
        try { rec.abort(); } catch {}
        startRecording();
        return;
      }
      finishVoiceSession(null, err === 'not-allowed' || err === 'audio-capture' ? micPermissionHint() : null);
    }
    // no-speech/aborted 等交给 onend 收尾
  };
  rec.onend = () => {
    if (voiceSession !== session || session.mode !== 'speech') return;
    if (session.holding && !session.finalText) {
      // 还按着却被系统停了：有 Whisper 就切录音，没有就提示松手重试
      if (!session.fallbackTried && sttConfig().url) { session.fallbackTried = true; startRecording(); return; }
    }
    finishVoiceSession(session.finalText.trim(), null);
  };
  rec.start();
}
async function startRecording() {
  const session = voiceSession;
  if (!session) return;
  const cfg = sttConfig();
  if (!cfg.url) {
    finishVoiceSession(null, '呜，我的耳朵还没装好 🐾 这台电脑没有自带语音识别，DeepSeek 也没有语音接口。去 ⚙️ 设置里填一个 Whisper 兼容的语音接口（比如 OpenAI），我就能听你说话啦；现在先打字陪我好吗？');
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
    finishVoiceSession(null, '呜，这台电脑不让我录音…先打字陪我好吗？🐾');
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    finishVoiceSession(null, micPermissionHint());
    return;
  }
  if (voiceSession !== session) { stream.getTracks().forEach((tr) => tr.stop()); return; }
  session.mode = 'record'; session.stream = stream; session.chunks = [];
  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
    .find((m) => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } }) || '';
  const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
  session.rec = rec;
  rec.ondataavailable = (e) => { if (e.data && e.data.size) session.chunks.push(e.data); };
  rec.onstop = () => transcribeRecording(session, rec.mimeType || mime || 'audio/webm');
  voiceStatus('🎤 我在听…说完松开手就行');
  rec.start();
  if (!session.holding) stopVoiceInput(false); // 权限弹窗期间已松手：立刻停并转写
}
async function transcribeRecording(session, mime) {
  const blob = new Blob(session.chunks, { type: mime });
  if (blob.size < 800) { finishVoiceSession(null, '汪，我什么都没听见…按住 🎤 多说一会儿好吗？'); return; }
  voiceStatus('👂 我竖起耳朵听…');
  try {
    const buf = await blob.arrayBuffer();
    let bin = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    const cfg = sttConfig();
    const r = await window.petBridge.sttTranscribe({ sttUrl: cfg.url, sttModel: cfg.model, audioBase64: btoa(bin), mime });
    if (!r || !r.ok) { finishVoiceSession(null, '呜，没听清：' + ((r && r.error) || '语音接口没回话') + ' 🐾'); return; }
    finishVoiceSession(String(r.text || '').trim(), null);
  } catch (err) {
    finishVoiceSession(null, '呜，没听清：' + err.message + ' 🐾');
  }
}
function finishVoiceSession(text, errorMsg) {
  const session = voiceSession;
  voiceSession = null;
  const btn = $('btn-mic');
  if (btn) btn.classList.remove('recording');
  voiceStatus('');
  if (session && session.stream) session.stream.getTracks().forEach((tr) => tr.stop());
  const input = $('chat-input');
  if (errorMsg) { addMsg('toto', errorMsg); setPose('sleep'); return; }
  const clean = String(text || '').trim();
  if (!clean) {
    if (input) input.value = '';
    addMsg('toto', '汪，我什么都没听见…按住 🎤 说话，说完再松开好吗？');
    return;
  }
  setPose('working');
  typeVoiceThenSubmit(clean);
}
function stopVoiceInput(cancel) {
  const session = voiceSession;
  if (!session) return;
  session.holding = false;
  if (cancel) {
    voiceSession = null;
    const btn = $('btn-mic'); if (btn) btn.classList.remove('recording');
    voiceStatus('');
    try { if (session.rec && session.rec.abort) session.rec.abort(); } catch {}
    try { if (session.rec && session.rec.state === 'recording') session.rec.stop(); } catch {}
    if (session.stream) session.stream.getTracks().forEach((tr) => tr.stop());
    return;
  }
  if (session.mode === 'speech' && session.rec) {
    try { session.rec.stop(); } catch { finishVoiceSession(session.finalText.trim(), null); }
    // onend 负责收尾；兜底防 onend 不来
    setTimeout(() => { if (voiceSession === session) finishVoiceSession(session.finalText.trim(), null); }, 1500);
  } else if (session.mode === 'record' && session.rec && session.rec.state === 'recording') {
    try { session.rec.stop(); } catch { finishVoiceSession(null, null); } // onstop 转写
  }
  // mode 为 null（还在要权限/开录音）：startRecording 末尾会自己停
}
(function bindMicButton() {
  const btn = $('btn-mic');
  if (!btn) return;
  btn.addEventListener('pointerdown', (e) => { e.preventDefault(); try { btn.setPointerCapture(e.pointerId); } catch {} startVoiceInput(); });
  btn.addEventListener('pointerup', (e) => { e.preventDefault(); stopVoiceInput(false); });
  btn.addEventListener('pointercancel', () => stopVoiceInput(true));
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  btn.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); startVoiceInput(); } });
  btn.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); stopVoiceInput(false); } });
})();

/* 朗读回复（TTS）：中文嗓子，念之前去掉表情/符号 */
let zhVoice = null;
function pickZhVoice() {
  try {
    const voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
    zhVoice = voices.find((v) => /^zh[-_]CN/i.test(v.lang)) || voices.find((v) => /^zh/i.test(v.lang)) || null;
  } catch { zhVoice = null; }
}
if (window.speechSynthesis) { pickZhVoice(); speechSynthesis.onvoiceschanged = pickZhVoice; }
function stopSpeaking() {
  try { if (window.speechSynthesis) speechSynthesis.cancel(); } catch {}
}
function speakReply(text) {
  if (!featureOn('voice') || !featureOn('voiceReply') || !window.speechSynthesis) return;
  const clean = String(text || '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/[*_`#>]/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, 600);
  if (!clean) return;
  stopSpeaking();
  const u = new SpeechSynthesisUtterance(clean);
  u.lang = 'zh-CN';
  if (zhVoice) u.voice = zhVoice;
  u.rate = 1.05;
  u.pitch = 1.15;
  speechSynthesis.speak(u);
}


/* ============ 亲密互动 v1.11.0 ============
   摸头：鼠标在 toto 头顶来回抚摸 -> 开心->比心；
   提起：拖动时悬空倾斜（见 pointermove），放下回弹、靠边吸附坐好；
   视线：光标方向驱动轻微探头倾斜（主进程 pet:cursor，不记轨迹）；
   投喂：🍖 按钮 -> 闻闻 -> 吧唧吧唧吃 -> 比心，饱腹计数存本机。
   全部受「亲密互动」开关门控；原有柯基动作（嗅闻/挠耳/伸懒腰/板鸭趴/打滚/哈欠）不变。 */
let patStroke = 0, patLastX = null, patLastDir = 0, patUntil = 0, lastPatAt = 0;
petEl.addEventListener('pointermove', (e) => {
  if (drag || e.buttons !== 0 || panelOpen || !featureOn('interact')) return;
  const r = petEl.getBoundingClientRect();
  const relY = (e.clientY - r.top) / r.height;
  if (relY > 0.48) { patLastX = null; return; } // 只认头顶区域
  if (patLastX !== null) {
    const dx = e.clientX - patLastX;
    const dir = Math.sign(dx);
    if (Math.abs(dx) > 2 && dir !== 0) {
      patStroke += Math.abs(dx);
      if (patLastDir !== 0 && dir !== patLastDir) patStroke += 14; // 来回抚摸加分
      patLastDir = dir;
    }
  }
  patLastX = e.clientX;
  const now = Date.now();
  if (patStroke > 90 && now - lastPatAt > 5000 && now >= patUntil) {
    patStroke = 0; lastPatAt = now; patUntil = now + 4200;
    reactionUntil = Math.max(reactionUntil, patUntil);
    sleeping = false;
    setPose('happy');
    say(['嘤嘤…摸头好舒服 🥺', '嘿嘿，再摸摸～', '耳朵都要化啦 ✨'][Math.floor(Math.random() * 3)], 3000);
    setTimeout(() => { if (!panelOpen && !drag) setPose('heart'); }, 1500);
  }
});
petEl.addEventListener('pointerleave', () => { patLastX = null; patStroke = Math.max(0, patStroke - 40); });

if (window.petBridge && window.petBridge.onCursor) {
  window.petBridge.onCursor(({ dx, dy }) => {
    if (!featureOn('interact') || drag || panelOpen || sleeping) {
      petEl.style.setProperty('--gaze-x', '0px'); petEl.style.setProperty('--gaze-y', '0px'); petEl.style.setProperty('--gaze-r', '0deg');
      return;
    }
    petEl.style.setProperty('--gaze-x', (dx * 7).toFixed(1) + 'px');
    petEl.style.setProperty('--gaze-y', (dy * 4).toFixed(1) + 'px');
    petEl.style.setProperty('--gaze-r', (dx * 3.2).toFixed(2) + 'deg');
  });
}

let feedingUntil = 0;
function feedToto() {
  if (!featureOn('interact')) { addMsg('sys', '「亲密互动」关着呢，设置里打开我就能吃零食啦 🍖'); return; }
  const feedBtn = document.querySelector('[data-quick="feed"]');
  if (feedBtn && !feedBtn.classList.contains('feed-done')) {
    const label = [...feedBtn.childNodes].find((n) => n.nodeType === 3);
    const old = label ? label.textContent : '';
    feedBtn.classList.add('feed-done');
    if (label) label.textContent = '吃饱啦 ✓';
    setTimeout(() => { feedBtn.classList.remove('feed-done'); if (label) label.textContent = old; }, 1500);
  }
  const now = Date.now();
  if (now < feedingUntil) { say('嘴里还有呢，嚼嚼嚼…', 2000); return; }
  feedingUntil = now + 5200;
  reactionUntil = Math.max(reactionUntil, feedingUntil);
  sleeping = false;
  let fed = 0;
  try { fed = Number(localStorage.getItem('toto-fed-count')) || 0; } catch {}
  fed += 1;
  try { localStorage.setItem('toto-fed-count', String(fed)); } catch {}
  const food = document.getElementById('pet-food');
  setPose('sniff'); say('嗯？什么好吃的…闻闻 👀', 2200);
  setTimeout(() => {
    setPose('happy'); say('吧唧吧唧…好吃！🍖', 2600);
    if (food) { food.hidden = false; food.classList.remove('eating'); void food.offsetWidth; food.classList.add('eating'); }
  }, 1400);
  setTimeout(() => {
    if (food) { food.hidden = true; food.classList.remove('eating'); }
    if (!panelOpen && !drag) setPose('heart');
    say(fed % 10 === 0 ? '第 ' + fed + ' 块零食！肚子圆圆啦 💗' : ['谢谢投喂，嘤嘤 💗', '吃饱啦，陪你干活！', '嘿嘿，你对我真好 🐾'][Math.floor(Math.random() * 3)], 3200);
  }, 3800);
}


/* ============ 工作模式 v1.12.0 ============
   入场：椅子+小桌从右侧滑入 -> toto 跳上椅子坐好 -> 连椅带狗滑到桌前
   -> 耳机从天而降戴好 -> working 打字姿势。退出全程反向。
   与赚钱计数联动：开始上班/继续 自动入场，暂停/下班 自动退场；
   也可点「💻 工作模式」或说「工作模式」单独陪工作（不计数）。
   受「工作模式」开关门控，关掉隐藏按钮并立即退场。 */
let manualWork = false;
let workSceneOn = false;
let workTimers = [];
function salaryRunning() {
  try { return !!(featureOn('earnings') && earnData && earnData.session && earnData.session.running); } catch { return false; }
}
function clearWorkTimers() { workTimers.forEach(clearTimeout); workTimers = []; }
function updateWorkButton() {
  const on = manualWork || salaryRunning();
  const b = document.getElementById('btn-work-mode');
  if (b) { b.textContent = on ? '退出' : '开启'; b.setAttribute('aria-pressed', String(on)); }
  const card = document.getElementById('work-card');
  if (card) card.classList.toggle('on', on);
  const title = document.getElementById('work-card-title');
  if (title) title.textContent = on ? '● 工作模式已开启' : '工作模式';
  const desc = document.getElementById('work-card-desc');
  if (desc) desc.textContent = on ? 'Toto 会保持安静，减少主动提示' : '专注陪伴 · 减少打扰';
  const tag = document.getElementById('work-tag');
  if (tag) tag.hidden = !on;
}
function enterWorkScene() {
  updateWorkButton();
  if (!featureOn('workScene') || workSceneOn) { setPose('working'); return; }
  clearWorkTimers();
  workSceneOn = true;
  sleeping = false; walkingUntil = 0;
  reactionUntil = Math.max(reactionUntil, Date.now() + 2600);
  const wrap = document.getElementById('pet-wrap');
  wrap.classList.remove('work-exiting');
  wrap.classList.add('work-scene', 'work-entering');
  setPose('happy'); say('椅子来啦，我跳上去！🐾', 2400);
  workTimers.push(setTimeout(() => { petEl.classList.add('work-hop'); }, 650));            // 跳上椅子
  workTimers.push(setTimeout(() => { petEl.classList.remove('work-hop'); wrap.classList.add('work-seated'); setPose('working'); }, 1250)); // 坐好滑到桌前
  workTimers.push(setTimeout(() => { wrap.classList.add('work-phones-on'); say('耳机戴好，开工！🎧', 2600); }, 1750));
  workTimers.push(setTimeout(() => { wrap.classList.remove('work-entering'); nextPoseAt = 0; }, 2400));
}
function exitWorkScene(silent) {
  updateWorkButton();
  if (!workSceneOn) return;
  clearWorkTimers();
  workSceneOn = false;
  const wrap = document.getElementById('pet-wrap');
  reactionUntil = Math.max(reactionUntil, Date.now() + 2200);
  wrap.classList.remove('work-entering');
  wrap.classList.add('work-exiting');
  wrap.classList.remove('work-phones-on');                       // 先摘耳机
  if (!silent) say('耳机摘啦，下班休息～🌙', 2600);
  workTimers.push(setTimeout(() => { wrap.classList.remove('work-seated'); petEl.classList.add('work-hop'); setPose('happy'); }, 550)); // 滑开+跳下来
  workTimers.push(setTimeout(() => { petEl.classList.remove('work-hop'); }, 1150));
  workTimers.push(setTimeout(() => { wrap.classList.remove('work-scene', 'work-exiting'); nextPoseAt = 0; }, 1900)); // 椅子桌子滑走
}
function toggleWorkMode() {
  if (!featureOn('workScene')) { addMsg('sys', '「工作模式」关着呢，设置里打开我就能陪你开工啦 💻'); return; }
  if (manualWork) {
    manualWork = false;
    if (!salaryRunning()) exitWorkScene(false); else say('我继续陪你赚钱钱哦 💰', 2400);
  } else if (salaryRunning() && workSceneOn) {
    say('正在上班赚钱钱呢，点「暂停」或「下班啦」我就休息 💰', 3000);
    return;
  } else {
    manualWork = true;
    enterWorkScene();
    addMsg('sys', '汪，工作模式开啦！说「退出工作模式」或再点按钮我就休息 💻');
  }
  nextPoseAt = 0;
  updateWorkButton();
}
updateWorkButton();

/* ============ v1.13.0 toto 新玩法 ============
   对应到 toto：拖拽拎起小短腿乱蹬 / 右键点播动作 / 本地柯基碎碎念 /
   狗爪便签 / 工作状态联动 / 遛狗模式（奔跑+摔倒）/ 扔饭(抛接零食)。
   全部有独立开关；台词本地生成不联网。 */

/* ---- 拎起小短腿乱蹬：松手速度 -> 重力+撞边反弹+落地压扁，偶尔摔个屁墩 ---- */
let flingAnim = null;
function flingPet(vx, vy) {
  if (!window.petBridge || !window.petBridge.physicsStep) return;
  cancelAnimationFrame(flingAnim);
  let px = Math.max(-2400, Math.min(2400, vx));
  let py = Math.max(-2400, Math.min(2400, vy));
  let last = performance.now(), bounces = 0, settled = 0;
  sleeping = false; walkingUntil = 0;
  reactionUntil = Date.now() + 6000;
  petEl.classList.add('lifted', 'flinging');
  setPose('surprised');
  say(['哇——飞起来啦！😲', '哎哟哎哟，要着陆啦！', '飞咯飞咯 🐾'][Math.floor(Math.random() * 3)], 2200);
  const step = async (now) => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    py += 2600 * dt;                       // 重力
    px *= Math.pow(0.35, dt);              // 空气阻力
    petEl.style.setProperty('--lift-tilt', Math.max(-22, Math.min(22, px * 0.012)).toFixed(1) + 'deg');
    let res = { hitX: false, hitY: false, atBottom: false };
    try { res = await window.petBridge.physicsStep(px * dt, py * dt); } catch { /* 忽略 */ }
    if (res.hitX && Math.abs(px) > 60) { px = -px * 0.55; bounces++; }
    if (res.hitY && py > 0) {              // 落地/撞底反弹
      if (py > 420 && bounces < 4) { py = -py * 0.42; px *= 0.7; bounces++; landSquash(); }
      else py = 0;
    } else if (res.hitY && py < 0) { py = -py * 0.4; bounces++; }
    const grounded = res.atBottom && py === 0;
    if (grounded && Math.abs(px) < 40) settled++; else settled = 0;
    if (settled >= 3 || bounces > 8) { endFling(); return; }
    flingAnim = requestAnimationFrame(step);
  };
  flingAnim = requestAnimationFrame(step);
}
function landSquash() {
  petEl.classList.remove('tapped'); void petEl.offsetWidth; petEl.classList.add('tapped');
  setTimeout(() => petEl.classList.remove('tapped'), 340);
}
function endFling() {
  cancelAnimationFrame(flingAnim); flingAnim = null;
  petEl.classList.remove('lifted', 'flinging');
  petEl.style.removeProperty('--lift-tilt');
  landSquash();
  reactionUntil = Date.now() + 3200;
  if (Math.random() < 0.3) {               // 偶尔摔个屁墩，嘿嘿嘿认怂
    setPose('roll'); say('哎哟，摔了个屁墩…嘿嘿嘿 🥺', 3000);
    setTimeout(() => { if (!panelOpen && !drag) setPose('sploot'); }, 1800);
  } else {
    setPose('happy'); say(['稳稳落地！🐾', '嘿嘿，好玩，再来一次？', '着陆成功，满分！✨'][Math.floor(Math.random() * 3)], 2800);
  }
  nextPoseAt = Date.now() + 3200;
}

/* ---- 右键点播动作菜单 ---- */
const ACTION_MENU = [
  ['👋 招手', () => playAction('wave', '汪！在这儿呢 🐾')],
  ['😄 开心蹦', () => playAction('happy', '嘿嘿嘿，开心！')],
  ['💗 比心', () => playAction('heart', '嘤嘤，喜欢你 💗')],
  ['😲 惊讶', () => playAction('surprised', '哇！吓我一跳')],
  ['🐾 板鸭趴', () => playAction('sploot', '板鸭趴，舒服～')],
  ['🌀 打滚', () => playAction('roll', '滚来滚去，嘿嘿')],
  ['👃 嗅闻', () => playAction('sniff', '闻闻…有好吃的吗 👀')],
  ['🦴 挠耳朵', () => playAction('scratch', '耳朵痒痒，挠挠')],
  ['🌞 伸懒腰', () => playAction('stretch', '伸个大懒腰～')],
  ['🥱 打哈欠', () => playAction('yawn', '哈——欠…困困')],
  ['😴 睡觉', () => playAction('sleep', '呼…呼…💤')],
  ['🔨 敲头', () => playAction('bonk', '哎哟，嘿嘿嘿')],
  ['💻 打字工作', () => playAction('working', '认真打字中 💻')],
  ['🚶 走两步', () => playAction('walk', '溜达溜达 🐾')],
  ['🍖 喂零食', () => feedToto()],
  ['🦴 抛接零食', () => throwFood()],
  ['💻 工作模式', () => toggleWorkMode()],
  ['🐾 狗爪便签', () => { if (!panelOpen) togglePanel(true); openStickyDrawer(); showSticky(); }],
  ['🙈 我要输密码', () => togglePasswordCover()],
  ['🫥 一键隐藏', () => hidePetNow()],
  ['🦮 遛狗模式', () => toggleWasd()],
  ['⚙️ 设置', () => { if (!panelOpen) togglePanel(true); openSettingsDrawer(); }]
];
function obedienceRate() {
  if (!featureOn('obedience')) return 100;
  const s = loadSettings();
  const v = typeof s.obedience === 'number' ? s.obedience : 80;
  return Math.max(0, Math.min(100, v));
}
function pretendNotHearing() {
  sleeping = false; reactionUntil = Date.now() + 2600; nextPoseAt = Date.now() + 2600;
  petEl.classList.add('pretend-ignore');
  setPose('sniff');
  say(['嗯？风好大，没听见…🍃', '（歪头看别处）那边的鸟好好看', '汪？刚才有人叫我吗…'][Math.floor(Math.random() * 3)], 2600);
  setTimeout(() => petEl.classList.remove('pretend-ignore'), 2600);
}
function playAction(pose, line, force) {
  if (!force && Math.random() * 100 >= obedienceRate()) { pretendNotHearing(); return false; }
  sleeping = false; reactionUntil = Date.now() + 3600; nextPoseAt = Date.now() + 3600;
  setPose(pose); if (line) say(line, 3000);
  return true;
}
const ACTION_MENU_GROUPS = [
  ['动作', 0, 14],
  ['互动', 14, 16],
  ['模式与系统', 16, 22]
];
function showActionMenu() {
  if (!featureOn('actionMenu')) return;
  const menu = $('action-menu');
  menu.innerHTML = '';
  ACTION_MENU_GROUPS.forEach(([group, from, to]) => {
    const h = document.createElement('div');
    h.className = 'menu-group-title';
    h.textContent = group;
    menu.appendChild(h);
    ACTION_MENU.slice(from, to).forEach(([label, fn]) => {
      const b = document.createElement('button');
      b.textContent = label; b.setAttribute('role', 'menuitem');
      b.addEventListener('click', () => { hideActionMenu(); fn(); });
      menu.appendChild(b);
    });
  });
  menu.hidden = false;
}
function hideActionMenu() { const m = $('action-menu'); if (m) m.hidden = true; }
petEl.addEventListener('contextmenu', (e) => { e.preventDefault(); showActionMenu(); });
document.addEventListener('pointerdown', (e) => {
  const menu = $('action-menu');
  if (menu && !menu.hidden && !menu.contains(e.target)) hideActionMenu();
});
window.addEventListener('blur', hideActionMenu);

/* ---- 柯基碎碎念：闲着约每 10 分钟本地嘀咕一句，不联网不花 API ---- */
const MUTTER_LINES = [
  '尾巴…哦我尾巴是个小球球 🐾', '今天的风闻起来像肉干', '爪爪痒，想挠挠',
  '你忙你的，我在这儿守着', '毛毛晒得暖暖的，嘿嘿', '数了数，我有四只爪爪',
  '窗外有鸟叫吗？耳朵竖起来了', '肚子不饿，心里想吃', '板鸭趴的姿势最舒服啦',
  '你敲键盘的声音像下雨，好听', '想出去跑一圈…算了，陪你', '嘤，今天也喜欢你',
  '我刚才梦到追蝴蝶了', '屏幕边边是我的地盘', '喝口水吧你，我看着呢'
];
let lastMutterAt = Date.now();
setInterval(() => {
  if (!featureOn('mutter') || panelOpen || drag || sleeping || flingAnim) return;
  if (Date.now() - lastMutterAt < 10 * 60000) return;
  if (Date.now() < reactionUntil) return;
  lastMutterAt = Date.now();
  say(MUTTER_LINES[Math.floor(Math.random() * MUTTER_LINES.length)], 4200);
}, 60000);

/* ---- 狗爪便签：贴在面板+头顶小便签，本地存，过期标红提醒 ---- */
function loadSticky() { try { return JSON.parse(localStorage.getItem('toto-sticky')) || []; } catch { return []; } }
function saveSticky(list) { try { localStorage.setItem('toto-sticky', JSON.stringify(list)); } catch {} renderSticky(); }
function parseSticky(text) {
  const now = new Date(); let due = null, title = text;
  let m = text.match(/(今天|明天|后天)\s*(\d{1,2})[:：](\d{2})/);
  if (m) {
    due = new Date(now); due.setDate(due.getDate() + (m[1] === '明天' ? 1 : m[1] === '后天' ? 2 : 0));
    due.setHours(+m[2], +m[3], 0, 0); title = text.replace(m[0], '').trim();
  } else if ((m = text.match(/(\d{1,2})月(\d{1,2})[日号]?\s*(?:(\d{1,2})[:：](\d{2}))?/))) {
    due = new Date(now.getFullYear(), +m[1] - 1, +m[2], m[3] ? +m[3] : 23, m[4] ? +m[4] : 59, 0, 0);
    if (due < now) due.setFullYear(due.getFullYear() + 1);
    title = text.replace(m[0], '').trim();
  } else if ((m = text.match(/(\d{1,2})[:：](\d{2})/))) {
    due = new Date(now); due.setHours(+m[1], +m[2], 0, 0);
    if (due < now) due.setDate(due.getDate() + 1);
    title = text.replace(m[0], '').trim();
  }
  return { due: due ? due.getTime() : null, title: title || text };
}
function fmtDue(ts) {
  if (!ts) return '没写时间';
  const d = new Date(ts), diff = ts - Date.now();
  const when = d.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  if (diff < 0) return when + ' · 已过期！';
  const h = Math.floor(diff / 3600000);
  return when + ' · 还剩' + (h >= 24 ? Math.floor(h / 24) + '天' + (h % 24) + '小时' : h >= 1 ? h + '小时' : Math.max(1, Math.floor(diff / 60000)) + '分钟');
}
function addStickyFromText(text) {
  if (!featureOn('sticky')) { addMsg('sys', '「狗爪便签」关着呢，设置里打开我就能贴便签啦 📌'); return; }
  const { due, title } = parseSticky(text);
  const list = loadSticky();
  list.push({ id: Date.now() + '-' + Math.random().toString(36).slice(2, 6), title, due, done: false, warned: false });
  saveSticky(list);
  addMsg('toto', '汪，便签贴好啦 📌「' + title + '」' + (due ? '，' + fmtDue(due) : '（没写时间，我就一直贴着）'));
  say('贴好啦 📌', 2400); setPose('happy');
}
function showSticky() {
  renderSticky();
  const list = loadSticky().filter((x) => !x.done);
  addMsg('toto', list.length ? '汪，你有 ' + list.length + ' 张便签，都在下面「🐾 狗爪便签」里，我帮你盯着' : '还没有便签呢。跟我说「便签 明天18:00 交报告」，我就贴上 📌');
}
function renderSticky() {
  const box = $('sticky-box'), ul = $('sticky-list'), note = $('sticky-note');
  if (!box || !ul) return;
  const list = loadSticky();
  const open = list.filter((x) => !x.done).sort((a, b) => (a.due || 9e15) - (b.due || 9e15));
  box.hidden = drawerKind === 'sticky' ? false : (!featureOn('sticky') || list.length === 0);
  ul.innerHTML = '';
  list.forEach((item) => {
    const li = document.createElement('li');
    if (item.done) li.className = 'sticky-done';
    if (!item.done && item.due && item.due < Date.now()) li.className = 'sticky-overdue';
    const span = document.createElement('span');
    span.textContent = '📌 ' + item.title + '（' + fmtDue(item.due) + '）';
    const label = document.createElement('label');
    const doneBtn = document.createElement('input');
    doneBtn.type = 'checkbox'; doneBtn.checked = !!item.done; doneBtn.title = item.done ? '恢复' : '勾选完成';
    doneBtn.setAttribute('aria-label', '完成便签：' + item.title);
    doneBtn.addEventListener('change', () => {
      const l = loadSticky(); const it = l.find((x) => x.id === item.id);
      if (it) { it.done = doneBtn.checked; saveSticky(l); if (it.done) { say('完成啦，撕掉便签 🎉', 2800); setPose('heart'); } }
    });
    label.appendChild(doneBtn); label.appendChild(span);
    const delBtn = document.createElement('button');
    delBtn.textContent = '✕'; delBtn.title = '撕掉';
    delBtn.addEventListener('click', () => saveSticky(loadSticky().filter((x) => x.id !== item.id)));
    li.appendChild(label); li.appendChild(delBtn);
    ul.appendChild(li);
  });
  // 头顶小便签：最近一张未完成
  if (note) {
    if (featureOn('sticky') && featureOn('cloudSticky') && open.length && !panelOpen) {
      const first = open[0];
      note.textContent = '📌 ' + first.title + (first.due ? ' · ' + fmtDue(first.due) : '');
      note.classList.toggle('overdue', !!(first.due && first.due < Date.now()));
      note.hidden = false;
    } else note.hidden = true;
  }
}
setInterval(() => {
  renderSticky();
  const list = loadSticky(); let changed = false;
  list.forEach((item) => {
    if (!item.done && item.due && !item.warned && item.due - Date.now() < 3600000 && item.due > Date.now() - 3600000) {
      item.warned = true; changed = true;
      say('汪！便签快到期啦 📌 ' + item.title, 7000, true);
      setPose('surprised');
      if (bridge.notify) bridge.notify('📌 toto 便签提醒', item.title + '（' + fmtDue(item.due) + '）');
    }
  });
  if (changed) saveSticky(list);
}, 60000);
renderSticky();

/* ---- 工作状态联动：思考/搜索/完成/失败 ---- */
function setWorkStatus(state) {
  if (!featureOn('workStatus')) { setPose(state === 'done' ? 'heart' : state === 'failed' ? 'sleep' : 'surprised'); return; }
  sleeping = false;
  reactionUntil = Math.max(reactionUntil, Date.now() + 3000);
  if (state === 'thinking') { setPose('working'); say('我想想…爪爪敲敲 🐾', 4000); }
  else if (state === 'searching') { setPose('sniff'); say('闻闻闻，找找看 🔍', 4000); }
  else if (state === 'done') { setPose('heart'); say('搞定啦！🎉', 3000); }
  else if (state === 'failed') { setPose('bonk'); say('呜，搞砸了…嘿嘿嘿 🥺', 3600); }
  nextPoseAt = Date.now() + 3000;
}

/* ---- 遛狗模式模式：奔跑、20% 摔倒、F 抛接零食、Esc 退出 ---- */
let wasdOn = false, wasdKeys = {}, wasdTimer = null, wasdRunSince = 0, wasdTrippedUntil = 0;
function toggleWasd() {
  if (!featureOn('wasd')) { addMsg('sys', '「遛狗模式」关着呢，设置里打开就能指挥我跑啦 🎮'); return; }
  wasdOn ? exitWasd(false) : enterWasd();
}
function enterWasd() {
  wasdOn = true; wasdKeys = {}; wasdRunSince = 0;
  if (panelOpen) togglePanel(false);
  sleeping = false; walkingUntil = 0;
  reactionUntil = Date.now() + 86400000; // 控制期间暂停自主行为
  say('遛狗模式！WASD 指挥我跑，F 抛接零食，Esc 退出 🎮', 5000, true);
  addMsg('sys', '🦮 遛狗模式开啦：WASD/方向键跑，F 抛接零食，Esc 退出。跑太久小心我摔倒哦');
  clearInterval(wasdTimer);
  wasdTimer = setInterval(wasdTick, 33);
}
function exitWasd(silent) {
  if (!wasdOn) return;
  wasdOn = false; wasdKeys = {};
  clearInterval(wasdTimer); wasdTimer = null;
  reactionUntil = Date.now() + 1500; nextPoseAt = Date.now() + 1500;
  if (!silent) { setPose('wave'); say('控制结束，我自己溜达啦 🐾', 3000); }
}
async function wasdTick() {
  if (!wasdOn || drag || flingAnim) return;
  const now = Date.now();
  if (now < wasdTrippedUntil) return;      // 摔倒锁定到动画播完
  let dx = 0, dy = 0;
  if (wasdKeys.a || wasdKeys.arrowleft) dx -= 1;
  if (wasdKeys.d || wasdKeys.arrowright) dx += 1;
  if (wasdKeys.w || wasdKeys.arrowup) dy -= 1;
  if (wasdKeys.s || wasdKeys.arrowdown) dy += 1;
  if (!dx && !dy) { wasdRunSince = 0; if (currentPose === 'walk') setPose('happy'); return; }
  if (!wasdRunSince) wasdRunSince = now;
  // 每跑满一圈(约3秒) 20% 概率摔倒
  if (now - wasdRunSince > 3000) {
    wasdRunSince = now;
    if (Math.random() < 0.2) {
      wasdTrippedUntil = now + 1900;
      setPose('roll'); say('哎呀，跑太快摔啦…嘿嘿嘿 🥺', 3000);
      setTimeout(() => { if (wasdOn) setPose('happy'); }, 1900);
      return;
    }
  }
  const speed = 7; // px/tick ≈ 210px/s 奔跑
  const len = Math.hypot(dx, dy);
  if (dx) { walkDir = dx > 0 ? 1 : -1; }
  if (currentPose !== 'walk') setPose('walk', walkDir > 0); else petEl.classList.toggle('flip', walkDir > 0);
  if (window.petBridge && window.petBridge.physicsStep) {
    try { await window.petBridge.physicsStep(dx / len * speed, dy / len * speed); } catch { /* 忽略 */ }
  }
}
window.addEventListener('keydown', (e) => {
  if (!wasdOn) return;
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  const k = e.key.toLowerCase();
  if (k === 'escape') { exitWasd(false); return; }
  if (k === 'f') { throwFood(); return; }
  if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
    wasdKeys[k] = true; e.preventDefault();
  }
});
window.addEventListener('keyup', (e) => { wasdKeys[e.key.toLowerCase()] = false; });
window.addEventListener('blur', () => { wasdKeys = {}; });

/* ---- 抛接零食：零食抛物线飞过来，toto 闻闻再吧唧吃掉 ---- */
let throwingUntil = 0;
function throwFood() {
  const now = Date.now();
  if (now < throwingUntil) { say('嘴里还有呢，嚼嚼嚼…', 2000); return; }
  throwingUntil = now + 4200;
  reactionUntil = Math.max(reactionUntil, throwingUntil);
  sleeping = false;
  const food = $('thrown-food');
  const fromLeft = Math.random() < 0.5;
  setPose('sniff'); say('嗯？什么飞过来了…👀', 2000);
  if (food) {
    food.hidden = false;
    food.classList.remove('throw-left', 'throw-right'); void food.offsetWidth;
    food.classList.add(fromLeft ? 'throw-left' : 'throw-right');
  }
  setTimeout(() => {
    if (food) { food.hidden = true; food.classList.remove('throw-left', 'throw-right'); }
    landSquash(); setPose('happy'); say('接住啦！吧唧吧唧 🍖', 2600);
  }, 950);
  setTimeout(() => {
    if (!panelOpen && !drag) setPose('heart');
    say(['谢谢投喂，嘤嘤 💗', '好吃！再扔一块？', '嘿嘿，你对我真好 🐾'][Math.floor(Math.random() * 3)], 3000);
    let fed = 0; try { fed = Number(localStorage.getItem('toto-fed-count')) || 0; } catch {}
    try { localStorage.setItem('toto-fed-count', String(fed + 1)); } catch {}
  }, 2800);
}

/* ============ 办公同步 / 捂眼 / 安静 / 隐藏（液态玻璃批） ============
   隐私线不变：主进程只发活动类型与节奏，不含按键内容/坐标轨迹。
   密码框无法可靠检测其他应用（需读焦点元素，隐私代价高），
   因此：面板内 API Key 输入框聚焦自动捂眼 + 手动「我要输密码」。 */
let officeTapSide = false;
let officeSyncUntil = 0;
function officeActive() {
  return featureOn('officeSync') && !panelOpen && !sleeping &&
    (workSceneOn || manualWork || salaryRunning() || Date.now() < typingWorkUntil || Date.now() < officeSyncUntil);
}
function showOfficeSync(ms) {
  const el = document.getElementById('office-sync');
  if (!el) return;
  el.hidden = false;
  officeSyncUntil = Date.now() + (ms || 6000);
  clearTimeout(showOfficeSync._t);
  showOfficeSync._t = setTimeout(() => { if (Date.now() >= officeSyncUntil && !workSceneOn) el.hidden = true; }, (ms || 6000) + 100);
}
function officeKeyTap() {
  if (!featureOn('officeSync') || panelOpen || sleeping) return;
  // 持续打字会经 typing-fast 进入工作姿势；这里负责逐下爪爪同步
  if (!officeActive() && Date.now() >= typingWorkUntil) { showOfficeSync(4000); }
  showOfficeSync(6000);
  officeTapSide = !officeTapSide;
  const el = document.getElementById('office-sync');
  if (el) {
    el.classList.remove('tap-left', 'tap-right');
    void el.offsetWidth;
    el.classList.add(officeTapSide ? 'tap-left' : 'tap-right');
    clearTimeout(officeKeyTap._t);
    officeKeyTap._t = setTimeout(() => el.classList.remove('tap-left', 'tap-right'), 160);
  }
  if (workMode() === 'working' && currentPose !== 'working' && Date.now() >= reactionUntil) setPose('working');
}
function officeMouseTap() {
  if (!officeActive()) return;
  showOfficeSync(6000);
  const el = document.getElementById('office-sync');
  if (el) {
    el.classList.remove('mouse-tap'); void el.offsetWidth; el.classList.add('mouse-tap');
    clearTimeout(officeMouseTap._t);
    officeMouseTap._t = setTimeout(() => el.classList.remove('mouse-tap'), 260);
  }
}
let lastStareAt = 0;
function officeMouseFast() {
  if (!featureOn('officeSync') || panelOpen || sleeping) return;
  petEl.classList.remove('staring'); void petEl.offsetWidth; petEl.classList.add('staring');
  setTimeout(() => petEl.classList.remove('staring'), 550);
  if (Date.now() - lastStareAt > 30000) { lastStareAt = Date.now(); maybeSay(['哇，鼠标跑好快 👀', '耳朵竖起来啦，盯——'], 0.7); }
}
function officeWheelTap() {
  if (!officeActive()) return;
  showOfficeSync(5000);
  petEl.classList.remove('staring'); void petEl.offsetWidth; petEl.classList.add('staring');
  setTimeout(() => petEl.classList.remove('staring'), 450);
}

/* 输密码捂眼 */
let passwordCoverOn = false;
let passwordCoverTimer = null;
function setPasswordCover(on, silent) {
  passwordCoverOn = !!on;
  const el = document.getElementById('cover-eyes');
  if (el) el.hidden = !passwordCoverOn;
  clearTimeout(passwordCoverTimer);
  if (passwordCoverOn) {
    reactionUntil = Math.max(reactionUntil, Date.now() + 30000);
    setPose('sploot');
    if (!silent) say('我不看我不看 🙈 输完点我一下', 4000, true);
    passwordCoverTimer = setTimeout(() => setPasswordCover(false, true), 60000);
  } else if (!silent) {
    reactionUntil = 0; nextPoseAt = 0;
    setPose('happy'); say('输完啦？我睁眼啦 👀', 2600);
  }
}
function togglePasswordCover() {
  if (!featureOn('passwordCover')) { addMsg('sys', '「输密码捂眼」关着呢，设置里打开我就会捂眼啦 🙈'); return; }
  setPasswordCover(!passwordCoverOn);
}
(function bindPasswordCover() {
  const keyInput = document.getElementById('cfg-apikey');
  if (keyInput) {
    keyInput.addEventListener('focus', () => { if (featureOn('passwordCover')) setPasswordCover(true); });
    keyInput.addEventListener('blur', () => { if (passwordCoverOn) setPasswordCover(false); });
  }
  petEl.addEventListener('pointerdown', () => { if (passwordCoverOn) setPasswordCover(false); });
})();

/* 看剧安静模式 */
function toggleQuietWatch() {
  const on = !featureOn('quietWatch');
  setFeature('quietWatch', on);
  document.querySelectorAll('[data-feature="quietWatch"]').forEach((el) => { el.checked = on; });
  if (on) { closeDrawer(); if (panelOpen) togglePanel(false); setPose('sploot'); }
  else { nextPoseAt = 0; setPose('wave'); say('安静结束，我回来啦 🐾', 2800, true); }
  addMsg('sys', on ? '🎬 看剧安静模式开啦，我安静陪看；提醒到了我还是会叫你。快捷键 Ctrl/⌘+Alt+Q 可一键隐藏/叫回我' : '🎬 安静模式关啦');
}

/* 一键隐藏（主进程全局快捷键 Ctrl/⌘+Alt+Q 同步状态） */
function hidePetNow() {
  if (window.petBridge && window.petBridge.toggleHide) window.petBridge.toggleHide();
  else addMsg('sys', '呜，这版还藏不起来…重启我再试试 🫥');
}
function onHideToggled(hidden) {
  if (!hidden) { setPose('wave'); say('我回来啦 🐾', 2600, true); }
}

/* 语音打字效果：中间结果逐字蹦进输入框，toto 同步打字姿势 */
let voiceTypeTimer = null;
function displayVoiceText(text) {
  const input = $('chat-input'); if (!input) return;
  if (!featureOn('voiceType')) { input.value = text; updateSendState(); return; }
  setPose('working');
  clearInterval(voiceTypeTimer);
  const target = String(text || '');
  let shown = input.value && target.startsWith(input.value) ? input.value : '';
  if (shown === target) { updateSendState(); return; }
  voiceTypeTimer = setInterval(() => {
    if (shown.length >= target.length) { clearInterval(voiceTypeTimer); voiceTypeTimer = null; updateSendState(); return; }
    shown = target.slice(0, shown.length + 1);
    input.value = shown;
    updateSendState();
  }, 36);
}
function typeVoiceThenSubmit(text) {
  const input = $('chat-input');
  if (!featureOn('voiceType') || !input) { if (input) input.value = ''; setPose('happy'); submitText(text, true); return; }
  clearInterval(voiceTypeTimer);
  let i = 0;
  input.value = '';
  voiceTypeTimer = setInterval(() => {
    i += 1;
    input.value = text.slice(0, i);
    updateSendState();
    if (i >= text.length) {
      clearInterval(voiceTypeTimer); voiceTypeTimer = null;
      setTimeout(() => { input.value = ''; updateSendState(); setPose('happy'); submitText(text, true); }, 220);
    }
  }, Math.max(18, Math.min(46, 900 / Math.max(1, text.length))));
}


/* ============ v1.0.4-private：热更新/强更底座 ============ */
const obSlider = document.getElementById('cfg-obedience');
if (obSlider) obSlider.addEventListener('input', () => { $('obedience-val').textContent = obSlider.value + '%'; });

function compareVersions(a, b) {
  const pa = String(a).replace(/[^0-9.].*$/, '').split('.').map(Number);
  const pb = String(b).replace(/[^0-9.].*$/, '').split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}
let updateDownloadUrl = ''; let updateFiles = [];
async function checkRemoteUpdateConfig(manual) {
  const url = (loadSettings().updateConfigUrl || '').trim() || 'https://raw.githubusercontent.com/iheran1123-blip/toto-pet/main/update.json';
  let cfg;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, reason: 'http' };
    cfg = await res.json();
  } catch { return { ok: false, reason: 'fetch-failed' }; } // 拉取失败静默
  if (!cfg || !cfg.latestVersion) return { ok: false, reason: 'bad-config' };
  let cur = '1.0.4';
  try { if (bridge.appVersion) cur = await bridge.appVersion(); } catch {}
  if (compareVersions(cfg.latestVersion, cur) <= 0) {
    if (manual) addMsg('sys', '汪，我已经是最新的啦（v' + cur + '）🐾');
    return { ok: true, update: false };
  }
  updateDownloadUrl = /^https:\/\//.test(cfg.downloadUrl || '') ? cfg.downloadUrl : ''; updateFiles = Array.isArray(cfg.files) ? cfg.files : [];
  const force = cfg.forceUpdate === true;
  $('update-title').textContent = force ? 'toto 需要更新才能继续陪你' : 'toto 有新版本啦';
  $('update-text').textContent = '新版本 v' + cfg.latestVersion + (cfg.notes ? '：' + String(cfg.notes).slice(0, 200) : '') + (force ? '（这次是重要修复，更新后我再回来）' : '');
  $('btn-update-skip').hidden = force;
  $('update-modal').hidden = false;
  if (panelOpen === false && typeof togglePanel === 'function') togglePanel(true);
  return { ok: true, update: true, force };
}
const btnSkip = document.getElementById('btn-update-skip');
if (btnSkip) btnSkip.addEventListener('click', () => { $('update-modal').hidden = true; say('好哒，先不更新，我乖乖的 🐾'); });
const btnDl = document.getElementById('btn-update-download');
if (btnDl) btnDl.addEventListener('click', async () => {
  if (bridge.applyHotUpdate) { btnDl.disabled = true; btnDl.textContent = '更新中…'; const r = await bridge.applyHotUpdate(updateFiles); if (r && r.ok) { btnDl.textContent = '更新好啦，重启中…'; say('更新好啦，我重启一下马上回来 🐾', 4000, true); } else { btnDl.disabled = false; btnDl.textContent = '一键更新'; say('更新没成功：' + ((r && r.error) || '检查网络再试') + ' 🐾', 6000, true); } }
  else if (bridge.checkUpdate) bridge.checkUpdate();
});
setTimeout(() => { checkRemoteUpdateConfig(false); }, 8000);
window.totoV104 = { obedienceRate, playAction, showActionMenu, compareVersions, checkRemoteUpdateConfig, ACTION_MENU, ACTION_MENU_GROUPS, openDrawer, closeDrawer };
