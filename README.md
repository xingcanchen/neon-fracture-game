<h1 align="center">霓虹裂土 · NEON FRACTURE</h1>

<p align="center">
  原创赛博朋克北美大战略 · 开发中 v0.10 · 免费 · Windows 单机
</p>

<p align="center">
  <a href="https://github.com/xingcanchen/neon-fracture-game/releases/latest"><b>下载 Windows 版</b></a>
</p>

| | |
|---|---|
| ![开始界面](docs/screenshots/title.jpg) | ![发展模式的霓虹夜景地图](docs/screenshots/development.jpg) |
| ![划线指挥：前线和进攻线](docs/screenshots/front.jpg) | ![关于本作](docs/screenshots/about.jpg) |

> 游戏只有中文。English summary at the bottom.

> **这是开发中的 v0.10 版本，还没做完。** 征服模式没有胜利条件和结局；战役只有第 1 关「底特律防线」；游戏没有音乐和音效。

## 这是什么

以 2071 年分裂成 12 个势力的北美为舞台的大战略游戏。地图有 221 个省（美国本土、加拿大南部、墨西哥），可暂停的即时制：造建筑、研究科技、用工业值造兵，在地图上指挥军团行军、打仗、占领，和别的势力结盟、宣战、谈和。世界观、势力和人物都是原创的。

## 能玩什么

- **征服模式**：剧本「重铸之年」，2071 年 3 月 1 日开局。12 个势力全部可选：合众国执政府、五大湖工团、卡斯卡迪亚共和国、加利福尼亚宪章区、孤星共和国、科罗拉多水权联盟、墨西哥合众国、加拿大联邦、魁北克共和国、大平原信托区、海湾联合体、珊瑚港；也可以选观战模式，让 AI 自己打。难度三档（简单、普通、困难），主要调 AI 的强弱，简单难度另给玩家 600 信用点。
- **战役模式**：第 1 关「底特律防线」。扮演五大湖工团挡住执政府的进攻：守住底特律和芝加哥到第 180 天，或者夺回托莱多，就赢；丢了底特律就输。带 5 步新手教学。
- **时间**：一次推进一天，5 档速度，随时暂停。
- **经济**：信用点、电力、水、工业值、算力、稳定度；12 种建筑。建筑越多的省份发展度越高，地图的「发展」模式里会亮起霓虹夜景。
- **科研**：5 个分支，共 40 项科技。
- **军事**：9 个兵种。军团在省份之间行军、交战、占领。可以让几支军团守一条前线、自动分到边境各省，再画一条进攻线让它们一省一省往前打（划线指挥）。
- **外交**：宣战，互助条约、互不侵犯、军事通行权，同盟有期限；送礼、国际公关、出钱拉临时同盟。盟友会被请来参战，打输的一方会求和，或者投降割地。
- **企业和网络战**：6 家巨型企业、7 份合同，4 种网络行动。
- **国策和事件**：60 个局内国策（每局重新开始），26 个事件。
- **指挥部**：打仗攒战功，跨局保留，用来招募和升级 8 位将领、买 12 个局外国策。
- **存档**：随时存、随时读，F5 快速存档，每月 1 日自动存档。

战役里没有国策、外交和企业，这几样要在征服模式里玩。

## 还没做完和已知问题

- 征服模式没有胜利条件、结局画面和结束年份。打到最后只会遇到投降（割地后可以继续玩）或灭亡（可以继续观战）。
- 战役只有第 1 关，开始界面的「第 2 关」按钮显示“制作中”。
- 游戏没有音乐和音效。
- 义体诊所、兵营这两种建筑建了没有实际效果；科技「排异抑制剂」「神经稳定疗法」写的“神经过载风险 −25%”也没有作用，这套机制还没做。
- 没有海军和独立的空军；没有战斗详情面板、消息记录和设置面板，消息只在右下角弹出几秒。
- 宣战、和谈、参战请求、国内事件会弹窗并自动暂停，高速时会经常停下。可以在外交面板顶部关掉某一类弹窗。
- F9 会打开调试用的「未来预览」滑块（临时调高全图发展度看灯光变化），不是玩法。
- 游戏没有数字签名，第一次运行时 Windows 可能拦一下（见下文）。
- 以后的版本不保证能读这一版的存档。

## 下载和运行

