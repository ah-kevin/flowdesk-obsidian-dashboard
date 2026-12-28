# FlowDesk Dashboard Obsidian 插件

FlowDesk Dashboard 是一个 desktop-only 的 Obsidian 第三方插件，用来查看当前
TaskNotes 任务或 Work Case 的 FlowDesk snapshot。插件分别调用本机 FlowDesk-Plugin
安装目录或指定仓库中的 `bin/flowdesk-execution-snapshot` 与 `bin/flowdesk-work-case-snapshot`，
在 Obsidian 侧栏或独立主区域渲染 Task Dashboard 与只读 Case 恢复驾驶舱。

本项目走 GitHub Release、BRAT 或手动安装，不以提交 Obsidian 官方 Community
Directory 作为发布路径。

## 知识中心与原文依据

Web 工作台左侧的「知识中心」打开 `/knowledge`。Obsidian 命令面板选择「打开知识中心」或保留的「打开文档中心」。两端从当前库的 `Notes/Docs`、`Notes/Plans`、`Notes/Research` 及子目录读取 Markdown，按 `Notes/Projects` 中的项目组织资料。两端都可以从首页进入项目、查阅主题、检查待核对项，沿原文和笔记引用追溯依据。不要求额外数据库或模型服务。

- 项目归属优先读 `projects`，兼容 `project`。跨项目资料在各所属项目可见。没有归属时可按已解析的项目卡引用查找。同名卡有歧义时不猜。标签相同不构成引用。
- 主题导读是 Docs 内明确声明 `type: wiki-topic` 或 `wiki_topic: true` 的 Markdown。方案、调研和普通笔记保留原身份。没有导读时首页展示现有资料。笔记的 `summary` 为短摘要，`sources` 可用带标题的 Wiki 链接，`related` 指向延伸阅读。保留旧文时用 `supersedes`、`superseded_by` 说明替代关系与方向。
- 「历史」保留 Archive 目录、归档标记及已替代资料。它们默认不进入当前列表。草稿、核验记录和回看时间分别展示。「待核对」包括 `review_state: needs_review` 与 `review_reason`、无法解析的引用、引用历史依据和替代标记不一致等线索。没有提醒也不能证明业务已实施。浏览不会更新状态。

### Web 知识图谱

在 Web 知识中心左侧选择「知识图谱」，或直接打开 `/knowledge?view=graph`。项目空间和阅读页顶部的「图谱」分别打开项目组合和当前笔记的一层关系。Obsidian 中的同名按钮继续使用原生图谱。

| 视图 | 适合回答的问题 | 范围 |
| --- | --- | --- |
| 项目 | 一个产品由哪些工程组成，共用哪些规则？ | 项目卡、直接成员和所属资料。参考项目仅展示入口，不汇总其资料。 |
| 知识 | 这篇主题导读用了哪些依据？ | 在项目关系上增加已解析的来源、延伸阅读、替代关系和正文链接。 |
| 影响 | 修改一份依据后需要复查哪些资料？ | 从被引用的文档反查 `sources`。箭头指向依据。虚线仅为旁证线索，不沿它继续传播，也不推定内容过时。 |

按 `/` 搜索节点。画布优先标出项目、工程和主题，放大后可见更多普通资料。圆点和文字均可点选、拖动或双击聚焦。右栏优先展示引用依据和引用方，单章节直接点「预览」，多章节可展开选择。聚焦后可选一至三层或全部层级。「返回」恢复上一次探索视图，「全景」退出当前聚焦。浏览器前进、后退也支持切换探索步骤。

滚轮或双指缩放，拖动空白平移。画布获得焦点后也可用方向键、加减键和 `0` 操作。下方图例可切换节点类型，右上角「筛选」可包含历史资料、查看孤立节点和调整显示。拖动、缩放和筛选只调整当前视图，不单独增加浏览器历史记录。

拖动节点时，附近的关联节点会跟随并避让。松手后，仍然绷紧的连线会把节点拉回一点。按住 Shift 拖动或在节点详情中点「固定位置」可固定节点，在详情中点「取消固定」可让它重新参与联动。双指缩放结束后，剩下一指可以直接平移。系统开启减少动态效果后，节点跟随和画布惯性自动关闭。

当前页面按项目、视图和焦点分别保留手动布局。切换筛选后，已有节点尽量留在原位。全部结果落在屏幕外时会临时适配，取消筛选可以回到之前的视野。「筛选」里的「恢复初始位置」会清除当前视图中的固定和移动。打开原文后，用后退返回图谱可以继续阅读已展开的章节，资料有更新时重新核对原文。

项目卡正文中的普通链接可作为线索查看，不改变项目组合。红点按目标文档标记，同一文档可以有多条候选。没有明确目标的候选仍在「待核对」列表。影响和计数均受项目、层级与当前筛选影响。聚焦影响源并只看待核对资料时，空心路径节点保留引用链，不算待核对资料。复审报告缺失、无法访问或截断时以页面提示为准。复制指令不执行复审。图谱仅读取原知识目录、可用的本机复审报告和按需打开的原文，不额外扫描库、写入笔记或创建独立索引。

