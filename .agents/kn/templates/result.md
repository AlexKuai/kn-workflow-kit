# 命令结果文件

探索操作只使用[探索结果契约](../workflows/explore.md)，不要填写下方 decisions 等规划字段。

operation.draft 为完整 UTF-8 Markdown，operation.payload 是单个 UTF-8 JSON 对象。路径均相对当前任务。以下示例中的值只示意结构，必须根据实际工作填写，不能照抄示例证据。

```json
{
  "runtime": {"main":{"model":null,"effort":null,"source":"未知"}},
  "decisions": [],
  "web": false,
  "handled": {},
  "critical": [],
  "tests": "实际运行结果或明确的未运行原因"
}
```

- 以上仅供规划和实现使用。评审命令按[多角色评审契约](panel.md)依次登记、初审、复核、汇总和完成，不接受旧单人报告。
- [现有项目](../workflows/project.md)的规划提交 project，实现开始前登记 baseline、完成时提交 after。如 `"after":{"command":"node --test","conditions":"项目根目录，Node 24","exitCode":0,"failures":[]}`。未测只写 reason。不要将实现前的记录写到最终结果来代替事先登记。
- 自动修订须先读[顾问与修订字段](../workflows/advisor.md)，提交 revisions、checkedDecisions 和适用的 advisorResponse。
- 每次提供 runtime.main。model、effort 只填本轮已核实的值，未知字段单独填 null，source 说明依据。threadConfig、display 和 threadComparison 由脚本生成，不从 status 或旧报告抄入。只有实现需要 tests。decisions 仅记录已确认的决定，识别出网页项目时设 web=true，仅用作项目特征提示。
- 规划范围实质变化填 scopeChanged=true。详细测试矩阵可写 testMatrix 字符串，按版本生成 plans/vN.tests.md，修订时保留适用内容。关键约束仍写入正文。
- 新规划必须交 critical 数组，空数组表示没有新增或修改。示例 `[{"key":"retry","refs":["R1"],"risk":"重试重复入账","target":"api","initial":"余额 10，另一账户 30","trigger":"同一单号存入 5 后重试","expected":"余额 15，流水一条","unchanged":"另一账户仍为 30"}]`。refs 按任务 requirements、decisions 从 1 开始编号，含本次追加的输入与决定。本次输入看 operation.requirementRef，历史 R 以输入顺序为准，旧版文件标题可能显示轮次。target 取 cli、api、library、playwright 或 other。key 是稳定的场景短名，字母、数字、点、下划线或连字符，至多 100 字符。只在场景确实修订时复用 key，省略不删除。旧版中断操作没有 quality 时按旧约定提交。
- 实现若需补回归项的修复前证据，填 failures，例如 `{"V2":{"method":"minimal","entry":"隔离命令和相同触发条件","actual":"实际余额 20，流水两条","exitCode":0}}`。method 取 isolated 或 minimal，进程无退出码填 null。不能覆盖完整旧证据。无证据保留缺口。
- 每次实现对全部非 retired 的 verificationItems 按编号提交 verification，例如 `{"V1":"执行测试的命令、实际观察或缺口"}`。独立复核通过后才能关闭。
- 修订时 handled 按问题编号映射到具体处置依据。不得将未经复核的修复标记为已解决。
- 实现时新发现并修复的同约定相邻情形填 adjacent 数组，无则省略。例 `{"handled":{"F1":"单笔入口已保留原值"},"adjacent":[{"source":"F1","basis":"R1 所有入口保留原始精度","target":"cli","initial":"空记录","trigger":"批量输入 0.05","expected":"读回 0.05","unchanged":"条数不变","before":"读回 0.1","after":"读回 0.05","test":"node amounts.mjs batch"}]}`。source 引用本次处理的未关闭代码 F。保留独立场景，不填虚构的失败或自定编号。若已有 V，沿用相同 target、initial、trigger、expected、unchanged，脚本匹配并共用复核证据。
