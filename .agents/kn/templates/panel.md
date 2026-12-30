# 评审脚本契约

每次先把本次 JSON 写入 operation.payload（UTF-8，覆盖该临时文件），再运行 `CLI panel <operation.id> <动作>`。CLI 指 `node .agents/kn/scripts/kn.mjs`。通过主会话串行提交，动作支持同一批的多位角色。检查退出码和 error，始终使用最新 operation。脚本保存分阶段记录并校验摘要。角色不能直接写共享 payload。以下均为结构示例，替换全部示例值和身份。

## register / replace

agent 填本轮原生线程 ID，只有路径时填宿主返回的完整路径，例如 `/root/pr1_ab12`。main 和各 runtime 只填本轮有效值、来源或 null。脚本独立匹配线程，禁止将默认配置、threadConfig 或 display 复制为本轮有效值。

```json
{"main":{"model":null,"effort":null,"source":"本轮配置不可见"},"targets":["cli"],"browserImpact":{"decision":"not_applicable","reason":"仅独立命令行入口","evidence":"a.js 只由 bin 调用，页面无引用"},"members":[{"role":"CR1","agent":"实际子线程ID","independent":true,"runtime":{"model":null,"effort":null,"source":"继承，未核实"}}]}
```

首次登记代码组时列出全部适用 targets，取 cli、api、library、playwright、other，可多选。主会话同时给 browserImpact。用户明确要求、网页验收或待复核网页问题须列入 playwright。规划无需 targets 和 browserImpact。注册只接受本轮固定角色，仲裁阶段只接受 AR。replace 只用于原角色失联且尚未提交终稿，新 ID 重新开始。主会话负责核对实际宿主 ID 和模型来源。

## first

```json
{"members":[{"role":"CR1","agent":"实际子线程ID","summary":"独立检查范围、原始证据、反例和未验证点","findings":[{"key":"integer-limit","level":"P1","title":"大整数加倍丢失精度","description":"输入在计算前被舍入","trigger":"输入超过安全整数范围的奇数","location":"a.js:2","evidence":"输入 9007199254740993，预期 18014398509481986，实际 18014398509481984","impact":"输出金额错误","fix":"按十进制整数精确计算"}]}]}
```

每个发现写简短中文 title、具体问题 description、位置 location、评审证据 evidence、影响 impact 和建议 fix。阻塞必须写明真实触发条件 trigger，建议有适用条件时也写。标题不含编号、等级或 Markdown。证据给出可复核的输入、预期与事实，字段简明，不堆叠整段日志。初审、复核均保留这些字段，原始证据另存。旧报告缺项不补造。

key 是角色内唯一的简短根因代号，只用字母、数字、点、下划线或连字符，最长 100。首次不附旧项 id。零发现写空数组。登记后可用 `CLI ask <operation.id> --roles=CR1,CR2 text "问题" "首选" "备选"`，实际可用方式按统一协议选择。

CR5 的 first 成员对象另须包含独立判断，例如 `"browserImpact":{"decision":"required","reason":"改变列表排序","evidence":"C2 的响应经列表页 loadItems 渲染"}`。双方使用同一格式，decision 取 required、uncertain 或 not_applicable，reason 和 evidence 均须非空。缺失判断按 uncertain 处理，格式错误纠正后重交。以[网页影响规则](../reviewers/browser.md)为准。各角色发现需网页复现的问题在对应 findings 条目加 `"browser":true`，复核保留标记。

## final

仅代码评审复核阶段，若已用调用路径和验证结果证实某个新问题完全独立于本任务，可以在该 finding 中附 `"outside":{"ref":"C2","reason":"独立应用入口，核实未共用模块、接口或数据，原因及证据…"}`。ref 必须属于 panel.target.otherRefs，本人 coverage 必须覆盖对应 C 项。location 填该项的项目相对路径，可追加冒号和行号。仍提交实际级别、触发和证据。不得关联旧项、退役验证、移交验证或提交 regression。来源本身不是无关证据。初审不写 outside。无法核实且影响验收时报告具体缺口，影响公共行为时照常提交阻塞。复核有分歧时交由 AR 按现有规则裁定，已证实无关的发现只在第七节单列。

```json
{"members":[{"role":"CR5","agent":"实际子线程ID","summary":"复核结论和运行条件","complete":true,"coverage":{"R1":"需求与实测对照","P1":"核对规划第一行","C1":"文件和实际调用路径"},"findings":[],"resolved":{"F1":"原复现步骤、现有行为和证据"},"runs":[{"kind":"cli","entry":"node a.js 2","expected":"4","actual":"4，退出 0","evidence":"cli.txt"}]}]}
```

