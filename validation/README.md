# 验收记录与复测

工具包开箱使用只复制 .agents。开发验收使用此目录，所有临时任务均应建立在单独的测试目录中。三平台检查、真实会话结果和 14 项需求对照见[验收报告](验收报告.md)。

## GitHub Actions

| 工作流 | 触发方式 | 验证范围 |
| --- | --- | --- |
| [CI](https://github.com/AlexKuai/kn-workflow-kit/actions/workflows/ci.yml) | main 推送、面向 main 的 PR、手动 | Ubuntu、Windows、macOS × Node.js 22 和 24。三个 Node.js 22 作业另用 Codex CLI 0.177.4 验证技能发现 |
| [Codex Compatibility](https://github.com/AlexKuai/kn-workflow-kit/actions/workflows/codex-compatibility.yml) | 每周一 01:17 UTC、手动 | Ubuntu、Node.js 22、运行时解析的 `@openai/codex@latest` |

在 Actions 页面选择工作流后点击 **Run workflow** 即可手动复测。每个作业在摘要中记录平台、实际版本和分项结果。若仅兼容性检查失败，先查看首次失败的 CLI 版本和 `skills/list` 返回结果。固定版由 CI 工作流显式指定，兼容性检查不会自动改动它。

## 本地复测

完整用户手册位于 [用户手册](../.agents/kn/用户手册.md)。使用方式变化时同步修改命令表、状态表、案例、图表和独立预期。CI 的中文与手册作业单独在 Ubuntu 运行。

在仓库根目录运行 `node --test validation/*.test.mjs`，也可按下表单独执行。测试使用 Node 内置测试框架，无需安装项目依赖。

| 命令 | 预期 |
| --- | --- |
| `node validation/language.mjs` | 在完整 Git 历史中校验中文提交。GitHub PR 事件另检查源分支提交、标题和非模板正文 |
| `node --test validation/language.test.mjs` | 中文规则正反例均通过 |
| `node --test validation/manual.test.mjs` | 核对章节、命令参数、状态、推荐顺序和案例，按实际脚本回放，评审使用预设数据 |
| `node --test validation/naming.test.mjs` | 本地日期跨天、命名清理、原始需求、并发重名、归档及旧编号共存与恢复 |
| `node --test validation/session.test.mjs` | 每次命令启动独立进程，模拟宿主标识，核对重开线程、新会话、暂停、归档、中断和标识缺失 |
| `node --test validation/questions.test.mjs` | 模拟宿主工具可用性，核对同步优先、异步和文字提示、待答拦截、原答保存、状态查询及中断恢复 |
| `node validation/render.mjs` | 在装有 mmdc 和 Chrome 的环境分批渲染全部 Mermaid 图，检查 SVG 内容与数量 |
| `node --test validation/integrity.test.mjs` | 脚本语法、八项技能的元数据及内部链接、JSON 配置、MIT 许可证和第三方来源完整。破坏临时副本时能检测失败 |
| `node --test validation/workflow.test.mjs` | 无 Git、越序拦截、两种跳过、历史阻塞、并发接管、版本恢复和浏览器证据等场景通过 |
| `node validation/discovery.mjs` | 启动已安装的 Codex，独立名单中的八个技能全部启用，作用域均为 repo，路径均指向临时项目 |

技能发现支持将原生可执行文件路径作为第一个参数传入。CI 只在运行器临时目录安装 Codex，并通过 `KN_CODEX_DIR` 指定 npm 安装前缀。自动化测试使用构造的评审 JSON，不发起模型请求。卡片、子 Agent 问答、真实浏览器操作、权限提示和桌面端体验按下方清单单独验收。

渲染可使用 `@mermaid-js/mermaid-cli@11.16.0`，也可将它的 `src/cli.js` 绝对路径作为第一个参数传入（推荐 Windows 使用）。需要指定浏览器时设置 `PUPPETEER_EXECUTABLE_PATH`。这些依赖仅用于开发验证。

### 终端问答复测

在两个独立的无 Git 临时项目中分别运行 `codex --enable default_mode_request_user_input` 和 `codex --disable default_mode_request_user_input`。发送 `$kn-plan 规划读取数字列表的命令行工具，先让我用卡片选择默认输出最大值还是最小值`。记录客户端实际提供的工具。开关只作用于当前进程。

Windows 上使用 Codex CLI 0.177.4 实测，启用时同步卡片直接获得焦点，方向键选择第二项并回车后记录了最小值。关闭时显示异步队列和编号提示，`Shift + ←` 可展开卡片。保持未答直到卡片消失，在同一会话输入 `2` 后原任务继续，规划采用最小值。其他客户端按实际能力验证，桌面端需单独点击测试。

### 正常退出与会话恢复复测

使用独立的无 Git 临时目录，复制 `.agents`。从普通终端启动，勿预设 `KN_SESSION_ID` 或沿用父工具的会话标识。按[用户手册第 14 章](../.agents/kn/用户手册.md#14-任务管理)的完整命令启用审批和问答选项。真实终端测试需要本机登录，不在公共 CI 中运行。

1. 发起 `$kn-plan 用 Node.js 编写整数翻倍工具`，等规划完成。记录任务 ID、轮次、规划和实现版本、修订号、推荐命令。只在本机比对线程标识，不发布原值。
2. 用 `/exit` 退出。依次验证 `codex resume --last` 和 `codex resume` 选择原会话，每轮先查状态再正常退出。另起全新会话，先确认未绑定，再用 `/resume` 选回原会话。三个入口均应保留绑定和版本，仅查询不得增加修订号。
3. 在恢复后的会话执行合法命令。暂停并退出，再次打开原会话应仍未绑定。按完整任务 ID 恢复，确认没有新增任务目录。
4. 在实现操作写入检查点后、完成前退出。恢复原会话时应仍绑定，推荐 `$kn-resume`。接续后检查进度记录、操作编号轮换及实现版本只增加一次。
5. 在允许结束的状态执行 `$kn-done`。再次打开原会话，确认未绑定，已归档任务不在可恢复列表。用预设数据构造评审通过状态时，须单独注明。

### 客户端实测清单

1. 建立含中文和空格的临时目录，合并复制 .agents，启动普通会话。发送 `$kn-status` 检查无任务，尝试 `$kn-code` 应拒绝且没有业务改动。
2. 发送 `$kn-plan 创建一个单页计数器，含加一和重置按钮，规划前请让我选择是否允许负数`。同步卡片可用时检查是否直接显示。只有异步卡片时，核实主会话显示相同的编号、推荐项和展开提示。先不回答，检查操作未完成。用 `$kn-status` 查看问题，回复第二项，核对实际决定和唯一推荐。另测卡片失效后用自由文本回答及暂停恢复。记录客户端类型和实际工具，接口测试不能代替终端按键或桌面点击。
3. 启动独立规划评审，提供补充材料后再次评审，确认两次 Agent ID 不同。对同一次评审的澄清确认主会话转问同一子 Agent。
4. 核对主会话提炼的短名、本地日期、任务目录和原需求。实现后执行 `$kn-pause`。覆盖更新，在新会话先用 `$kn-status` 查看列表，再用 `$kn-resume` 加完整 ID 恢复。核对编号、轮次、版本、代码和原有自定义技能。强制中断一次再恢复，确认不会重复写入。
5. 代码评审要求 Playwright 分别验证移动和桌面视口及重置行为。禁用浏览器时不得通过。恢复后重新评审，留存实测依据。再次补充需求后仍用同一任务，轮次增加。
6. 最终通过后结束，确认摘要保留建议、绑定解除，新需求创建新任务。

复测网页时，分别记录实现者和独立评审者的操作证据。可先在浏览器不可用的环境核对未完成状态，再为测试会话准备独立的 Playwright 浏览器配置，确认新评审者能重测同一任务。保留视口、断言和实际结果，发布前去除本机路径和私有数据。
