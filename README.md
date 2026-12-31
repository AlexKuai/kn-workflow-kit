# KN Workflow Kit

[![CI](https://github.com/AlexKuai/kn-workflow-kit/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/AlexKuai/kn-workflow-kit/actions/workflows/ci.yml)
[![Codex Compatibility](https://github.com/AlexKuai/kn-workflow-kit/actions/workflows/codex-compatibility.yml/badge.svg?branch=main)](https://github.com/AlexKuai/kn-workflow-kit/actions/workflows/codex-compatibility.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-339933.svg)](https://nodejs.org/)

在 Codex 中探索需求、规划、独立评审、实现、复审。一次发一条命令，跟着回执中带 ⭐ 的选项走，也可以选同一列表里的其他命令。

**[完整中文用户手册](.agents/kn/用户手册.md)** 随技能包分发。可直接查阅[命令和参数](.agents/kn/用户手册.md#7-十一条命令)、[状态表](.agents/kn/用户手册.md#8-命令状态与门禁)、[中断恢复](.agents/kn/用户手册.md#15-中断与异常恢复)和[完整案例](.agents/kn/用户手册.md#18-完整实战案例)。

## 快速安装（推荐）

**首次安装和升级使用相同的命令。** 需要 Node.js 24.0.0 或更高版本、npm 和支持本地插件及 `app-server` 的 Codex CLI。安装一次供当前用户的多个项目使用。升级前先完成或暂停任务，保留项目的 `.kn`。首次安装前检查 `kn` 是否已被其他工具占用，有冲突请用单文件版。

**切换 Node.js 版本后**　用 `node --version` 确认当前终端满足要求。使用 nvm 等工具时，全局命令所在目录可能变化。用 `codex --version` 和 `kn --version` 核对，按需重新安装 Codex CLI 和 KN。保留原 `CODEX_HOME` 和项目 `.kn`，任务无需迁移。

**从源码构建**　在最新 `main` 源码根目录打开终端，逐行执行。任一步报错就停下，避免使用上一次的构建产物。

```sh
node plugin/build.mjs
npm install -g --offline ./dist/kn-workflow-kit.tgz
kn setup
```

**已有安装包**　核对提供者另行交付的版本和 SHA-256 后，在文件所在目录直接执行以下两行。

```sh
npm install -g --offline ./kn-workflow-kit.tgz
kn setup
```

**可选的版本检查**　Node.js 版本过低时，npm 默认可能只发出警告。想在安装前拦截，可在 `--offline` 后加 `--engine-strict`，只对当次安装生效。遇到 `EBADENGINE` 时先升级 Node.js 再重试。`kn setup` 也会检查运行环境。

npm 更新管理工具，`kn setup` 使用工具自带的插件，自动选择首次安装、升级或同版验证。两个步骤都支持离线执行。已有旧版管理工具时也要先更新 npm 包。

```mermaid
flowchart TD
  A["从源码构建或取得已核验的离线包"] --> B["npm 离线更新管理工具"]
  B --> C["kn setup"]
  C --> D{"插件状态"}
  D -->|未安装| E["安装"]
  D -->|版本较旧| F["升级"]
  D -->|同版本| G["验证插件与十一个技能"]
  D -->|版本较新、停用或异常| H["查看提示并排查"]
  E --> G
  F --> G
  G -->|通过| I["开启新会话，发送 $kn:status"]
  G -->|未通过| H
```

**怎样确认完成**　核对管理工具版本与目标版本相同。以下是首次安装成功时的输出节选。

```text
执行操作  首次安装
插件注册正常 · 已启用 · 安装文件完整 · 技能文件 11/11
Codex 技能发现 11/11
最终结果  安装成功
```

升级后显示「升级成功」，同版本显示「验证通过」。三种结果都要求版本一致、插件已启用、文件完整、Codex 找到十一个技能且退出码为 0。若提示「技能发现未通过」，插件已保留，按提示排查后重跑 `kn setup`。

**最后在项目中验证**　在项目根目录开启新的 Codex 普通会话，桌面端先重启。输入 `$kn:` 对照下方十一条命令，再发送 `$kn:status` 查看项目任务。终端的 `kn status` 只查询安装状态。详见[用户手册第 3 章](.agents/kn/用户手册.md#3-安装与更新)第 3.5 至 3.7 节。

## 快速开始

在项目根目录开启普通模式的新 Codex 会话。推荐的 CLI 参数如下。

```sh
codex --approve-for-me --enable default_mode_request_user_input
```

CLI 版本不支持实验开关时，使用普通模式启动。桌面端在目标工作目录新建对话，使用客户端可用的权限和交互选项。输入 `$` 查找技能。自动审批仍受宿主策略限制。需要网页实测时，CR5 须能使用 Playwright MCP 或项目内可用的 Playwright。

以下每行在 Codex 对话中单独发送，按实际回执选择下一步。

```text
$kn:plan 给订单列表增加按状态筛选，刷新后保留选择
$kn:review-plan 重点检查空状态和旧链接
$kn:code
$kn:review-code 重点检查移动端
$kn:done
```

## 十一个插件命令

| 命令 | 参数 | 何时使用 |
| --- | --- | --- |
| `$kn:explore` | 首次或跨阶段返回需提供主题，连续探索选填 | 了解陌生领域、补齐已有需求或检验技术方案 |
| `$kn:plan` | 有可移交的探索成果或待处理规划意见时可省略，外改重建必填 | 未绑定时自动创建任务。实现前修订规划，实现后开启同一任务的新轮次 |
| `$kn:auto-plan` | 未绑定、实现后无可移交成果或规划被外改时必填 | 自动规划、独立评审和按阻塞修订，达到上限仍阻塞时可再次启动 |
| `$kn:review-plan` | 可选关注点 | 4 位全新评审者首次完整检查，修订后聚焦复审 |
| `$kn:code` | 可选实现或修复约束 | 按规划实现或处理代码问题 |
| `$kn:auto-code` | 可选实现约束或修复说明 | 自动实现、五人评审和修复，最多三次完整评审，手动归档 |
| `$kn:review-code` | 可选关注点 | 5 位独立评审者检查累计变更，按网页影响决定是否运行 Playwright |
| `$kn:status` | 无 | 查看绑定、检查点、问题及下一步 |
| `$kn:pause` | 可选暂停说明 | 保存进度并解绑，可切换任务 |
| `$kn:resume` | 可选任务 ID | 恢复暂停或意外中断的任务，未指定时提供选择 |
| `$kn:done` | 无 | 完整代码评审通过后归档并解绑 |

Codex App 用表格展示状态摘要、推理配置和操作菜单，点击链接可查看本地文档。CLI 使用紧凑列表和项目相对路径。两端共用 `.kn` 任务，无需新增配置。查看完整 13 项状态请发送 `$kn:status`。暂停、归档及单独恢复绑定也显示完整状态，评审报告第八节保留当时的快照。

每次回执的「接下来可以执行」会标明参数必填、选填或无，并说明执行效果。只复制命令，再按需补充内容。**是否换轮取决于当前阶段。** 例如第 1 轮规划 v13 已通过且没有未处理意见，此时的几种选择如下。

| 输入 | 结果 |
| --- | --- |
| `$kn:plan 增加切换动画` | 留在第 1 轮，生成规划 v14 后停止 |
| `$kn:auto-plan 增加切换动画` | 留在第 1 轮，从规划 v14 开始自动评审和必要的修订 |
| `$kn:auto-plan` | 无待移交变更且依据有效时复用 v13 的通过结论，依据失效时重新评审 |
| `$kn:review-plan` | 由四位新的独立评审者重新评审 v13 |

若先按 v13 完成实现，再用任一规划命令补充需求，新规划 v14 将开启同一任务的第 2 轮。详见[手册第 7 章](.agents/kn/用户手册.md#7-十一条命令)。

## 规划前探索需求或审视方案

需求明确时可以直接规划。想先讨论时，按这次需要提问，无须选择模式。

- **从零了解**　`$kn:explore 我想让 Agent 创建报修工单，完全不了解这个领域，不知道该问什么`
- **理解新概念**　`$kn:explore 能用重复建单的例子解释幂等性吗`
- **补齐已有需求**　`$kn:explore 我熟悉 Agent 框架，请全面检查我的工具调用设计，重点找出遗漏的场景`
- **检验具体方案**　`$kn:explore 超时后换一个调用编号重试，能避免重复创建工单吗？请举反例`

不知道从哪问起时，KN 会先介绍关键概念和风险，再用一张卡片让你选择深入方向。选题只决定讨论内容。单独问一个概念时会直接用例子说明。

**一个主题可以跨多个领域。** 默认无需安装资料。模型根据目标和项目证据自主选择方向，沿调用链和异常路径检查遗漏。必要时用脱敏关键词查阅公开资料或请一位同配置的独立顾问。

例如发送 `$kn:explore 手机离线记录了两次设备读数，恢复联网后上传到一半应用被关闭，怎样避免漏传和重复入账？`。KN 可以一起检查移动端状态恢复、设备读数编号、本地缓存和 API 重试。[手册第 7 章](.agents/kn/用户手册.md#7-十一条命令)第 7.10 节还提供了桌面端插件升级、数据处理与 ETL、国际化与本地化的探索示例。

探索回执会区分「已深入分析」「部分涉及」和「已识别」。发送 `$kn:status` 查看本版累计记录，发送 `$kn:explore` 继续讨论最值得补充的问题，或附上自己的新主题。只要已确认的需求具备规划条件，就会推荐 `$kn:plan`，无须讨论完所有可选事项。

**回看探索图文**　每次探索结束，点击「本次探索完整文档」查看讲解、示例与方案取舍，点击「当前探索版本汇总及目录」按主题查找。探索和规划在 Codex App 优先显示 Mermaid，在终端或界面不明时用字符图。可直接指定“用 ASCII 连接符画图”。文档保留完整 Mermaid 图。找不到上一次的链接时，发送 `$kn:status`。

**可选领域资料**　[30 份通用资料](kn-domains/)独立于插件和复制版。使用 `$kn:explore` 时按需参考，单独更新资料无需重装 KN。

- **整套使用**　从仓库 `main` 的 **Code → Download ZIP** 获取源码，解压后将根目录的 `kn-domains/` 文件夹复制到目标项目的 `.kn/` 下。
- **只选一份**　例如打开 [API](kn-domains/api.md)，下载原始 Markdown，保存为 `.kn/kn-domains/api.md`。请保留[来源与许可](kn-domains/NOTICE.txt)。
- **项目自定义**　按[模板](.agents/kn/templates/domain.md)编写 `.kn/domains/api.md`。KN 同时参考两份同名资料，优先采用有依据的项目约束。更新通用资料时只替换 `.kn/kn-domains/` 里的文件。

<details>
<summary>按领域查阅通用资料</summary>

| 讨论重点 | 可查阅的领域 |
| --- | --- |
| 身份、交互与接口 | [认证](kn-domains/authentication.md)、[实时通信](kn-domains/realtime.md)、[仪表盘](kn-domains/dashboard.md)、[API](kn-domains/api.md) |
| 数据与交付 | [数据库](kn-domains/database.md)、[搜索](kn-domains/search.md)、[文件管理](kn-domains/file-management.md)、[缓存](kn-domains/caching.md)、[测试](kn-domains/testing.md)、[部署](kn-domains/deployment.md) |
| 开发工具与框架 | [Agent 框架](kn-domains/agent-framework.md)、[CLI](kn-domains/cli.md)、[类库及 SDK](kn-domains/sdk.md) |
| 应用与系统设计 | [前端应用与 UI/UX](kn-domains/frontend.md)、[后端服务与系统架构](kn-domains/backend.md)、[3D 图形与可视化](kn-domains/3d-graphics.md)、[大模型应用与 RAG](kn-domains/llm-rag.md)、[并发与任务调度](kn-domains/concurrency.md) |
| 系统运行与风险 | [应用安全与隐私](kn-domains/security-privacy.md)、[性能与容量](kn-domains/performance.md)、[可观测性与故障排查](kn-domains/observability.md) |
| 跨系统协作 | [消息队列与事件驱动](kn-domains/messaging.md)、[分布式一致性](kn-domains/consistency.md)、[插件与扩展机制](kn-domains/plugins.md) |
| 设备与位置 | [设备接入与物联网](kn-domains/iot.md)、[GIS 与空间数据](kn-domains/gis.md) |
| 终端应用 | [移动端](kn-domains/mobile.md)、[桌面端](kn-domains/desktop.md) |
| 数据管道 | [数据处理与 ETL](kn-domains/data-etl.md) |
| 语言与地区 | [国际化与本地化](kn-domains/i18n.md) |

</details>

也可以先发 `$kn:explore 请把离线巡检的讨论整理成领域问题库 Markdown 草稿`，核对后自行保存。详见[编写说明](.agents/kn/workflows/explore-domains.md#编写与扩展)。

需要澄清时，直接在卡片上选择或用文字回复。收到主题总结后，再发 `$kn:explore` 获取下一主题建议，或发 `$kn:explore 首期确认只读，断网时显示上次同步时间` 明确范围。只有你确认采纳的内容才会移交规划。

有可移交的确认项后，直接发 **`$kn:plan` 或 `$kn:auto-plan`**，无需重复需求。后者先修订再评审。仅了解知识时仍可沿用原方案。连续探索保持同一探索版本，进入其他业务阶段后再探索才递增。详见[手册第 7 章](.agents/kn/用户手册.md#7-十一条命令)第 7.10 节。

## 自动规划、自动实现与独立评审

希望一次完成规划和复审时，发送 `$kn:auto-plan 给订单列表增加按状态筛选，刷新后保留选择`。已有待评规划可直接发 `$kn:auto-plan`。每次最多完成 3 次独立评审，遇到需要你决定的问题会暂停。完整评审没有阻塞就停止，保留建议和移交验证项，由你决定何时发送 `$kn:code` 或 `$kn:auto-code`。

**自动实现**　规划就绪后可发送 `$kn:auto-code 修复时保持公开接口兼容`。已有待评实现时先评当前版本，有有效的完整阻塞证据时先修复。每次最多完成 3 次新的五人代码评审。评审有缺口、没有可验证的新修法或达到上限时停止。通过或仅剩建议时推荐手动 `$kn:done`。中断用 `$kn:resume` 接续剩余次数。详见[自动实现流程与案例](.agents/kn/用户手册.md#711-自动实现)。

如果修订后原来的阻塞根因一个也没解决，或独立仲裁确认旧问题回归，自动规划会在还有评审额度时请一位独立规划顾问分析替代方案。每次命令最多请一次。技术修复可以自动继续，涉及产品取舍或更改已确认的决定时会先问你。详见[手册第 7 章](.agents/kn/用户手册.md#7-十一条命令)的 7.9 节示例。

- 规划后可以直接实现，代码编写或修改后可以直接补需求。跳过的评审不会记为通过。
- P0–P2 为阻塞问题。规划阻塞需修订后才可实现，跳过规划复审的遗留阻塞需在代码评审核实。代码阻塞允许带入下一轮规划。
- [规划复审与验证移交](.agents/kn/用户手册.md#10-问题分级与处置)聚焦累计修订和关联风险，仍检查全局关键条件。可用 `$kn:review-plan 请完整重评` 明确要求全审。连续三个不同版本阻塞时分析原因，不自动放行。
- 已明确行为但仍需专门验证的组合用 V 编号移交，允许进入实现。CR4 核实测试，CR5 从实际入口核实，未完成不能归档。
- 修复时一并处理同一约定下有证据的相邻缺陷。连续三个实现版本完成评审后仍有阻塞，或确认同一根因修复后仍在、已关闭问题真实回归时，KN 自动分析原因，下一次 `$kn:code` 先调整修复策略。详见[代码复评与收敛](.agents/kn/用户手册.md#101-代码复评与收敛)。
- 评审回执和 `$kn:status` 的首屏显示结论、主要原因和推荐命令。第十节列出评审后的完整菜单。手动评审只剩 P3 建议时，推荐先处理，也可直接实现或归档。自动规划通过后推荐实现。详见[评审回执示例](.agents/kn/用户手册.md#9-独立评审)。
- `$kn:review-plan` 和 `$kn:review-code` 都显示十节精简回执。App 用表格、CLI 用列表逐项展示编号、级别、位置和影响。未复核旧项、失败和验证缺口会单列。第七节提供完整报告入口。自动循环只给一次最终回执，按步骤列出版本、结果和文档。
- [固定多角色评审](.agents/kn/用户手册.md#9-独立评审)每次新建 4 位规划评审者或 5 位代码评审者，名额不足时分批执行。重大分歧另请 1 位独立复核。每位先独立检查，再复核旧问题。耗时和模型用量通常会增加。
- 主会话和 CR5 分别检查从首次开始规划至今的累计净变更。双方均有依据排除网页影响且无必测要求时，CR5 只实测其他相关入口。涉及网页、影响不明、用户明确要求或仍有网页问题待复核时，必须使用 Playwright。详见[网页应用验证](.agents/kn/用户手册.md#12-网页应用验证)。
- 未完成必要的浏览器验证不能正常结束。若缺少独立评审能力，记录原因后再评。评审不能自行修复。
- 新任务自动用本地日期和需求短名命名，例如 `KN-20261215-订单列表状态筛选`。同日重名追加 `-2`、`-3`。后续修订或补充需求不改名，旧版随机编号仍然有效。
- 一个会话同时绑定一个任务。新会话用 `$kn:status` 按最近更新时间查看未结束的任务，发送 `$kn:resume KN-20261215-订单列表状态筛选` 恢复指定任务。结束或暂停后再发 `$kn:plan 新需求` 会创建新任务，原对话历史仍可能影响 Codex。
- 中断后先用 `$kn:status`，再用 `$kn:resume`。接管前确认原会话已停止。项目内多个任务共享实际文件，暂停不撤销代码。发现归属不明的修改，先确认后再继续。

## 管理插件

日常更新请先完成或暂停任务，再按上方快速安装步骤使用新版文件。仅运行 `kn setup` 会检查本机随包版本，不会联网下载更新。更新前无需卸载。

用 `kn --version` 查看管理工具版本。旧版命令可能仍提示手动安装或升级，请先用新版离线包更新 npm 管理工具。运行 `kn status` 可查看本机安装情况，以下是常见提示。

| `kn status` 输出节选 | 下一步 |
| --- | --- |
| 未安装，请执行 kn setup | 执行 `kn setup` 首次安装并验证 |
| 插件版本较旧，请执行 kn setup | 执行 `kn setup` 升级并验证 |
| 版本一致，可执行 kn setup 完整验证 | 无需重装。执行 `kn setup` 确认 Codex 能发现十一个技能 |
| 插件版本较新 | 换用相同或更高版本的管理工具，避免降级 |
| 已停用 | 先在 Codex 中启用插件，再执行 `kn setup` |
| 缓存校验失败、注册异常或备份残留 | 保留现有文件，按手册第 3.6 节排查 |

**可选的手动管理**　`kn install` 用于首次安装，`kn upgrade` 用于升级已安装的插件。两者均不执行 Codex 原生技能发现。需要完整验证时运行 `kn setup`。用 `kn --help` 查看命令帮助。

完整卸载时先移除 Codex 插件和本地市场，再删除 npm 工具。项目的 `.kn` 会保留。

```sh
kn uninstall
npm uninstall -g --offline kn-workflow-kit
```

## 常见问题

**找不到 kn 或命令同名**。先用 `npm prefix -g` 核对全局安装位置。Windows 将该目录、Ubuntu 和 macOS 将其 bin 子目录加入 PATH。用 PowerShell 的 `Get-Command kn` 或其他终端的 `command -v kn` 核对来源。若有命令冲突或权限受限，选择单文件安装。

**CLI 和插件版本不同**　npm 只更新管理工具。运行 `kn status` 查看版本。若插件较旧，执行 `kn setup`。若管理工具较旧，先安装同版或更高版本的离线包。离线安装无需公网源，模型推理仍使用 Codex 的配置。

**继续上次工作**　正常退出无需暂停。在原目录运行 `codex resume --last --approve-for-me --enable default_mode_request_user_input`，或在 Codex 中用 `/resume` 选回原对话。先发 `$kn:status`，若原任务仍绑定且没有中断，直接按回执继续。详见[任务管理](.agents/kn/用户手册.md#14-任务管理)。

**回答问题**　KN 优先使用同步卡片。只有异步卡片时，对话里也会显示编号选项和推荐项。卡片折叠或失效时直接回复编号或文字。终端显示 `shift+left to answer` 时可按 `Shift + ←` 展开。已登记的问题未答时，相关操作不会完成。用 `$kn:status` 查看待答问题，中断后用 `$kn:resume` 继续。切换 App 和 CLI 后仍可回答原题，无需重复选择。详见[交互式问答](.agents/kn/用户手册.md#11-交互式问答)。

## 备选安装方式

### Node.js 单文件插件

无需全局 npm 命令。核对可信文件的摘要后，用 `node kn-workflow-kit.mjs --version` 查询版本。首次安装、升级和验证均运行 `node kn-workflow-kit.mjs setup`。也可将最后一个参数替换为 `install`、`upgrade`、`status` 或 `uninstall`。与 npm 版共用同一个 Codex 插件。

### 项目级独立技能

从复制版切换到插件时，先在原会话发送 `$kn-pause`，记下任务 ID 并备份项目的 `.kn`。按[手册第 3 章](.agents/kn/用户手册.md#3-安装与更新)移出 KN 技能，按快速安装步骤执行 `kn setup`。新会话用 `$kn:resume 任务ID` 继续。

仅在当前项目使用时可合并复制 `.agents`。此方式使用 `$kn-plan`、`$kn-auto-plan` 等命令，将上表中的 `$kn:` 换成 `$kn-`。命令对照和迁移步骤见[安装与更新](.agents/kn/用户手册.md#3-安装与更新)。

需要 Node.js 24.0.0 或更高版本。把本目录里的 **.agents** 合并复制到目标工作目录，保留目标中其他技能。无需 Git、npm install、额外插件或常驻进程。更新时也用合并复制，建议先完成当前命令或暂停任务。macOS 的 Finder 可用 Command + Shift + . 显示隐藏目录。Windows 建议使用资源管理器或下列 PowerShell 命令。

在工具包所在目录运行，先替换目标目录。

```powershell
Copy-Item -LiteralPath .agents -Destination 'C:\path\to\project' -Recurse -Force
```

Ubuntu 与 macOS 可用下列命令。

```sh
mkdir -p /path/to/project/.agents
cp -R .agents/. /path/to/project/.agents/
```

## 本地数据与边界

**接手已有项目**，在项目根目录直接发 `$kn:plan 修复空订单导出失败，保留非空订单金额精度`。还没想清楚时可先用 `$kn:explore`。KN 会核对入口、调用方、项目约定和相关测试，随规划交接。实现时优先对照改动前后同一组局部测试。代码评审会区分原有失败、可能的回归和无法核实的情况，无须额外初始化。详见[已有项目的规划与测试](.agents/kn/用户手册.md#163-已有项目的规划与测试)。

**手改或合入其他代码后**，在原任务发送 `$kn:status` 查看变化。评审通过后的工作区内容变了，原结论失效。可以直接发送 `$kn:review-code 我改了订单模块，同事改了天气组件，两处都保留并一起评审`。说明覆盖本批全部变化时无需重复确认。KN 会检查所有累计差异，区分外部来源与交付影响。仅重新评审不会增加实现版本。详见[工作区与数据](.agents/kn/用户手册.md#16-工作区与数据)。

任务资料位于 `.kn/tasks/<ID>/`。包含需求、决定、版本化规划和评审、实现记录、运行证据、检查点及归档摘要。请将 .kn 作为本地敏感工作资料管理，避免提交或对外分发。复制版更新只合并 .agents，插件版用新文件升级。旧格式不兼容时保留数据并提示检查版本。

每个任务建立文件摘要基线，保存不超过 1 MiB、通过敏感信息过滤的 UTF-8 文本副本。大文件、二进制和疑似敏感文件只比较摘要，不跟随符号链接。过滤无法识别所有秘密。跳过 .git、.agents、.kn、.codex、.aws、常见构建及依赖目录，具体清单见 [workspace.mjs](.agents/kn/scripts/workspace.mjs)。这些路径内的业务代码需额外人工纳入检查。工作区变化检测覆盖检查点之间仍可见的变化，不能阻止所有外部写入。

规划时，KN 会把明确要求实测的行为和错写、丢数据、重复执行等高影响场景列为 V 项。跳过规划评审也会移交给实现。高影响缺陷修复后，CR4 核对测试断言，CR5 从实际入口重验。同一任务的后续实现继续回归检查。缺少必要证据时不能归档。详见[关键行为与回归验证](.agents/kn/用户手册.md#10-问题分级与处置)。

门禁在 KN 入口执行，不拦截普通对话。独立上下文及只读评审依赖 Codex 代理行为，不提供文件系统隔离。Playwright 的证据来自评审者实测报告，状态机校验报告字段与证据文件，不能独立证明每项观察。

[本次推理配置](.agents/kn/用户手册.md#17-模型与权限)优先展示宿主明确报告的本轮模型和思考强度。缺失时，KN 尝试只读查询当前线程和本次登记角色的 Codex 本地索引，标为“线程配置”。它反映最近保存的设置，无法证明每次推理的实际参数。无法确认的值保留未知。日常回执省略文件默认值，不查询对话正文、预览或凭据。

## 构建与打包

在仓库中选择 `main` 分支，使用 **Code → Download ZIP** 下载并解压完整源码，保留隐藏目录 `.agents/`。在含有 `plugin/build.mjs` 的源码根目录打开终端。Windows PowerShell、macOS 和 Ubuntu 都需要 Node.js 24+ 和 npm。构建可离线完成，无需 Git 或预装项目依赖。

```sh
node plugin/build.mjs --version
node plugin/build.mjs
```

第一行只查询源码版本。第二行按这份源码的版本打包，输出版本、两个文件的路径和各自的 SHA-256。脚本不会联网寻找更新。要构建最新版，请先取得最新 `main` 源码。复用旧源码会得到旧版。

```text
dist/
├── kn-workflow-kit.tgz    # 推荐，用 npm 离线安装
└── kn-workflow-kit.mjs    # 备选，用 Node.js 直接运行
```

运行 `cd dist`，按[快速安装](#快速安装推荐)或[管理插件](#管理插件)操作。跨设备分发只需交付一个文件，通过独立可信渠道传递版本和对应摘要。三种系统的校验命令见[用户手册第 3 章](.agents/kn/用户手册.md#3-安装与更新)第 3.4 节。

**固定文件名**　重新构建会覆盖同名产物。需要留存不同版本时请分目录保存。文件名相同不代表内容相同，请核对版本和摘要。npm 包标为 `private`，构建不会发布到公共注册表，CI 不上传安装包。

**版本由仓库维护**　[版本配置](.agents/kn/version.json)中的 `version` 同时用于 npm 包、单文件安装器和 Codex 插件。使用者无需改号。Codex 在提交分发变更前按[贡献指南](CONTRIBUTING.md)更新一次版本，修复和小改动递增补丁号，较大的兼容功能递增次版本号，不兼容变更递增主版本号。CI 比较实际产物并检查版本。仅修改未分发的内容无需升版。

## 维护与验证

本仓库使用中文撰写提交和 PR。请阅读[贡献指南](CONTRIBUTING.md)。CI 会核对中文说明、手册状态表、可执行案例并渲染 README 和两版手册中的 Mermaid 图。修改使用方式时请同步更新手册。

推送到 `main`、向 `main` 提交 PR 或手动运行 CI 时，GitHub Actions 会并行执行以下检查。

| 运行环境 | Node.js 24 | Node.js 26 |
| --- | --- | --- |
| Ubuntu | 自动化测试 + 技能发现与离线插件验收 | 自动化测试 + 技能发现与离线插件验收 |
| Windows | 自动化测试 + 技能发现与离线插件验收 | 自动化测试 + 技能发现与离线插件验收 |
| macOS | 自动化测试 + 技能发现与离线插件验收 | 自动化测试 + 技能发现与离线插件验收 |

六组测试均使用 Codex CLI `0.177.4`。另有两项独立检查，分别验证中文协作规范与手册、核心规则单元测试与覆盖率。独立的 Codex Compatibility 工作流每周一北京时间 09:17 在 Ubuntu 上用 Node.js 24 和 26 验证 npm 最新稳定版 Codex CLI，也支持手动运行。两者均无需 Codex 账号或 API 密钥。

在仓库根目录本地复测：

```sh
node --test validation/*.test.mjs
node validation/discovery.mjs
node validation/plugin-native.mjs
```

第一条检查脚本语法、技能完整性和许可证，并在屏蔽 Git 命令的临时项目中验证状态流转、并发和恢复。第二条启动本机 Codex app-server，以隔离的 CODEX_HOME 调用 skills/list，不发起模型请求。第三条在临时 npm 和 Codex 目录验证安装、升级、任务恢复与卸载。可在命令后指定 Codex 可执行文件。Windows 上如果 codex 是 npm 脚本包装器，可传入实际 codex.exe 路径。

完整验收还需在目标客户端运行真实模型会话，检查卡片、评审问答、权限提示、浏览器证据和回执。查看[验收报告](validation/验收报告.md)了解实测结果与限制，或参照[验证说明](validation/README.md)复测。

## 开源许可

本项目采用 [MIT 许可证](LICENSE)。复制工具包时，`.agents/kn/LICENSE` 会随目录一同分发。

KN 借鉴 Compound Engineering、Superpowers、GSD、gstack 和 Matt Pocock Skills，独立运行，无需安装这五个插件。详见[固定提交与来源清单](.agents/kn/licenses/sources.json)和[复用对照](.agents/kn/licenses/复用对照.md)。