- 每人都交 summary、complete、coverage、findings。角色未完成独立检查时写 complete=false 和 gap，说明无法检查的内容。按 panel.scope 的 R（已登记需求）、D（确认决定）、P（非空规划行）、M（测试矩阵行）、C（累计变更文件）逐个映射可定位的依据或不适用原因。全组合计覆盖所有编号，每人至少一项。聚焦复审中仅 panel.planning.carry 的未变 P 项可以沿用上次证据，受影响的关联路径必须重查。没有检查的项不能填已验证，保留缺口。
- 初审发现保留原 key 和完整字段。旧项仍存在加 id，如 F1。消失或降为建议必须用 withdrawn 按初审 key 写反证。已解决旧项用 resolved 按 F 编号逐个写验证依据。
- CR5 复核时若发现新增网页影响或仍有疑问，在 final 成员中补交 browserImpact。已要求的 playwright 不可撤销。按最新 panel.targets 为每种适用入口提交 runs，网页用 kind=playwright。每条写实际入口、预期、结果和证据文件名。由评审者或主会话按原始输出将证据保存到任务目录下 panel.folder 中，文件名仅用英数字、下划线、连字符加 txt、log、md、json、png 或 jpg 扩展名。文件不得为空。运行不了时提供缺口和已完成的 runs。其他角色无需 runs。

## 规划终稿与代码验证项

规划初审不写 id、related、relation。规划 P0–P2 终稿必填 requiredProperty（必须满足的条件），fix 仅作建议。终稿 findings 保留通用字段，另按[规划收敛规则](../reviewers/convergence.md)补充阻塞依据或移交字段。历史关联仅用于复核。原阻塞改为移交时仍要写原 id 及降级依据，按 conflicts 仲裁。登记时可用顶层 fullReview=true 要求全审。

新代码评审（panel.quality 为真）的 P0–P2 终稿都要写 trigger、basis（需求、决定或可指认的现有契约）、mechanism（从可达入口到错误结果的机制）。P2 另填布尔 highImpact。错写、丢失、跨边界污染、重复副作用等填 true。P0、P1 和此类 P2 附 regression，如下。普通 P2 走原复核，P3 不增加回归。

```json
{"regression":{"target":"cli","initial":"空目录，已有记录 A","expected":"精确输出 18014398509481986","unchanged":"A 内容和数量","failure":{"method":"review","entry":"node a.js 9007199254740993","actual":"18014398509481984","exitCode":0}}}
```

网页缺陷标 browser=true、target=playwright。failure 仅填实际运行的失败事实，无实测时省略并报告缺口。无需退出码时显式填 null。未决根因沿用 id。已关闭问题复核时写 related（原 F）、relation 和 reason（与旧证据的差异）。同一事实重复报告用 duplicate、P3。独立根因用新 key 和 derived。已修复问题在当前版本真实再现，用 regression 并给新证据，由 AR 确认后重开原 F，重验同一 V。首次独立检查不给历史编号。

仅代码 final 可在发现中附 `"cause":{"kind":"related","prior":"F1","evidence":"另一入口也提前舍入，触发与 F1 不同"}`。prior 可指本次才核实关闭的 F。相关独立触发用 related。修复前后对照证明新引入用 introduced，须有该 F 的实际修复记录。旧版已经可复现用 preexisting，可省 prior。已尝试修复的阻塞在本版仍以同一根因触发，须沿用 id 和原 key，写 persistent、prior 为原 id 并给原输入、失败机制及本版复现证据。真实回归仍走 relation=regression 和 AR，不另填 cause。证据不足省略，不按标题或编号猜测。

代码复核时 CR4 与 CR5 各自在 final 成员对象加 checks，对 panel.verificationItems 逐个独立报告。CR4 运行测试并说明断言能否识别错误，CR5 对目标入口实测，pass 的 run 引用本人本轮 runs 中对应 kind 的证据文件名，不能只跑同类入口的其他场景。

对 panel.adjacent 中每个待核实 A 项同样提交 checks.A1 等，CR5 的 runs.item 写对应 A 编号。已有 item 指向 V 的只提交该 V，二者共用结果。只有两人独立核实后才可关闭。漏修按真实阻塞提交，不能用实施者的 after 替代实测。

