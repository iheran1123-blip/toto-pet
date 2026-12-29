# toto 桌宠 · DESIGN.md

> 现行设计记录（2026-12-30 按代码现状重写；旧版的 `#cc785c` 陶土红 / `#faf9f5` 已作废）。
> 改 `src/index.html` / `src/styles.css` / `src/renderer.js` 的 UI 之前先读这个文件。

## 1. Visual Theme & Atmosphere

- **暖纸 + 墨字 + 一个金色**：底 `#F6F1E7`、字 `#16171B`、主色 `#C9A226`、边框 `#D8DEE5`。
- 面板**实底**，无毛玻璃、无 vibrancy（原因见第 8 节）。
- 主色上的文字一律**墨色 `#16171B`**（7.40:1）；白字只有 2.42:1，已全改掉。
- 密度中等：正文 13px，聊天消息 14.5px；圆角 12–22px，胶囊 999px。
- 动效短（.12–.4s）、`--ease` 系列；`prefers-reduced-motion: reduce` 有兜底。
  **桌宠本身的 idle 动作是产品本体**，不算「装饰动效」；要克制的是面板 UI 的动效。

## 2. Color Palette & Roles

面板 token 只在 `#panel` 上定义：亮色一套（`#panel{...}`），暗色一套在 `@media (prefers-color-scheme: dark)` 里。
`:root` 只剩面板之外也还在用的公共 token（`--toto-warning*` / `--toto-danger` / `--toto-shadow`）。

| Token | 亮 | 暗 | Role |
|---|---|---|---|
| `--toto-text` | `#16171B` | `#F6F1E7` | 正文、标题 |
| `--toto-text-2` | `#16171B` | `#E4E7EC` | 次级正文 |
| `--toto-text-muted` | `#5E626B` | `#8E959E` | 说明、辅助 |
| `--toto-border` | `#D8DEE5` | `#2B2E35` | 发丝线 / 描边 |
| `--toto-primary` | `#C9A226` | `#C9A226` | 主强调（主按钮、链接） |
| `--toto-primary-hover` | `#A9871E` | `#D8B43C` | 悬停 |
| `--toto-primary-active` | `#7D6312` | `#C9A226` | 按下 |
| `--toto-primary-soft` | `#F3EBD3` | `#2A3324` | 浅强调底 |
| `--toto-primary-border` | `#E3D8B0` | `#46573B` | 浅强调描边 |
| `--toto-panel-bg` | `#F6F1E7` | `#16171B` | 面板底 |
| `--toto-page-bg` | `#EFE9DA` | `#161514` | 页面底 / 侧栏底 |

规则：**一个强调色（金）只给主操作**；主色上的字用墨色；危险用 `--toto-danger`；其余一律 ink 阶。
不要新增颜色；旧的 `--mint*` / `--ink` / `--cream` 系是宠物窗（`#pet-stage` 等）在用的，面板里别碰。

## 3. Typography Rules

- 正文：`-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif`，13px / 1.5。
- 等宽：`ui-monospace, Menlo, Consolas, monospace`（代码、路径）。
- 衬线：只给 markdown 的 h3/h4 用（`ui-serif, "Songti SC", Georgia, serif`）。
- 字阶：17px 页头标题（600，tracking -.01em）→ 15px 区标题 → 13px 正文 → 12px 次文 → 11px 辅助/时间。
- 小标签 `letter-spacing: .08em`（`.section-label` / `.tool-group-title` / `.rail-label`）；11px。
- 不加粗一切：正文 400，标题 600，仅页头 `Toto` 用 700。

## 4. 图标规则

- **控件图标 = 内联 SVG**（Lucide 风，1.5px stroke、`fill:none`、`currentColor`），在 `renderer.js` 的 `lineIcons()` 里。
  覆盖：右栏 5、chips 3 + `⋯`、侧栏 4、主题按钮、头部 4（☰ / ⚙ / — / ✕）。
- **文字标签、抽屉标题、动作名 = 纯文本，不带 emoji**（`ACTION_MENU` 25 项已去掉前缀）。
- **emoji 只留在 toto 说的话 / 人格文案里**：聊天回复、toast、碎碎念、`playAction` 的台词。

