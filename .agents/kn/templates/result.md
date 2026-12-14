# 命令结果文件

operation.draft 为完整 UTF-8 Markdown，operation.payload 是单个 UTF-8 JSON 对象。路径均相对当前任务。以下示例中的值只示意结构，必须根据实际工作填写，不能照抄示例证据。

```json
{
  "runtime": {
    "main": {"model":null,"effort":null,"source":"未知"},
    "reviewer": {"model":null,"effort":null,"source":"继承，未独立核实"}
  },
  "decisions": [],
  "web": false,
  "handled": {},
  "tests": "实际运行结果或明确的未运行原因",
  "review": {
    "agent": "独立子 Agent 实际 ID",
    "independent": true,
    "coverage": "实际检查范围及证据",
    "complete": false,
    "gap": "具体缺口",
    "findings": [],
    "resolved": {},
    "browser": {"tool":"playwright","ran":false,"evidence":""}
  }
}
```

- 每次提供 runtime.main。未知值写 null。评审才提供 reviewer、review；只有代码实现需 tests。decisions 仅放用户已确认的事实和决定。识别为网页应用即填 web=true。
- 规划和实现修订时 handled 用问题编号映射到具体处置依据。尚未解决的代码问题不得声称关闭。
- review.findings 每项含 level、location、evidence、impact、fix 五个非空字符串。复现旧问题加 id，如 F1，新问题不指定 id。resolved 将不再存在的旧编号映射到逐项验证依据。旧项不能无声消失。
- complete 表示必要检查完成，不代表零缺陷。未完成时填写 gap。网页应用提供真实 browser.ran 与 evidence，写入运行步骤、观察及可定位的证据路径。报告正文保留实测详情。
