# 评审脚本契约

每次先把本次 JSON 写入 operation.payload（UTF-8，覆盖该临时文件），再运行 `CLI panel <operation.id> <动作>`。CLI 指 `node .agents/kn/scripts/kn.mjs`。通过主会话串行提交，动作支持同一批的多位角色。检查退出码和 error，始终使用最新 operation。脚本保存分阶段记录并校验摘要。角色不能直接写共享 payload。以下均为结构示例，替换全部示例值和身份。

## register / replace

```json
{"main":{"model":null,"effort":null,"source":"本轮配置不可见"},"targets":["cli"],"browserImpact":{"decision":"not_applicable","reason":"仅独立命令行入口","evidence":"a.js 只由 bin 调用，页面无引用"},"members":[{"role":"CR1","agent":"实际子线程ID","independent":true,"runtime":{"model":null,"effort":null,"source":"继承，未核实"}}]}
```

首次登记代码组时列出全部适用 targets，取 cli、api、library、playwright、other，可多选。主会话同时给 browserImpact。用户明确要求、网页验收或待复核网页问题须列入 playwright。规划无需 targets 和 browserImpact。注册只接受本轮固定角色，仲裁阶段只接受 AR。replace 只用于原角色失联且尚未提交终稿，新 ID 重新开始。主会话负责核对实际宿主 ID 和模型来源。

## first

```json
{"members":[{"role":"CR1","agent":"实际子线程ID","summary":"独立检查范围、原始证据、反例和未验证点","findings":[{"key":"integer-limit","level":"P1","location":"a.js:2","evidence":"输入、预期、实测","impact":"影响","fix":"建议"}]}]}
```

key 是角色内唯一的简短根因代号，只用字母、数字、点、下划线或连字符，最长 100。首次不附旧项 id。零发现写空数组。登记后可用 `CLI ask <operation.id> --roles=CR1,CR2 text "问题" "首选" "备选"`，实际可用方式按统一协议选择。

CR5 的 first 成员对象另须包含独立判断，例如 `"browserImpact":{"decision":"required","reason":"改变列表排序","evidence":"C2 的响应经列表页 loadItems 渲染"}`。双方使用同一格式，decision 取 required、uncertain 或 not_applicable，reason 和 evidence 均须非空。缺失判断按 uncertain 处理，格式错误纠正后重交。以[网页影响规则](../reviewers/browser.md)为准。各角色发现需网页复现的问题在对应 findings 条目加 `"browser":true`，复核保留标记。

## final

```json
{"members":[{"role":"CR5","agent":"实际子线程ID","summary":"复核结论和运行条件","complete":true,"coverage":{"R1":"需求与实测对照","P1":"核对规划第一行","C1":"文件和实际调用路径"},"findings":[],"resolved":{"F1":"原复现步骤、现有行为和证据"},"runs":[{"kind":"cli","entry":"node a.js 2","expected":"4","actual":"4，退出 0","evidence":"cli.txt"}]}]}
```

- 每人都交 summary、complete、coverage、findings，缺口写 complete=false 和 gap。按 panel.scope 的 R（已登记需求）、D（确认决定）、P（非空规划行）、C（累计变更文件）逐个映射可定位的依据或不适用原因。全组合计覆盖所有编号，每人至少一项。没有检查的项不能填已验证，保留缺口。
- 初审发现保留原 key 和完整字段。旧项仍存在加 id，如 F1。消失或降为建议必须用 withdrawn 按初审 key 写反证。已解决旧项用 resolved 按 F 编号逐个写验证依据。
- CR5 复核时若发现新增网页影响或仍有疑问，在 final 成员中补交 browserImpact。已要求的 playwright 不可撤销。按最新 panel.targets 为每种适用入口提交 runs，网页用 kind=playwright。每条写实际入口、预期、结果和证据文件名。由评审者或主会话按原始输出将证据保存到任务目录下 panel.folder 中，文件名仅用英数字、下划线、连字符加 txt、log、md、json、png 或 jpg 扩展名。文件不得为空。运行不了时提供缺口和已完成的 runs。其他角色无需 runs。

## reconcile 与仲裁

所有常规终稿齐备后只提交一次 `{"groups":[["login","missing-auth"]],"disputes":{"login":"实测证据相互矛盾"}}`。没有合并或争议时写 `{}`。同 key、同旧编号自动合并。groups 每组首项为代表，禁止跨组复用。disputes 按根因或旧编号列出脚本无法自动识别的事实分歧。阻塞与建议、旧项关闭与保留的冲突会自动检测。

若 panel.conflicts 非空，按 register、first、final 单独提交一位 AR。初审用 summary 记录独立判断，findings 为空。终稿额外写 `"verdicts":{"login":{"choice":"CR1","evidence":"复测依据"}}`。每个 conflicts 编号必须有裁定。choice 可选该问题的实际来源角色、dismiss（证据证伪）或 unknown（不确定）。禁止再次 reconcile。

## finish

将统一报告写入 operation.draft。用 `{"runtime":{"main":{"model":null,"effort":null,"source":"实际来源"}}}` 替换 payload，运行 `CLI finish <operation.id>`。不自行提交 review、reviewer 或新决定。脚本生成 review 和 runtime.reviewers。若未能完成固定角色，改用 unavailable 并保留证据。
