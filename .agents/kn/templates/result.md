# 命令结果文件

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
- 每次提供 runtime.main。未知填 null。只有实现需要 tests。decisions 仅记录已确认的决定，识别出网页项目时设 web=true，仅用作项目特征提示。
- 修订时 handled 按问题编号映射到具体处置依据。不得将未经复核的修复标记为已解决。