交互参考 [Obsidian Graph view](https://obsidian.md/help/plugins/graph) 与 [Quartz 的全局和局部图谱](https://quartz.jzhao.xyz/features/graph-view)。渲染选型比较了 [Sigma.js](https://www.sigmajs.org/)、[Cytoscape.js](https://js.cytoscape.org/)、[G6](https://g6.antv.antgroup.com/en/manual/further-reading/renderer)、[Force Graph](https://github.com/vasturiano/force-graph) 和 [D3 force](https://d3js.org/d3-force)。当前使用分层 Canvas 与按需启动的布局 Worker，离线可用。拖动只模拟邻近两层内最多 100 个节点，稳定后停止计算。手势期间优先复用画面，缩放结束后按显示比例重绘。

### 本项目与项目组合

打开知识中心的项目空间。项目卡声明直接工程后，切到「项目组合」即可查看本项目和这些工程的主题、资料及待核对。返回「本项目」恢复原范围。单一资料按路径、候选按原编号计一次。参考项目可单独打开，不参与汇总。组合视图不写回项目归属、候选、基线或会话。

在 Project 卡已有的 YAML 属性中按需设置以下字段。项目链接用准确文件名，卡片必须有效且未停用，不沿下一层继续展开。

```yaml
roles: [product]
components: ["[[Notes/Projects/API]]", "[[Notes/Projects/Web]]"]
reference_projects: ["[[Notes/Projects/Prototype]]"]
shared_rules: ["[[Notes/Projects/Workspace#交付约定]]"]
```

角色支持工作区 workspace、产品 product、工程 engineering，可兼任。共享规则入口定位到项目卡的 Constraints 或其中唯一子标题。点击打开当前来源，不代表 Agent 已读或采纳。缺卡、停用、名称歧义和无效引用以提示为准。旧卡无需迁移。

### 待核对与项目复审

有处理记录的候选可展开「处理进展」，查看已完成、剩余问题、下一步和简短依据。关联 Task 或 Case 只显示引用。部分修订仍计入待核对，复制指令只按原候选和项目范围定位，不附带处理文字。

Web 与 Obsidian 的主题导读列表显示来源跟踪情况。Web 阅读页可展开查看各组记录，Obsidian 可悬停查看。未声明 `sources` 和已声明但没有可用记录分别显示「未声明来源」和「跟踪状态未知」。未解析或外部来源也计入声明数。只有复审记录明确为 0 项覆盖时才显示「未跟踪」。声明数量不一致时需复核，数量相同也可能已更换来源。

「来源跟踪」按原复审范围显示登记时间、已登记数和来源总数。同一篇资料在不同组的记录各自保留。旧报告无跟踪字段时状态未知，缺口不会清零或推断为资料错误。计数只反映登记时的覆盖情况，不能证明当前版本仍然有效。展开、筛选和打开资料不会创建基线或核销候选。

FlowDesk 2.8 的知识维护任务在本机发布治理概况后，Web 和 Obsidian 的「待核对」各保留最近一期周维护和月度检查的项目状态、全库数量和处理建议。默认展示最新一期，展开可查看另一周期。两份报告都能按项目筛选，活动线索分别回看截至检查时的 7 天和 30 天。建议与正式候选分别展示，不重复计数。相同事实可以合并展示，各自编号、来源与复制入口保留。全库按资料路径去重，项目之间可能共享文档。概况缺失或异常时仍可查看原有候选。面板不启动扫描、不写资料。

Web 与 Obsidian 的知识中心共用同一套 Markdown 引用判断和计数。侧栏显示全库待核对总数，项目空间和筛选结果按同样规则缩小范围。打开「待核对」后可切换三类，展开文档行查看具体问题和出处。

| 分组 | 计入范围 |
|---|---|
| 知识复审 | 本机复审报告中可见的开放候选按编号计，加上显式标记 `review_state: needs_review` 的笔记 |
| 文档引用 | 已确认缺失的知识文档或章节、引用历史依据、依据指向自身、替代标记不一致。每篇只计一次，已归入手工复审的笔记在详情中同时显示引用问题 |
| 暂无法核实 | 仅有本机路径、同名或范围不明确的短链、块引用等待确认的笔记。保留原文入口，不计入主数字 |

全库共用资料只计一次，按项目查看时各关联项目均可见。普通 Case、Task、看板和会话链接超出四个知识目录，不用知识目录的缺失推断它们已经失效，不读取范围外文件。具名 HTML 锚点可关联标题、表格或列表。历史笔记、图集和项目卡本身不计入待核对文档。Obsidian 右侧保留原生链接提示供对照，浏览不会核销候选或改写笔记。

两端比较需要同一资料库、当前筛选条件、最新目录及同一本机报告。Web 点「刷新知识目录」，Obsidian 切回知识中心。远程与访客没有本机报告权限，目录不完整或报告不可读时查看页面提示。待核对为零只说明当前检查范围没有已确认的待办，项目归属等治理建议和正文中的业务正确性仍需另行复核。

候选附有影响信息时，两端显示线索来源、关联方式、涉及范围和处理建议。来源变化、链接和语义关联都需要回查，不能据此断定结论已过时。来源带有章节名时可按章节核对。项目卡仅供对照原卡，不作为知识文档修订。影响信息缺失或无法识别时仍可按原方式核对候选。

1. 在项目空间或「待核对」中按项目查看具体变化和证据。点文档或来源可回查对应原文，缺失的目标不猜同名替代。
2. 点击「复制核对指令」，把指令交给已获相应项目访问权的 Agent。指令用编号及编码后的项目范围查找本机候选，不复制笔记正文，默认只读。
3. 有明确授权时再由 Agent 修订原文、回读并记录处理结果。回到 Obsidian 知识中心或在 Web 端刷新目录查看最新报告。数字只反映当前库已记录的候选，不能据此判断全部知识是否有效。

首次可对 Agent 说「复审这个项目的 Wiki，先建立引用基线」。复审仅依已声明的来源和范围检测变化，不会自动改库。桌面和本机 Web 工作台从 `$FLOWDESK_STATE_HOME/wiki-review/<库标识>/report.json` 读取有界投影，默认根目录为 `~/.flowdesk`。局域网与访客不能访问复审报告。无报告、报告损坏或版本不兼容时原有结构提示仍可用。面板不会启动复审、调用模型或写入候选。

### Web 工作台

- 通过工作台原有作者配对访问。评审邀请不授予知识库访问权。专用只读目录接口扫描笔记以解析摘要、标题和关系，正文在打开笔记或展开依据时返回。已修改、移动或不可用的来源需要刷新目录后再查。链接限制在已收录的知识笔记，拒绝跟随符号链接，不执行原始 HTML，也不自动加载远程媒体。保留原有「文档中心」、图集与评审入口。
- 用 ⌘/Ctrl + K 搜索标题、别名、摘要、标签和项目。可复制笔记引用、在当前标签页加入快捷访问、固定右栏对照另一份资料。菜单和关联栏在窄屏下改为抽屉。该页面不会置顶、改写或标记回看。

### Obsidian 插件

- 进入知识中心时，如果右栏正在显示未固定的原生大纲，会临时显示「知识关联」。首页可搜索全部资料，项目空间显示项目卡和关联笔记。缺少可用的项目卡时只列该项目的资料。回到 Markdown 笔记后恢复原来的大纲标签。
- 其他右栏标签、已收起的侧栏和已固定的面板保持原样。若手动切换标签、固定资料或主动打开「知识关联」，插件不再替这次浏览恢复大纲。点行尾的关联按钮可以指定资料，保持「跟随中」时切换项目仍会更新关联内容。
- 正文沿用原生 Markdown。右栏可跳转章节、展开原文、查看引用方向及二层关联。
- 在知识中心顶部点击「图谱」打开 Obsidian 原生全库关系图。按钮位于搜索和查看关联之间，窄窗下只显示图标。已有图谱标签时优先复用，保留筛选内容。搜索框可见时可直接输入条件，例如 `path:"Notes/Docs" tag:#wiki-topic` 查看主题导读。筛选区已收起时可在图谱中展开。切回知识中心标签可继续浏览原页面。这个入口仅在 Obsidian 中提供。
- 首页保留样式和主题偏好，快捷键 0 回首页，1 / 2 / 3 / 4 进入资料库、按项目、收藏、待核对。置顶和已回看仍只维护对应属性，不会更新核验日期或清除核对提示。桌面索引依赖 Obsidian 的元数据缓存和链接解析，未就绪时会提示。此入口不启动 Web 服务，也不请求 TaskNotes。

## 2.0.14 更新

- 修复 Finder / Dock 启动的 Obsidian 读取 Task 或 Case 时报 Python `TypeError … GenericAlias` 的问题：这种方式启动的 Obsidian 只继承 `/usr/bin:/bin:/usr/sbin:/sbin`，Core 脚本的 `#!/usr/bin/env python3` 会落到系统 Python 3.9，而 Core 需要 3.14。现在 Dashboard 启动 snapshot 子进程前，会用你的登录 shell（`$SHELL -lc`，即终端里的 PATH）取一次 PATH 并缓存，把它放在原有 PATH 之前（去重保序）再传给子进程。
- 只影响 Task 与 Case 两个 snapshot 子进程；不新增设置项，不改系统配置、不改 Core。取不到时（`$SHELL` 缺失或不可执行、命令失败、约 3 秒超时、输出异常、Windows）原样沿用 Obsidian 自己的环境，行为与以前一致，不会阻塞视图。
- 环境变量 JSON（插件设置 `tasknotesEnv`）里显式写了 `PATH` 时以它为准，不再合并登录 shell 的 PATH。登录 shell PATH 每次插件加载只取一次，修改 `~/.zprofile` 等之后需要重载插件（或重启 Obsidian）才会生效。

## 2.0.13 更新

- 文档中心的工具栏与风格参考 archify 的 architecture 页重做：右上角是一个胶囊工具栏，含三个控件——明暗滑块开关、风格下拉菜单（色块 + 名称 + 箭头，菜单里每种风格带缩略图、一句说明与选中勾，`S` 仍可循环）、全屏按钮（对文档中心整页全屏，再点或 `Esc` 退出）。快捷键：`T` 切明暗、`S` 循环风格、`F` 全屏、`/` 搜索、`1` `2` `3` 切视角、`Esc` 清空。菜单支持方向键 / `Home` / `End` / `Esc` 与点击外部关闭。
- 明暗默认跟随 Obsidian：背景、卡片、文字、边框取 Obsidian 主题变量，背景与文档页一致，Obsidian 切换明暗时开关同步。手动切到与 Obsidian 相反的明暗后，改用各风格自己的固定色板（取自 archify 预设），选择会保存到插件设置的 `docHub.theme`；设置里没有该字段时仍然跟随 Obsidian。
- 四种风格只改形状与强调色，字体统一复用 Obsidian 主题字体（`--font-interface`）：信号流在底色之上叠加左上青、右上紫两处径向辉光，强调色为青色；蓝图叠加低对比网格线；编辑风格卡片透明、强调色为暖橙；经典不叠加任何背景图案。风格名称“编辑”改为“编辑风格”，风格 id 与已保存的设置不变。
- 时间 / 回看徽标与空状态提示的文字改用次要文字色，浅色主题下对比度更高。

## 2.0.12 更新

- 文档中心的悬停预览加防抖：鼠标在卡片上停留满 0.7 秒才弹出，快速划过不再触发；离开卡片会取消待触发的预览。

## 2.0.11 更新

- 修正 `manifest.json` 的插件描述：Dashboard 仍只读，文档中心的“置顶 / 已回看”会写文档 frontmatter。代码无其他改动。

## 2.0.10 更新

- 新增命令“打开文档中心”：在 Obsidian 内浏览 `Notes/Docs`、`Notes/Plans`、`Notes/Research` 顶层 Markdown 文档，实时读取 frontmatter，不依赖 Core 或 TaskNotes。
- 三个视角：最近（按文件修改时间分今天 / 7 天 / 30 天 / 更早）、按项目（`project` 与 `projects` 合并，多项目文档在每个项目下出现）、常驻（`pinned: true`）。支持类型筛选、搜索，`superseded` / `archived` 默认隐藏并可开关。
- 常驻视角：没有 `reviewed` 的文档显示“未回看”并排最前，其余按距上次回看最久排前；绿 < 7 天、黄 < 30 天、红 ≥ 30 天。置顶会刷新文件修改时间，所以回看状态只看 `reviewed`，不看修改时间。
- `T` 切换深浅主题，`S` 循环四种风格（经典 / 信号流 / 蓝图 / 编辑）；`/` 搜索，`1` `2` `3` 切视角，`Esc` 清空。选择保存在插件设置的 `docHub`。
- 卡片上的“置顶 / 取消置顶 / 已回看”会通过 Obsidian 的 `processFrontMatter` 写入该文档的 `pinned` / `reviewed`，正文不改。`processFrontMatter` 会重新序列化整段 frontmatter，其他键的值不变，但写法可能被规范化（例如行内 `tags: [a, b]` 变为块列表）。
- 悬停卡片可预览笔记；点击在内容标签页打开，Cmd/Ctrl 点击新开标签页。

## 2.0.9 更新

- 修复 Dashboard 只读清单复选框垂直位置偏高的问题：checkbox 继承正文的字体与行高，同时保留 14px 标记、8px 间距和多行缩进。

## 2.0.8 更新

- 修正正文与过程记录中复选框被列表基础样式覆盖、与文字重叠的问题；保留多行文字的统一缩进。
- 侧栏继续跟随当前 Task/Case，移除“放大阅读 / 回到侧栏”切换按钮。
- 新增命令“在主区域打开 Dashboard”，独立打开当前 Task/Case；侧栏保留，主区域固定阅读对象，两份视图独立保存展开、搜索与阅读位置。重复打开同一对象会显示已有主区域视图。
- 桌面可通过 Obsidian 原生标签页菜单弹出独立窗口，再使用系统全屏。移动端兼容暂缓，当前仍仅支持桌面。
- 本次只发布 Dashboard；Core 的行内列表修复另见独立 PR，不随本轮合并或发布。

## 2.0.7 更新

- “放大阅读 / 回到侧栏”切换整个 Task 或 Case 看板，保留阅读位置、展开状态和精选入口搜索；在主区域查看原文件时保留看板。
- 按面板实际宽度调整布局：宽屏使用主阅读区与辅助栏，中等宽度居中单列，窄侧栏保留紧凑顺序。宽阅读可选 14/16/18px 字号。
- 库外 Markdown 在 Obsidian 内只读打开，普通点击使用内容标签页，Cmd/Ctrl 点击新标签页；显示准确绝对路径，可刷新和查看完整源码，不复制到 vault、不保存原文件。
- 库外阅读支持不超过 2 MiB 的 UTF-8 Markdown。图片、嵌入、内部导航与 Obsidian Markdown 后处理器不运行；链接显示静态文本，复选框显示原文符号。系统打开原文件是独立的可选操作，仅报告请求提交结果。
- Core 的行内字符串列表修复保留在独立 PR，尚未合并发布。本次 Dashboard 不包含该修复；旧 Case 被漏掉的引用仍需后续更新 Core，Dashboard 不改写 Case 原文。

## 2.0.3 更新

- Core 来源可选择“跟随已安装 Core”或固定路径。自动模式的版本选择见下方运行依赖，已有固定配置保留。界面显示生成当前观测所用的版本和来源，路径无效时提供设置入口。
- Task 使用一张概览卡，任务说明连贯、验收标准合成只读清单；执行、验证、交付各一个结果入口，历史正文合成默认收起的过程记录，完整原文及顺序保留。
- Case 优先显示当前进展、进行中的任务、精选入口与最近三条进展；主按钮复制短继续工作卡，完整恢复数据保留。
- Task/Case 统一窄栏样式与时间格式，同一资源刷新保持折叠、滚动和焦点；资料页支持返回原 Task/Case。
- 有效设置保存后自动刷新，token 输入默认遮住。Dashboard 保持只读，不增加任务勾选写回。

## 2.0.2 更新

- Task API 原文读取改用桌面只读 HTTP，避免 renderer Origin 被 TaskNotes 拒绝；保留取消、重定向拒绝、身份核对与凭据脱敏。
- 配合 Core canonical Progress 投影修复，日志之后还有其他章节时也能呈现进展片段；日期不完整仍保留 unknown 并隐藏 Next。

## 2.0.1 更新

- Case 引用保留原始标题、路径、顺序和来源，明确展示缺失、歧义与不可用状态；仓库引用按准确 Case cwd 核对。
- Task 当前进展从 canonical Progress 的日期与来源核对最近片段；日期、生命周期或正文不完整时显示 unknown，不把历史 Next 当作当前动作。
- 完整保留 legacy Activity、Details、Steps、Implementation 与多轮记录，来源导航无法唯一定位时打开整张原文。

完整隔离测试与受控 Core 集成用于源码验收；真实 Obsidian 安装、布局与原文定位需由安装后的宿主验证。

## 运行依赖与安全边界

- 仅支持 Obsidian desktop，`manifest.json` 中 `isDesktopOnly` 固定为 `true`。
- 需要本机已安装 FlowDesk Core，或指定已有 FlowDesk-Plugin 仓库；所选目录须包含 Task 与 Work Case 两个独立 snapshot CLI。
- Task Dashboard 需要 TaskNotes HTTP API 可用；Case Dashboard 在 API 不可用时仍显示
  Work Case 主体，并把关联任务区明确标记为 unavailable。
- Task consumer 继续接受既有 task-centric schema 3/4；Case consumer 只接受
  `snapshot_schema_version=1`、`snapshot_model=work-case-centric` 与 producer protocol 1。
  两条路径都对 source identity fail-closed。
- Dashboard 是只读视图；只执行 snapshot 命令，不修改 TaskNotes、Work Case 或
  FlowDesk runtime 状态。
- “跟随已安装 Core”只选择稳定的 2.x 版本。优先保留当前工程的 Claude 专属安装。其余情况比较 `~/.claude/plugins/installed_plugins.json` 中的用户级安装和 `~/.codex/plugins/cache/flowdesk-marketplace/flow-desk/` 中通过检查的默认缓存，选择较新版本，同版优先 Claude。不会遍历其他账号。工程专属登记失效或适用安装有歧义时，请检查设置并指定固定路径。
- Task 和 Case 每次刷新时重新选取读取工具。设置与详情标明版本、来源和路径。“Codex 缓存候选”仅表示这个 Dashboard 选用的文件，无法据此判断运行中的 Codex 或 Claude 加载了哪个版本。
- 已配置的固定路径不会自动切换；需要自动跟随后，在设置中选择“跟随已安装 Core”。固定模式继续使用指定目录。
- `workingDirectory` 是任务 snapshot 的工程目录；已有设置保留，留空时使用所选 Core 路径。Case snapshot 的工作目录仍为 vault，工程位置以 Case 中的准确 cwd 为准。

## Web 工作台

在 Obsidian 的 FlowDesk Dashboard 设置里配置端口、局域网开关、Node 路径和自动启动。可在同一处启动、停止、重启或打开工作台。默认端口 `4327`，后台需要 Node.js 22 或更新版本。关闭局域网时监听 `127.0.0.1`。开启后使用单个 `0.0.0.0` 监听，本机和局域网共用端口，设置中列出可用的 IPv4 访问地址。

开启「作者配对」后，首次从一个浏览器访问工作台需要打开同一工作台地址的 `/pair`，输入配对密钥并点「开始匹配」。初始密钥为 `qwe123`，可在插件设置中修改，重启服务后生效。配对由浏览器记住，同一地址后续可直接打开工作台。已有访客评审链接继续按各自的授权访问。

从侧栏「外部评审」或文档、Case 的「发起外部评审」打开分享页。勾选资料、图集和附件，预览后生成评审链接。访客只能打开这次共享的只读版本并提交批注或结论，作者在外部评审页面查看回执、撤销链接或结束评审。发给 Agent 由作者在回执中手动确认。发布外部链接前需在 Obsidian 中将配对密钥改成自己的值并重启。有未结束的外部评审时，完整工作台继续要求作者配对。

可以在外部评审的历史轮次中将整轮评审移到废纸篓。移除会使访客链接失效。恢复后的轮次为已关闭状态，仍可查看原有回执。在废纸篓可永久删除单轮或清空全部轮次。确认后将删除评审快照和反馈，无法恢复。已投递的消息仍可在对应 Codex 会话查看。

Web 工作台打开后进入项目概览，项目名取自 `Notes/Projects` 里的 Project 文件名，省略 `.md`。项目切换菜单支持搜索，并在当前浏览器里记住上次打开的项目。关联项目默认取当前卡片正文里指向其他 Project 的链接，以及 `parent_project`。在卡片属性中填写 `related_projects` 链接列表后，概览按名单显示，并保留父项目。设为 `[]` 时只显示父项目。

侧栏「工作台」进入阶段视图，默认显示北京时间的本周及全部项目。可切换上周、自定义日期和阶段项目，筛选写入当前地址。阶段 Case 取创建日期和实际 Progress 日期，当前阶段也展示跨期的活跃或阻塞 Case。任务池显示当前待办，优先显示阶段内排期、到期或关联阶段 Case 的任务。阶段完成取 TaskNotes 的实际完成日期，本阶段取消单独标记。资料从这些 Case 和阶段相关任务的文档、图集链接归集。右上角刷新重读当前视图，切回标签页时也会检查是否达到刷新间隔。

阶段资料默认显示 6 项，支持搜索、类型筛选和查看全部。通过 Case 或任务行的资料数量按钮，可直接筛到对应资料。返回工作台时会恢复当前页面的资料筛选和滚动位置。

文档中心提供「最近」「按项目」「常驻」以及搜索和类型筛选，读取 `Notes/Docs`、`Notes/Plans` 和 `Notes/Research` 的顶层 Markdown，并从 `Attachments/archify` 收录图集。可直接打开图集总览、子页和关联文档。

Case 正文中的 `![[Tasks.base#Session关联任务]]` 会按该 Case 文件名查询 TaskNotes，并显示只读任务表。阅读器也可显示 Vault 普通图片附件，包括相对路径和 Obsidian 图片嵌入。外部评审继续按发布时明确选择的文档和附件展示快照。

在 Markdown 正文划选后，可以从「本次批注」删除单条、清空，或保存草稿到当前浏览器。刷新工作台时会保留本次尚在输入的批注或改文建议。发送面板按 Codex A（main）、B、C 列出 FlowDesk 已登记且经本机核实的会话。确认发送时，服务保存回执并交由 FlowDesk 向所选环境的会话投递。明确未送出时可以重新选择会话并投递原回执，或开始新批注。回执和投递状态保存在 `~/.flowdesk/workbench/review-data/<Vault 标识>/`。

首次启动工作台时，Dashboard 从 `main.js` 释放配套的前端、服务和依赖到 `~/.flowdesk/workbench/runtime/<内容摘要>/`。再次启动会逐文件校验并复用，普通加载插件时不解压。不同内容使用独立目录。插件保留旧目录，不会替换正在使用的文件。若提示缓存损坏，先停止使用该版本的工作台，仅移走提示中的摘要目录，再启动工作台。请保留旁边的 `review-data/`，其中有评审和配对数据。

本地开发先运行 `npm ci`，再运行 `npm run build`。工作台源码变化后重新构建，让 `main.js` 与 ZIP 里的 `workbench-runtime/` 保持一致。`npm run dev` 启动时会打包工作台，随后监听插件源码。`npm run test:workbench` 运行服务测试，`npm run release:verify` 还会在临时目录中仅安装三个插件文件，用本机回环地址实测启动、升级和缓存异常。

## 运行与效能

新报告可选记录已核实交付的知识使用情况。按项目筛选后可比较复用、遗漏、过时等各组的纠偏和返工情况，展开交付核对具体依据。未记录和证据不足分开显示，不从共同出现推断因果关系。旧报告仍可查看。展开已核实交付中的遗漏或过时样本，可用「复制影响核对指令」按报告和交付编号回查知识依据。复制不会启动分析或改写记录。

Web 工作台侧栏的「运行与效能」按需读取本机已生成的报告。首次使用可选「更新报告」生成带项目与日期的指令，复制到已具备效能复盘流程的 Codex 会话。保存后点「重读报告」。重读页面不会启动分析。单份报告可以按项目筛选，点击指标可回查计入的交付、问题、分母与原证据。发现误判时用「纠正记录」准备复核指令，只有用户发送并完成复核后才更新。

项目与时间取自报告。统计按交付目标去重，未核实的样本不进入正式指标。上期只选项目范围相同、天数相同且不重叠的历史报告。Hook 统计是本机全局观察，不能按所选项目归因。分析依赖来源覆盖，不代表个人绩效或 Agent 排名。

工作台与 Plugin 需使用同一实际 Vault 和本机状态目录（默认 `~/.flowdesk`）。`/api/effectiveness` 只允许本机作者按编号读取 `effectiveness/reports` 下的合规报告，活动报告和按月归档分别按生成时间排序，每页 100 份。仅在点击「查看归档」后读取可用月份，项目与上期比较限于选定范围和当前列表页。归档保留人工纠正和原始证据引用。不能经外部评审或局域网远程读取。页面不保存原始对话，不写 Vault。定时复盘由独立的 Codex 自动化调用 Plugin 流程，不需要 Dashboard 启动轮询服务。

「本机存储用量与清理预览」仅在主动展开或刷新时调用已解析的 Core 只读命令，统计本机状态目录中的文件逻辑字节、已核候选和需保留的记录。估算值与文件系统实际分配空间可能不同。页面不提供删除、日志修复或写回能力。Core 未安装、版本过旧、超时或读不到部分内容时，保留报告查看与手动更新。Obsidian 启动时使用已解析的 Core 路径，开发时可显式指定 FLOWDESK_PLUGIN_ROOT。只向同一台机器上的作者页面提供分组汇总。

## 共享 Dashboard UI

Core 的 Task / Case Progress 写入北京时间 `YYYY-MM-DD HH:mm`，Dashboard 保留原有日期展示样式。共享解析器仅补充识别 `flowdesk.progress-time/1` 隐藏元数据，沿原始时刻精确排序；显示与原始时刻不匹配时保留 unknown。内部元数据不出现在正文展示中，普通清单、代码和源文件保持原样。

packages/dashboard-ui 是 Dashboard-owned 的只读展示包，供 Obsidian 与 Codex 会话面板消费；原 src 入口保留兼容导出。纯模型可在 Node 使用，浏览器组件使用标准 DOM，宿主注入 Markdown、主题和资料导航。Obsidian 保留原导航；Codex 概览优先，资料先支持查看与复制引用。

`renderMemoryPanel(container, data, actions)` 可在两种宿主中渲染会话上下文、长期记忆目录与单项正文。宿主提供只读投影、单项读取、返回与剪贴板入口；共享组件负责搜索、加载状态展示和复制文本。Codex 侧点标题可同时展开多条正文，点「详情」仍可看完整来源、状态和修改指令。策略筛选随当前记忆范围变化。宿主传入 `readInline` 时启用行内预览，退出目录时调用渲染器返回的清理函数，避免旧请求覆盖新目录。

Codex 侧的 `renderAssociationOverview` 使用宿主已提供的可信数据，标题跳转由宿主管理。Case 通过 `fullSections` 和逐条 `canPreviewTask` 渲染窄栏阅读视图。Task 通过 `panelModel` 按已核实的任务状态组织阅读顺序。Obsidian 仍使用原入口。上下文跨来源列出待核对条目，长期记忆分个人和项目，搜索仅匹配目录。可在同一会话和数据范围内传递 `viewState` 保留筛选和折叠状态，身份变化时清空。

窄栏概览将阻塞与待确认事项放在任务前。当前进展与下一步仅来自可核实的当前记录。概览进度环和 Case 详情进度条只统计已结束任务，数据不完整或过期时隐藏比例。Case 详情直接展示当前进展和下一步，短目标、决定、完成条件和少量资料默认展开。Task 的短验收和说明同样直接显示。过期提醒保留在详情中供对照。上下文与记忆共用「读取状态说明」，正文返回、读包确认和实际采用分别判断，状态筛选与预览都不改写记忆。

npm run build 同时生成共享包模型、浏览器 runtime、声明和 SHA-256 元数据。node scripts/package-dashboard-ui.mjs 生成本机候选 tarball、校验文件及 dashboard-ui-lock.json；状态 source-candidate 不表示已经发布。FlowDesk-Plugin 固定这份归档及每项运行资产摘要，构建时校验实际消费的内容。

## TaskNotes 鉴权配置

在插件设置的 **TaskNotes token** 输入框中填写凭证，默认遮住。其他环境变量可在高级设置的 **TaskNotes 环境变量（JSON）** 中配置，例如：

```json
{
  "TASKNOTES_API_TOKEN": "your-token"
}
```

- JSON 必须是对象，环境变量值必须是字符串；无效内容会显示错误，并保留上次有效配置。
- JSON 逐项合并到现有进程环境，保留未配置的变量，同名变量按 JSON 更新。合并结果供
  Dashboard 子进程和请求使用，不修改 Obsidian 的全局环境。
- token 同时供 Task snapshot、Work Case snapshot 和完整 Task 原文 GET 使用，兼容 `TASKNOTES_AUTH_TOKEN`。
  三个入口都从合并后的环境读取凭证：先读取非空的 `TASKNOTES_API_TOKEN`，再读取
  `TASKNOTES_AUTH_TOKEN`。填写空字符串只清空对应变量。
- 留空或填写 `{}` 时使用进程环境；不读取 env 文件。有效设置保存后会自动刷新当前面板，原文读取也使用新配置。
- 可在 JSON 中配置 `TASKNOTES_API_URL`；单独填写的“TaskNotes API 地址”优先级更高。
- 设置保存在插件本地 `data.json` 中。token 不进入 CLI 参数、复制命令或鉴权错误内容。

401 提示会区分“未配置 token”和“已发送 token 但服务拒绝鉴权”。

## GitHub Actions 发布

发布由 GitHub Actions 执行，本地不直接创建 GitHub Release。

CI 触发规则：

- Pull request：执行独立的发布生命周期测试，然后安装依赖、构建、类型检查、语法检查、release 校验和打包；只上传构建产物。
- Push 到 `main`：普通变更自动准备下一个 patch，完整构建校验通过后，将版本提交和 tag 原子推送，再发布 GitHub Release。PR 已显式升版时保留该版本，版本倒退或元数据错配拒绝发布。
- Push `v*` tag：兼容已有手动 tag 发布，不额外升版；tag 必须匹配 manifest 版本。
- 手动运行：在 `main` 上可恢复未完成的发布；已经生成的版本提交和 tag 被复用，不重复升 patch。其他分支只构建。

自动升版同步 `manifest.json`、根 `package.json`、`package-lock.json` 的两处根版本、`versions.json` 和共享 UI 的 `packages/dashboard-ui/package.json`，保留旧兼容映射。版本只在 CI checkout 中准备，构建失败不会推送版本或 tag。成功后用带 `Release-Source` 的版本提交识别重跑；过期 main 事件跳过；发布前重核 main，观察到推进即跳过该次发布，已有 tag 不会被移动。main 核对与 GitHub Release API 不在同一事务中；发布开始后的新 main 由后续串行运行发布新版，不回写或移动既有版本。

升版、打 tag 和上传 Release 在同一次运行中完成，不依赖 `GITHUB_TOKEN` 推送触发下一工作流，见 [GitHub 触发规则](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow)。Release 先以草稿上传完整资产，再公开；上传失败后的重跑沿原 tag 续传。

CI 的 `npm run test:release` 仅使用 Node、Git、Bash 和临时本地仓库，不需要私有 Core checkout 或跨仓库凭据；Dashboard 完整业务测试仍沿本地验证入口执行。

本地完整发布前检查需要真实 Core checkout（含已安装的 `mcp` 依赖）、Python 3 和支持
`--test-isolation=none` 的 Node（当前验证 Node 24）。可运行：

```bash
npm install
FLOWDESK_PLUGIN_ROOT="/path/to/flowdesk-plugin" \
FLOWDESK_TEST_PYTHON="/path/to/python3" npm run release:prepare
```

`release:prepare` 会依次执行：

- `npm run test:release`
- `npm run test:workbench`
- `npm test`
- `npm run build`
- `npm run typecheck`
- `npm run check:syntax`
- `npm run release:verify`
- `npm run release:package`

Release 必需文件：

- `main.js`
- `manifest.json`
- `styles.css`
- `versions.json`

脚本会生成 `release/flowdesk-dashboard-<version>/`，并在本机有 `zip` 命令时生成
`release/flowdesk-dashboard-<version>.zip`。GitHub Release 由 CI 上传上面的四个必需文件，
并同时上传 zip 方便手动安装，以及共享 UI tarball、SHA-256 和 lock 元数据供 Core 固定消费。

日常发布只需合并到 `main`，无需手动升 patch 或打 tag。手动 tag 入口只保留兼容用途；人工准备 minor/major 时，需要先同步下列版本元数据。

版本要求：

- 根 `package.json`、`manifest.json`、`package-lock.json` 的两处根版本和 `packages/dashboard-ui/package.json` 的 `version` 必须一致。
- `versions.json` 必须把当前版本映射到 `manifest.json` 的 `minAppVersion`。
- 本插件当前为本机工作站插件，不需要 npm publish。

## BRAT 安装/更新

适合已安装 BRAT 的用户：

1. 在 Obsidian 安装并启用 BRAT。
2. 执行 BRAT 的 `Add a beta plugin for testing` 命令。
3. 输入本仓库的 GitHub 地址，例如 `owner/flowdesk-obsidian-dashboard`。
4. BRAT 安装后，在 Obsidian 第三方插件列表里启用 **FlowDesk Dashboard**。

BRAT 更新依赖仓库中的 `manifest.json`、`main.js`、`styles.css` 和 `versions.json`。
如果使用 release 资产分发，保持 GitHub Release 的 tag 与 `manifest.json` 版本一致。

使用含内置工作台的新版本时，BRAT 安装的 `main.js`、`manifest.json` 和 `styles.css` 已足够。确保本机有 Node.js 22 或以上，无需另下 ZIP、复制旧运行目录或安装 npm 依赖。

更新后，若旧工作台仍在运行，先从原入口停止它。确认 Dashboard 已重新加载（必要时禁用后再启用插件），再在设置中启动 Web 工作台，刷新原浏览器页面。若提示端口被占用，请确认原服务已停止。其他程序占用时可换端口。原插件配置和配对设置继续使用。

## 手动安装

适合不使用 BRAT 的用户：

1. 从 GitHub Release 下载 `flowdesk-dashboard-<version>.zip`，或下载
   `main.js`、`manifest.json`、`styles.css`。
2. 在目标 vault 中创建插件目录：

   ```bash
   mkdir -p "$OBSIDIAN_VAULT/.obsidian/plugins/flowdesk-dashboard"
   ```

3. 把 release 文件放入该目录，至少包含：

   ```text
   .obsidian/plugins/flowdesk-dashboard/main.js
   .obsidian/plugins/flowdesk-dashboard/manifest.json
   .obsidian/plugins/flowdesk-dashboard/styles.css
   ```

4. 重启 Obsidian 或刷新第三方插件列表，启用 **FlowDesk Dashboard**。

## 开发 symlink 安装

本地开发时仍可把源码目录链接到 vault：

```bash
npm install
npm run build
ln -s "$(pwd)" \
  "$OBSIDIAN_VAULT/.obsidian/plugins/flowdesk-dashboard"
```

如果目标目录已存在，先确认它是否是旧 symlink 或旧 release 安装目录，再自行清理。

## 使用

打开一个 `Tasks/*.md` 或 `TaskNotes/*.md` 任务文件后，执行命令面板里的
**FlowDesk Dashboard: Show dashboard for current TaskNotes task**，或点击左侧 ribbon
里的 dashboard 图标。插件会打开右侧面板并显示只读 dashboard。

Dashboard 已打开时，切换到 frontmatter `type: work-case` 或 legacy `type: session`
文件会自动进入 Case 恢复驾驶舱；明确打开的 archived Case 仍完整显示并标记“已归档”。
其他 Markdown 文件继续显示非 FlowDesk 提示。Case 内容由独立 producer 解析，Dashboard
不从散文猜测任务或 Current 字段。新版 Core 可兼容旧的粗体标签加全角空格，并在阅读区提示格式异常。旧 Core 返回正文但未识别字段时，也会提示核对案卷原文。查看不会改写案卷。

Case 任务区使用同一案卷内明确的直接父任务链接分组。没有关系数据、缺父或成环时保留可读的独立行。已结束的子项可在父项下展开，仍有在办子项的父项保持可见。进度统计继续按任务卡计算，不从分组推断整体交付。

文档中心的图集卡片、子页标签，以及 Markdown 阅读视图中指向库内 `Attachments/archify/`
展示版 HTML 的普通单击，都会在 Obsidian 弹窗中预览。页面在独立沙箱中运行，可以使用
图表自身的缩放和动效。visual-doc 集合在弹窗里保留原页面的样式，在页面内切换标签、阅读模式和主题。
预览直接展开内嵌子页，可解压的内容即使摘要不匹配也能打开。
点「用默认浏览器打开」可查看原始 HTML，关闭弹窗即可返回原文。

## Task-centric snapshot v3/v4 展示语义

侧栏使用行动优先的单列控制台，默认按以下顺序显示：

1. 唯一的当前任务标题、可选 Parent 返回入口、状态标签以及“复制 CLI”“刷新”；
2. snapshot 观察可信度、来源匹配和当前 task 合同状态；
3. 一条首要状态或诊断，优先说明发生了什么、为什么、怎么修和短位置；
4. Parent task 的 direct children 紧凑行，整行点击打开 child；Leaf 不显示空 children 区域；
5. 任务详情：目标、背景、范围、执行清单、静态验收与执行/验证/交付结果使用轻量章节；进度日志默认最近 3 条摘录，完整历史按需展开。机器诊断按需查看。

打开任一 TaskNotes task 都只解释该 task。Parent 上下文只提供返回入口，children 只展示
direct summaries，不从 parent 拼接当前 task 合同。Parent 自己仍持有并展示自己的合同；Leaf
只展示自身合同，并通过标题上方的 Parent 链接返回父任务。

任务标题、Parent 链接、child 整行与诊断标题承担导航，不再额外显示“打开任务”或“打开诊断
位置”按钮。机器错误码、完整 task path、字段路径、原始 expected 等信息只出现在完整技术
详情中；默认诊断摘要保留原因、建议修法和 producer 提供的 section/line。

Dashboard 不自行推断 task 状态、证据有效性或完成顺序。`rollup`、children counts、
`trusted_done`、diagnostics 和 next actions 都直接来自同一份 producer JSON。

## 完整正文与只读边界

snapshot 的普通 Requirements/Scenarios 可能未结构化；投影条目为空不代表正文没有需求。
Dashboard 保留独立的 TaskNotes GET 完整 `details` 读取与来源核对，不因精简界面截断或去重原文。
Task 的概览、任务详情、进度历史和技术信息按大分组组织；卡内章节保持轻量行，正文列表只保留标记所需缩进。
设置页采用平面分隔行；Case 主体保持，标题左对齐、技术详情有独立容器。
日常界面不重复展示 API 全文和逐节原文按钮；点击任务标题可打开原文件，技术信息按需查看。
成功空字符串按空正文处理；缺身份、身份不匹配、错误 envelope 或非字符串正文会拒绝读取，
失败不会伪装为空任务。

完整读取保留准确 Task、独立 API 读取时间和 snapshot 时间。两次读取不能证明同轮一致；
可比片段变化会将展示中的 snapshot 标为 stale 并提示刷新，不改变原生 Task status、验收或
观察健康。切换 Task、刷新、关闭面板会取消旧原文请求，晚响应不会落到另一张 Task。

结果章节默认收起，展开查看最近一轮摘录；全部原记录及其他过程资料保留。进度日志的完整
历史首次展开渲染 12 条，再点击“加载更早记录”追加下一批；阅读区最高 520px，支持平滑开合
及减少动态效果设置。展开时显示已加载/总条数；未加载部分仍在原始数据中，不据此推断遗漏。
刷新保留已加载批次和阅读位置。切换 Task/Case 会清空旧快照、取消后续渲染并卸载 Markdown
组件；最多缓存 20 个资源的阅读选择，不缓存旧 DOM。已进入原生 MarkdownRenderer 的调用
需等待返回，旧结果忽略。

原文定位能力仍核对准确Task API身份、完整details唯一匹配与当前片段，再映射frontmatter偏移；
同时检查当前编辑器正文。BOM/CRLF、重复heading、旧内容、缺来源或歧义不会产生猜测行号，
无法确认时明确打开整张Task。Case来源行使用vault-file空间并检查当前片段；实际Obsidian定位仍需UI验收。

Dashboard 已退出主动人工 review：没有复核 Modal、reviewed 标签 PATCH 或记录 append。
已有 reviewed tags、Review Record 和历史记录继续可读。正文 checkbox 只表示“原文勾选”，
不推出测试、质量或验收通过；已移除 REQ/SCN、证据比例仪表。

“更多”提供交接上下文及完整恢复资料；“查看全部进展”和引用缺口使用 Obsidian 原生弹窗。
精选入口逐行标明类型和打开方式；明确点击已核对的本机 Markdown 才提交一次既有 Obsidian
打开请求，失败即时反馈。“编辑入口”打开准确 Case 原文件的编辑模式，由用户维护属性，
不自动写回 Task/Case，也不执行交接上下文中的任务。

## 任务上下文与刷新

- 面板首次打开或 Obsidian 恢复布局时，由当前 Dashboard 视图实例在 workspace layout ready
  后同步活动文件，不依赖插件级临时查找视图，也不需要再次切换文件。
- 当前文件不是 `Tasks/*.md` 或 `TaskNotes/*.md` 时，面板进入醒目的不可用状态，并立即清空上一任务的 dashboard。
- 当前 task、可选 parent 或 snapshot 中的 direct child 文件发生变化时，面板会在 500ms 内
  合并连续保存并自动刷新。
- 自动刷新和手动刷新都保留同一 task 的摘要/完整详情展开选择；切换到另一 task 时重置为
  “摘要展开、完整详情关闭”。
- 顶部唯一的“复制 CLI”会复制以当前 task path 为首个 positional 参数、带绝对可执行文件
  路径的完整 `--format dashboard` 命令；不使用 `--parent` 或 root 假设。

对 snapshot schema 3：

- 必须同时存在 `snapshot_model=task-centric`；model marker 缺失或不匹配时显示明确错误，
  不把缺失字段渲染成健康零值。
- 只有 schema/model 握手通过，且 `observation.health=healthy`、current task 与 children 为
  `observed`、parent 为 `observed` 或 `not_applicable`、TaskNotes API 为 `ok`、source identity
  匹配且数据不是 stale 时，才显示为可信观测。
- observation 非 healthy 时明确显示“观测不可信，无法判断任务是否正常”，不会把不完整数据
  渲染为健康成功。
- diagnostic 默认显示人类可读的原因、建议修法与短位置；点击诊断标题可打开 root 或具体
  child 的对应 heading。`task_id`、path、预期形态等机器字段位于完整技术详情中。
- 同一任务刷新失败时可继续查看上次成功 snapshot，但顶部标记“旧数据”并显示失败原因；
  切换任务或切到非 TaskNotes 文件会立即清空旧 snapshot。
- 请求与返回的任务路径不一致时，拒绝展示并列出两条路径。若 Core 保留请求路径但明确报告当前 Task 身份冲突，清空旧快照并提示冲突。
- schema 缺失或不为 3 时返回 `unsupported_snapshot_schema`；model marker 缺失或不匹配时
  返回 `unsupported_snapshot_model`。两者都不提供旧版降级展示。

复制入口等价于：

```bash
/path/to/flowdesk-plugin/bin/flowdesk-execution-snapshot \
  "Tasks/Current Task.md" \
  --working-directory "/path/to/flowdesk-plugin" \
  --format dashboard
```

## 源码测试与验收边界

`npm test` 使用唯一 `tests/run-tests.mjs` runner（支持 `--test-isolation=none` 的 node:test 无子进程隔离模式，
当前已验证 Node 24）。runner 将 HOME/vault/state/tmp/auth/API 替换为临时 owned 环境，
复用 Core 的 Node/Python cooperative guard，只允许精确 Node/esbuild/两条 producer argv/cwd
及当前测试实际创建的 loopback 端口；真实 open、Obsidian、codex、claude、queue 与业务
TaskNotes 地址被拒绝。guard 违规会令测试失败；不声称这是 native syscall 安全沙箱。

真实 producer、writer 和 guard 使用同一个 canonical Core root：显式 `FLOWDESK_PLUGIN_ROOT`
优先，未配置时仅查找仓库相邻的 `flowdesk-plugin`（同级或上一级目录中的同级 checkout）。
显式配置无效或缺源码/依赖时明确失败，不访问安装 cache 或用户 API，不跳过真实集成。
Python 由 `FLOWDESK_TEST_PYTHON` 或当前 PATH 的 `python3` 选择，owned launcher 保留所选
解释器路径与 venv prefix；不继承宿主凭据、PYTHONPATH 或 NODE_OPTIONS。

公开 GitHub CI 使用 Node 22，执行发布生命周期测试、Web 工作台测试和构建打包检查，
不读取私有 Core、不运行完整测试。完整隔离 suite 与 Core 联调在本地 `release:prepare` 执行，
CI 构建成功不能作为完整测试通过或真实 Obsidian 验收的证据。默认 suite 已无 live Task 探针。
受控 HTTP→真实 producer→compiled Dashboard 的 host/DOM double 只证明 consumer 合同；
构建产物不意味着插件已安装，真实 Obsidian 布局/安装/精确原文定位和宿主接续须另验收。

## 导航与恢复（Task 3 源码能力）

Task记录、诊断、完整API原文与Case正文/关联列表使用同一来源和路径边界。公开vault解析确认的已有笔记（含普通目录/相对路径）优先保留原语义。wiki与Markdown来源按实际链接逐条核对，代码/转义文本不产生豁免；无法唯一核对显示缺口。仓库相对引用只使用准确Case cwd。Task通过API原生contexts与Case路径的
context标识核对唯一关联，再由真实Case producer确认Task关联与cwd。缺关联、多Case、
缺checkout/文件或API不完整会显示缺口并提供原引用复制，不按进程cwd、标题或第一个Case猜。
正文的repository链接也会拦截，避免误交给vault创建同名笔记；普通网页链接保留网页语义。

仓库文件导航提供准确原文件路径和“Open file from outside the vault…”手工步骤。
macOS用户明确点击“在Obsidian打开文档”后，通过已接的生产适配器校验本机.md与固定应用，
按公开非shell argv向指定Obsidian提交请求。成功只显示“打开请求已提交”；失败/超时结果
未知，不自动重试，保留复制路径。组合路线仍待实机验证，accepted不证明准确打开/保存。
Windows/Linux不猜自动参数。真实打开方、tab影响、原位保存和无vault副本
仍须单独UI验收，不通过file URL默认应用、私有API或系统关联改变代替。

Case显式读取Core `--resume-bundle`，默认schema1保持兼容。仅在CLI精确拒绝该opt-in参数时，
做一次默认只读调用并明确显示恢复投影不可用；其他失败不走此分支。bundle的source、准确
Task状态/goal/result/blocker/next、resume_sources、resume_missing和operation refs原值保留。
歧义候选、字节截断、omitted_count、401和partial均可见；操作refs只表示引用，不证明完成。

Core不投影Context/Summary全文，因此Case全文独立使用vault.cachedRead，保留全部
正文和Goal/Current/Context/Summary来源，标单独读取时间，不能证明与snapshot同轮一致。
Dashboard不再单独渲染“完整Case原文”区块（Obsidian可直接打开Case）；该读取结果仅作为数据
供恢复摘要和其他载体使用，snapshot失败时仍可读取。旧请求和取消响应仍受selection/controller/generation门禁，
原有500ms关联事件合并刷新保持。读取时间只标本地观测，原来源时间只使用已有timestamp。

恢复摘要包含Case决策及来源；继续工作复制包含当前观测的准确Task ID/原状态/结果/Next、cwd/branch、缺口与来源，并要求显式选择，不自动全部执行。

“复制恢复摘要”“复制继续工作步骤”“复制原会话标识与查看步骤”都只读，不发消息、queue、
启动或接管宿主。Case的sessions引用与原生agent_session_id/device历史指针分别保留；没有
已验证的公开自动历史入口就提供准确标识及步骤。Task无Case时可复制准确Task引用给既有
work入口，不强建Case或伪造bundle。换载体先保存并回读进展、正常停止旧执行及已知后台
工作；释放未知只读或回原owner，多个未完Task需明确选择，不能自动全部开始。

本块仍是源码/controlled integration交付；新构建不意味着已安装，真实UI/外部文件打开与
跨宿主执行接续另验收。本轮不新增controller、broker或宿主控制桥。
