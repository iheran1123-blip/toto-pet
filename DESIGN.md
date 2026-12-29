# toto 桌宠 · DESIGN.md

> 按 [VoltAgent/awesome-design-md](https://github.com/voltagent/awesome-design-md) 的 Stitch DESIGN.md 格式写的一份项目设计系统。
> 改 `src/index.html` / `src/styles.css` 之前先读这个文件。

## 1. Visual Theme & Atmosphere

- **暖纸手账**：暖米白画布（`#faf9f5`）+ 墨色文字（`#141413`）+ 陶土红唯一强调色（`#cc785c`）+ 发丝线（`#e6dfd8`）。
- 一个住在桌面上的小柯基：**圆润**（16–26px 大圆角、999px 胶囊按钮）、**轻**（一层柔和阴影，不用硬边框）、**克制**（不堆卡片）。
- 密度中等：正文 12–13px、辅助 11px；靠留白和 1px 发丝线分区，不用彩色块堆叠。
- 动效短（0.1–0.4s）、`--ease: cubic-bezier(.22,.9,.3,1)`；不夸张、不弹跳抢占注意力。

> 旧 v1.8 的 `--mint*` / `--cream`（`#7fb069` 系）变量还在 `styles.css` 里，但**面板已不用它**，新 UI 不要再用。

## 2. Color Palette & Roles

当前面板配色（`#panel` 上的 `--toto-*` / `--p-*`）：

| Token | Hex | Role |
|---|---|---|
| `--toto-text` | `#141413` | 正文、标题 |
| `--toto-text-2` | `#3d3d3a` | 次级正文 |
| `--toto-text-muted` | `#6c6a64` | 说明、辅助 |
| `--p-quiet` | `#8e8b82` | 时间、次要标签 |
| `--toto-border` | `#e6dfd8` | 发丝线 / 描边 |
| `--toto-primary` | `#cc785c` | 主强调（主按钮、选中、链接） |
| `--toto-primary-hover` | `#d4886d` | 悬停 |
| `--toto-primary-active` | `#a9583e` | 按下 |
| `--toto-primary-soft` | `#f7ebe4` | 浅强调底 |
| `--toto-primary-border` | `#e9c9ba` | 浅强调描边 |
| `--toto-panel-bg` | `#faf9f5` | 面板底 |
| `--toto-page-bg` | `#f5f0e8` | 页面底 / 侧栏底 |
| `--p-card` | `#efe9de` | 卡/悬停底 |
| `--glass-cream` | `#fff6e8` | 奶油（键帽等小件） |
| `--glass-tan` | `#e8b07a` | 按下/激活小件 |
| `--toto-danger` | `#b45545` | 危险动作（删除/退出） |
| `--toto-warning` / `--toto-warning-bg` | `#b7793b` / `#fbf1e4` | 提醒/警告 |

规则：**一个全局强调色**（陶土红）只给主操作；危险用 `--toto-danger`；其余一律用 ink 阶梯。

## 3. Typography Rules

- 正文：`-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif`，13px / 1.5。
- 等宽：`ui-monospace, Menlo, Consolas, monospace`（代码、路径）。
- 衬线：只给 markdown 的 h3/h4 用（`ui-serif, "Songti SC", Georgia, serif`）。
- 字阶：17px 页头标题（600）→ 15px 区标题 → 13px 正文 → 12px 次文 → 11px 辅助/时间。
- 大写感小标签：`letter-spacing: .08em`（rail-label）/.14em（section-label），11px，颜色 `--p-quiet`。
- 不加粗一切：正文 400，标题 600，仅页头 `Toto` 用 700。

## 4. Component Stylings

- **主按钮**：实心 `--toto-primary`，白字，`border-radius:999px`，高 36px，hover 深一档 `#a9583e`。
- **胶囊按钮 / 导航项**（侧栏）：高 32px，`999px`，透明底；hover `#ebe6df`；激活 `#fff` + 600。
- **图标按钮**（头部 ⚙️ / — / ✕）：32–34px，圆角 999px，**必须有 `title` + `aria-label`**；没有动作的图标按钮直接删。
- **输入**：1px `--toto-border`，圆角 10–14px，focus 2px `--toto-primary` 外圈。
- **对话条目**：高 38px；时间 11px `--p-quiet`；删除 `×` 只在 hover 出现（20×20，flex 居中，无圆底，hover 变 `#b0574a`）。
- **状态条**（连接状态）：**正常时隐藏**，只有异常才出现并带动作按钮。
- **分段标签**：`.section-label` / `.tool-group-title`，11px，`--p-quiet`。

## 5. Layout Principles

- **竖版**：窗口 420×900 → 面板 404×652（竖条，不再 700 宽横框）；头部 → 单列消息流 + 底部 composer；左侧对话栏收进 ☰ 抽屉（≤560px 响应式），右侧 66px 竖排工具栏。间距 2 / 4 / 6 / 8 / 12 / 16。
- 侧栏分组：对话 / 更多（互动与工具、工作模式、交给 toto 的文件、记忆本）。
- 面包屑只在抽屉里出现（`主页 / xxx`），首页不显示「主页」。
- 一个动作只给一个入口；文案说人话（`交给 toto 的文件`，不是`文件工具`）。

## 6. Depth & Elevation

- 面板：`1px #e6dfd8` + `0 16px 40px rgba(60,40,30,.16), 0 2px 8px rgba(60,40,30,.08)`。
- 抽屉：盖在内容上，带 scrim；滑入 `translate`。
- 浮层/气泡：`--shadow-sm` 更轻一档；不叠加多层阴影。

## 7. Do's and Don'ts

**Do**
- 每个控件要有可预期的结果：点它会发生什么，一眼能猜到。
- icon-only 控件必须带 `title` / `aria-label`。
- hover 才出现的操作**不改变布局**（绝对定位，不撑开行）。
- 能用一句话说清的动作就别起术语（"交给 toto 的文件"）。
- 正常状态不刷存在感（连上了就隐藏状态条）。

**Don't**
- 不要放「点了没反应」的按钮（之前的 ☰ 在 700 宽时没有任何作用）。
- 不要给 hover 加莫名其妙的红圈/底色。
- 不要一个功能给两个入口（设置：头部 ⚙️ 和侧栏各一个 → 只留头部 ⚙️）。
- 不要在首页显示「主页」面包屑。
- 不要把 key / 聊天内容回显到 UI 上。

## 8. Responsive Behavior

- 桌宠窗口 220×260（面板关闭时）；面板打开约 700 宽。
- `≤560px`：侧栏收起为覆盖层（208px），头部才出现 ☰（`#btn-rail`）；该按钮在宽屏隐藏（`display:none`）。
- 触控目标 ≥ 20px；主要按钮 32–36px 高。

## 9. Agent Prompt Guide

改 UI 之前：

1. 先读本文件，只用第 2 节的 token，**不新增颜色**。
2. 按第 7 节的 Do/Don't 自查。
3. 改完跑 `npm run check`。

快速参考：主色 `#cc785c` / 文字 `#141413` / 底 `#faf9f5` / 线 `#e6dfd8` / 次要 `#6c6a64` / 危险 `#b45545`。

## 10. 毛玻璃 & 明暗主题（v1.0.17）

- 面板 = **半透明 + 毛玻璃**：`background: rgba(250,249,245,.92)`（暗色 `rgba(27,26,24,.92)`）+ `backdrop-filter: blur(28px) saturate(1.7)`。
- **不要用 `setVibrancy`**：它给整个窗口（连桌宠那块）铺材质，会**把狗也框起来**；只保留 CSS backdrop-filter。
- 不透明度不能太低：.66 时亮桌面透上来，暗色主题的字会看不见 → **.92** 起。
- 内部表面（消息区 / 输入区 / 右侧竖栏）透明，侧栏半透明，别再把 `#faf9f5` 写死。
- **黑夜模式**：`@media (prefers-color-scheme: dark)` 跟随系统；暗色 token：底 `#1b1a18`、文字 `#f2efe9`、次级 `#d6d2c9`、线 `#3a3733`、主色 `#d99372`。
- 新组件必须同时在 `@media (prefers-color-scheme: dark)` 里给暗色样式（否则暗色下会白块）。

## 11. 对比度与无障碍（按 ui-ux-pro-max / Liquid Glass 校正）

- 正文对比必须 ≥ 4.5:1（WCAG AA）。
  - 浅色：text `#141413` 17.5 · body `#3d3d3a` 10.3 · muted `#6c6a64` 5.1 · quiet **`#6f6b64`** 5.0（原 `#8e8b82` 只有 3.2 → 已改）
  - 主色按钮白字 on **`#ad5a40`** = 4.87（原 `#cc785c` = 3.3 → 已改）；hover `#a9583e` 5.06
  - 暗色：text `#f2efe9` 15.2 · body `#d6d2c9` 11.5 · muted `#a09a8f` 6.2 · quiet `#8a857c` 4.7
- `@media (prefers-reduced-transparency: reduce)` → 回退不透明底 + 关 `backdrop-filter`（Liquid Glass 要求）。
- `prefers-reduced-motion: reduce` 时关动画、`focus-visible` 2px 主色描边。
- 已知偏差（产品取舍）：图标用 emoji 不用 SVG；13px 正文（桌面小面板）、点按目标 <44px。