到 [Releases](https://github.com/xingcanchen/neon-fracture-game/releases/latest) 下载：

| 文件 | 说明 |
|---|---|
| `NeonFracture-0.10.0-win.zip` | 完整游戏，约 138 MB，解压后约 334 MB |

1. 把压缩包整个解压（右键 → 全部解压缩），不要在压缩包里直接双击。
2. 打开解压出来的“霓虹裂土”文件夹，双击 `NeonFracture.exe`，不用安装。游戏没有数字签名，第一次打开时 Windows 可能提示“Windows 已保护你的电脑”：点“更多信息”，再点“仍要运行”。
3. 需要 64 位的 Windows 10 或更新的系统。没有 Mac、Linux、手机版。

## 操作

| 做什么 | 怎么操作 |
|---|---|
| 暂停 / 继续 | 空格 |
| 调速度 | 1–5 |
| 选中省份 | 左键点省份 |
| 选中军团 | 左键点军团图标，Shift 多选；左键拖框选中框里的己方军团（Shift 追加）；Ctrl+A 选中全部军团 |
| 行军 | 选中军团后右键点目标省份，自动寻路；交战中右键相邻的己方省份可以撤出战斗 |
| 移动和缩放地图 | 右键或中键拖动，滚轮缩放 |
| 地图模式 | Q 政治、W 地形、E 行政区、R 发展（夜景）、F 外交 |
| 打开面板 | T 科技、P 生产、N 国策、D 外交、C 企业、G 军团列表 |
| 划线指挥 | 选中军团，在军团面板底部选一个邻国、点「建立前线」；点「画进攻线」，按住左键从己方边境拖进敌方；最后点「开始进攻」 |
| 存档 | F5 快速存档；工具栏「存档」新建、覆盖、读取 |
| 关闭面板、取消选择 | Esc |
| 全屏 | F11 |

## 存档

存档在 `%APPDATA%\NeonFracture` 文件夹里，战功和难度设置也存在这里。在资源管理器地址栏输入 `%APPDATA%\NeonFracture` 回车就能打开。删掉或挪动游戏文件夹不影响存档。

## 分工和素材来源

- **制作人（作者本人）**：发起项目，定下原创世界观、只做北美、战役和征服两种模式；试玩至少 4 轮挑问题；提出工业值造兵、兵力归零解散、划线指挥、将领和局外国策、立绘、难度选择、12 国全开、外交事件弹窗确认、拖框选军团、按兵种区分的军团图标、花钱外交、临时同盟等设计；在 AI 给的方案里拍板。没有写代码，也没有画图。
- **Claude Code（Anthropic Claude Opus 5.5）**：可行性评估、设计文档、世界观和游戏名、地图生成脚本、全部代码和测试、出图提示词、应用图标（用代码画）。
- **Codex（OpenAI）**：用内置图像生成出了 36 张图（国旗 12、兵种 9、将领 8、地区图 7）。
- **本机 Krea2 模型**：另外 5 张地区图。
- **地图**：Natural Earth 公共领域地理数据（Made with Natural Earth），由脚本切成 221 个省。
- **字体**：Rajdhani、Share Tech Mono（SIL Open Font License 1.1）。版权行和许可全文见 [OFL.txt](OFL.txt)。

## 关于这个仓库

仓库里是游戏的完整源代码和素材：`src/`（模拟核心 `src/sim/`、地图渲染 `src/render/`、界面 `src/ui/`，用 TypeScript、React、PixiJS 写成）、`data/`（数值表和剧本、事件、国策等数据）、`public/`（地图和 AI 生成的图片）、`electron/`（桌面版外壳和图标）、`test/`（测试）、`tools/map/`（从 Natural Earth 原始数据生成地图的脚本）、`tools/sim/`（无界面 AI 对战统计）。不含开发过程中的内部文档和出图脚本，代码注释里提到的 GDD 是没有放进来的设计文档。

- 代码和 `data/` 里的数值表、文字数据以 [MIT 许可](LICENSE) 发布。AI 生成的图片、应用图标和截图不在许可范围内；字体按 [OFL](OFL.txt)；地图数据来自 Natural Earth，属于公共领域。
- 游戏里打包的开源库（React、PixiJS 等）的版权声明和许可原文见 [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt)，下载包里也附了这个文件。
- 用到的库：React、PixiJS；字体包 @fontsource/rajdhani、@fontsource/share-tech-mono；桌面版外壳是 Electron 38。

### 从源码构建

需要 Node.js 22.12 或更新的版本。

```bash
npm ci
npm run dev        # 开发模式，然后用浏览器打开 http://localhost:5273
npm test           # 跑测试
npm run build      # 类型检查，构建网页版到 dist/
npm run pack       # 出 Windows 免安装版，输出到 release/win-unpacked/
```

`npm run pack` 和 `npm run app` 要用 Electron 本体，它由 electron 包的安装脚本联网下载。较新的 npm（例如 11.20）默认不运行依赖包的安装脚本，安装时会提示 install scripts；这时按提示允许 electron 的安装脚本，再装一次。

开发模式的存档存在浏览器里，和桌面版的存档不通用。

## English

NEON FRACTURE (霓虹裂土) is an original cyberpunk grand-strategy game set in a North America split into 12 factions in 2071: 221 provinces across the contiguous United States, southern Canada and Mexico, played in pausable real time. You build, research, turn industry into armies, move and fight with armies on the map, and make alliances, war and peace. All 12 factions are playable, plus an AI-only observer mode and a campaign stage.

This is version 0.10 and still in development: the conquest mode has no victory condition or ending yet, the campaign has only its first stage, "The Detroit Line", and the game has no music or sound. The game text is Chinese only. Windows 64-bit: download `NeonFracture-0.10.0-win.zip` from [Releases](https://github.com/xingcanchen/neon-fracture-game/releases/latest), unzip it and run `NeonFracture.exe` in the 霓虹裂土 folder. Saves are kept in `%APPDATA%\NeonFracture`.

Who made what: the author, as producer, started the project, set the original world, the North-America-only scope and the campaign and conquest modes, playtested at least four rounds, proposed designs such as industry-based unit production, armies disbanding at zero strength, front lines and attack lines, generals and the out-of-game doctrine tree, portraits, difficulty levels, all 12 factions playable, pop-ups that ask the player to confirm diplomatic events, box selection of armies, army icons by unit type, buying goodwill with money and temporary alliances, and made the calls among the options the AI offered; the author wrote no code and drew no art. Claude Code (Anthropic Claude Opus 5.5) did the feasibility study, the design document, the world and the title, the map scripts, all code and tests, the image prompts and the app icon (drawn in code). OpenAI Codex made 36 images with its built-in image generation (12 flags, 9 units, 8 generals, 7 region pictures); a local Krea2 model made 5 more region pictures. Map data: Natural Earth, public domain (Made with Natural Earth). Fonts: Rajdhani and Share Tech Mono under the SIL Open Font License 1.1 (see [OFL.txt](OFL.txt)). The source code and the data tables in data/ are MIT-licensed; the AI-generated images, the app icon and the screenshots are not. Licenses of the bundled open-source libraries: see [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt).
