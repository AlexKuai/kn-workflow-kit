# 命令结果文件

探索操作只使用[探索结果契约](../workflows/explore.md)，不要填写下方 decisions 等规划字段。

operation.draft 为完整 UTF-8 Markdown，operation.payload 是单个 UTF-8 JSON 对象。路径均相对当前任务。以下示例中的值只示意结构，必须根据实际工作填写，不能照抄示例证据。

```json
{
  "runtime": {"main":{"model":null,"effort":null,"source":"未知"}},
  "decisions": [],
  "web": false,
  "handled": {},
  "tests": "实际运行结果或明确的未运行原因"
}
```

- 以上仅供规划和实现使用。评审命令按[多角色评审契约](panel.md)依次登记、初审、复核、汇总和完成，不接受旧单人报告。
- 自动修订须先读[顾问与修订字段](../workflows/advisor.md)，提交 revisions、checkedDecisions 和适用的 advisorResponse。
- 每次提供 runtime.main。model、effort 只填本轮已核实的值，未知字段单独填 null，source 说明依据。threadConfig、display 和 threadComparison 由脚本生成，不从 status 或旧报告抄入。只有实现需要 tests。decisions 仅记录已确认的决定，识别出网页项目时设 web=true，仅用作项目特征提示。
- 规划范围实质变化填 scopeChanged=true。详细测试矩阵可写 testMatrix 字符串，按版本生成 plans/vN.tests.md，修订时保留适用内容。关键约束仍写入正文。
- 每次实现对全部非 retired 的 verificationItems 按编号提交 verification，例如 `{"V1":"执行测试的命令、实际观察或缺口"}`。独立复核通过后才能关闭。
- 修订时 handled 按问题编号映射到具体处置依据。不得将未经复核的修复标记为已解决。