失败时也保留下面两个示例中的全部实测字段，改为 result=fail 并加本人阻塞 key。仅双方对同一场景给出完整失败证据，且指向汇总或仲裁后仍然保留的同一阻塞，才算已测出缺陷。验证仍待修复和复验。单方失败、证据缺失、结论冲突或阻塞未获确认均留缺口。

CR4 已完成全部检查，证实某项断言不足时，角色填 complete=true，该 V 项单独填 result=gap 和 evidence，不把同一原因再记为角色缺口。明确要求交付的测试若有实质遗漏，仍按分级提交发现。缺少运行条件导致检查未完成时须保留角色缺口和受影响的待验项。

```json
{"checks":{"V1":{"result":"pass","evidence":"独立运行重试测试，直接读取余额和流水","test":"node --test retry.test.mjs","assertion":"重试若重复入账，余额 15 和流水一条均会失败，另断言另一账户仍为 30","actual":"余额 15，流水一条，另一账户 30","exitCode":0}}}
```

CR5 示例。新评审逐个 V 使用单独文件，item 为编号，trigger 与 expected 原样取自该 V，actual 写出实测值并检查不变量。进程有退出码时记录整数，否则显式填 null。

```json
{"checks":{"V1":{"result":"pass","evidence":"实际发出两次请求后查询","run":"retry.txt"}},"runs":[{"item":"V1","kind":"api","entry":"本地 POST /deposits 两次，GET /ledger","trigger":"同一单号存入 5 后重试","expected":"余额 15，流水一条","actual":"余额 15，流水一条，另一账户仍为 30","exitCode":null,"evidence":"retry.txt"}]}
```

CR4 无需 run。失败写 result=fail、evidence 和 key，必须对应本人阻塞发现。无法验证写 result=gap 和具体原因，例如 `{"result":"gap","evidence":"只断言返回成功，漏写数据也会通过"}`。需求确实取消场景时，两位独立写 result=retired、evidence 和同一 ref，引用移交之后新增的需求 R 或决定 D。未达成一致按缺口处理。旧网页问题、用户明确指定入口及其他必测项不因移交项取消而免测。

### CR4 核对已有测试

仅限代码复核的 CR4。panel.testComparison 存在且 stale 为真、comparable 为假或 same、added、absent 任一非空时，终稿需独立提交 baseline。其余情况无需加字段。任何必要验证缺失都不能用已有失败免除。

```json
{"baseline":{"result":"existing","current":{"command":"node --test","conditions":"项目根目录，Node 24","exitCode":1,"failures":[{"test":"旧报表","symptom":"预期有一行，实际为空"}]},"evidence":"独立运行，核实旧报表走独立数据源，订单路径和精度断言均通过"}}
```

current 填本人独立执行的[测试结果](../workflows/project.md#实现前与完成时)。existing 仅用于与实现前相同且不影响本次验收的失败，需说明无关依据。pass 用当前通过的复测，原有明确命令时先按原命令核实，说明差异、断言和仍覆盖原行为的依据。命令或环境不同时另填 equivalent，具体说明等价范围及证据。defect 填 key 关联本人有证据的阻塞发现。无法判明时填 gap，保留验证缺口。后两者不需 current。均需简短单行 evidence，初审不提交。

## reconcile 与仲裁

所有常规终稿齐备后只提交一次 `{"groups":[["login","missing-auth"]],"disputes":{"login":"实测证据相互矛盾"}}`。没有合并或争议时写 `{}`。同 key、同旧编号自动合并。groups 每组首项为代表，禁止跨组复用。disputes 按根因或旧编号列出脚本无法自动识别的事实分歧。阻塞与建议、旧项关闭与保留的冲突会自动检测。

若 panel.conflicts 非空，按 register、first、final 单独提交一位 AR。初审用 summary 记录独立判断，findings 为空。终稿额外写 `"verdicts":{"login":{"choice":"CR1","evidence":"复测依据"}}`。每个 conflicts 编号必须有裁定。choice 可选该问题的实际来源角色、dismiss（证据证伪）或 unknown（不确定）。禁止再次 reconcile。

## finish

将补充分析写入 operation.draft，无补充写“无”。不要在草稿中另写发现、统计表、推理配置和菜单。用 `{"runtime":{"main":{"model":null,"effort":null,"source":"实际来源"}}}` 替换 payload，运行 `CLI finish <operation.id>`。不自行提交 review、reviewer 或新决定。脚本生成 review、runtime.reviewers 和完整归档报告。还有下一步 operation 时只简报进度，结束时两类评审都使用 reviewMarkdown 返回十节精简回执。若未能完成固定角色，改用 unavailable 并保留证据。