## 5. Layout Principles

- 窗口 420×900 → 面板 404×652；宠物窗 220×260（同一个 BrowserWindow 换 bounds）。
- 头部 → 单列消息流 + 底部 composer；左侧对话栏收进 ☰ 覆盖层（≤560px）；右侧 56px 竖排工具栏（5 个）。
- 侧栏分组：对话 / 更多（互动与工具、工作模式、交给 toto 的文件、记忆本）。
- 面包屑只在抽屉里出现（`主页 / xxx`）；一个动作只给一个入口；文案说人话。

## 6. 圆角与层次（同心）

- 面板 `22px`；**内嵌抽屉**左右各缩进 10px → 同心圆角 = 22−10 = **12px**。
- 卡片 / chip / 右栏按钮 `14px`；胶囊 `999px`；按钮高 32–42px（桌面鼠标目标，**不追 44px 触控标准**，WCAG 2.5.8 AA 是 24px）。
- 抽屉盖在内容上带 scrim，`translate` 滑入；一层柔和阴影，不叠多层。

## 7. Do's and Don'ts

**Do**
- 每个控件要有可预期的结果；icon-only 必须带 `title` / `aria-label`（实测 15/15 都有）。
- hover 才出现的操作不改变布局（绝对定位，不撑开行）。
- 正常状态不刷存在感（连上了就隐藏状态条）。
- 用一句话说清的动作就别起术语（「交给 toto 的文件」）。

**Don't**
- 不要放「点了没反应」的按钮。
- 不要一个功能给两个入口。
- 不要把 key / 聊天内容回显到 UI 上。
- 不要在面板里再加 `backdrop-filter`（见下）。
- 不要在聊天输入框聚焦时画金圈 / 描边（只要光标）。

## 8. 毛玻璃 / Liquid Glass —— 结论：不用

- `setVibrancy('under-window')` **试过，已撤**：Electron 的 vibrancy 整窗生效，会把狗框住
  （Apple HIG 也写了：Liquid Glass 不得用在内容层，只给浮在滚动内容上的顶层控件）。
- CSS `backdrop-filter` 在透明窗口里采样不到桌面（`html/body` 是 transparent），只是半透明色块，不是玻璃。
- toto 没有「内容从玻璃下面流过」的结构；实底 `#F6F1E7` / `#16171B` 的对比是确定的。
- 已删 `.earn-sign-board` 和 `#office-sync` 上的 `backdrop-filter`（内容层的玻璃残留）。
- `@media (prefers-reduced-transparency: reduce)` 的 4 段回退规则保留（无玻璃时无差别，不碍事）。

## 9. Responsive Behavior

- 宠物窗口 220×260；面板打开 420×900（面板本体 404×652）。
- `≤560px`：侧栏收起为覆盖层（208px），头部才出现 ☰（`#btn-rail`）。
- 触控目标按桌面处理：头部图标 32px、chips 32px、发送 42px、右栏 42–44px。

## 10. 对比度（实测，带 alpha 合成的审计）

- 亮色：ink/paper **15.91** · muted 5.43 · 主色上墨字 **7.40**（白字 2.42 → 已改）。
- 暗色：text 15.91 · text-2 14.45 · muted 5.92。
- 正文判 4.5:1（WCAG AA）；审计只算可见的直接文本节点，背景要按 alpha 合成（`qa-probe` 不合成会误报）。

## 11. Agent Prompt Guide

改 UI 之前：

1. 先读本文件，只用第 2 节的 token，**不新增颜色**。
2. 按第 7 节的 Do/Don't 自查。
3. 改完跑 `npm run check`，再 build→ditto 装机→重启后跑 `node tools/ui-qa.mjs`（对齐/圆钮/对比度/图标重样，退出码 0 才算过；详见 skill `toto-ui-qa`）。

快速参考：底 `#F6F1E7` / 字 `#16171B` / 主色 `#C9A226` / 边框 `#D8DEE5` / 次文字 `#5E626B` / 危险 `#b45545`。
