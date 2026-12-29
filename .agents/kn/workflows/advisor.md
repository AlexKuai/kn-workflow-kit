# 自动修订与独立规划顾问

自动规划 contract=2 且 operation.action=plan 时执行。仍按[统一协议](protocol.md)操作。先读取原始需求 R、已确认决定 D、拒绝与延期记录、项目约束及验收目标。仅在 autoPlan.advisor.plan 等于当前 plan 时处理本次 PA。

## PA 仅提供建议

PA 不是评审者，不能裁定、关闭问题或改动任何文件。每次自动规划最多一位，不占用评审次数。主会话核实其建议，独立评审者仍须复核实际修订。不要把 PA 结论或身份交给评审者。

所有阶段均由主会话把以下对象单独写入 operation.payload，再执行 `CLI advisor <operation.id> register|first|final` 中的对应动作。每次成功后看返回的 autoPlan.advisor.status，不重发已完成步骤。

1. pending 时用 spawn_agent 新建 PA，fork_turns="none"，默认继承本轮主会话模型与思考强度，不使用历史线程。只给角色职责、只读限制，先让其确认运行配置后等候。用真实身份和模型来源登记 register：
   `{"agent":"真实身份","independent":true,"main":{"model":null,"effort":null,"source":"主会话依据"},"runtime":{"model":null,"effort":null,"source":"PA 依据"}}`。agent 优先用原生线程 ID，只有路径时用宿主返回的完整角色路径。未知项用 null，不填入主会话或 PA 保存的线程配置。
2. registered 时仅交付返回的 advisorInput、当前有效规划正文和必要源码、项目规则。去除修订说明、编号提示、倾向性文字。禁止访问任务目录、历史会话或其他人的报告。要求 PA 从可观察的失败独立推断根因及可能路线，由主会话保存 first：
   `{"agent":"真实身份","analysis":"独立分析原文"}`。
3. first 成功后才将更新后的 advisorInput.attempts 及有关的以往失败做法、原建议与客观结果交给同一 PA。两阶段均不得交付主会话倾向、投票、其他 Agent 身份、剩余额度或整个 CLI 响应。比较实际可行的替代方案，只有一条时不虚构第二条。保存 final：
   `{"agent":"真实身份","rootCause":"根因","alternatives":[{"solution":"设计","tradeoffs":"收益与代价"}],"decisions":["D1"],"recommendation":"推荐及理由","verification":"验收方法"}`。没有相关决定填空数组。
4. complete 时读取 advisor.final.path 原文，在规划结果 JSON 增加 `"advisorResponse":{"adopted":true,"reason":"采纳或未采纳的具体原因"}`。同一 PA 失联时先尝试接续；无法接续、不能独立分派或配置不匹配，执行 `CLI advisor <operation.id> unavailable "原因"`，不补派，不代写。报告完整时不能弃用它；报告摘要不符且无法恢复原文时登记 unavailable，不得采纳失效报告。unavailable 时主会话在原约束内继续，披露顾问缺口。临时等待不算失联。

## 代码修复顾问 CA

仅在 code 有 diagnosis 且需要第二意见时复用上面的 register、first、final 三步和同一字段格式。将 PA 换成 CA，读取 operation.consultant.status。未登记时直接 register。使用全新独立只读子 Agent，继承主会话模型与强度。首次只给 advisorInput 内的需求、决定、可观察事实和必要的脱敏源码、契约。保存 first 后才给同一人 advisorInput.attempts 和真实失败记录。让其解释修法失效原因、可行替代与复验方法。不得读任务目录、写代码、投票或关闭 F。禁止把 CA 的建议给评审者。

中断后恢复原 CA 与检查点，不补派。不能继续时如实登记 unavailable，主会话说明缺口。complete 时读 consultant.final.path，在[修复策略](code.md)登记 advisorResponse。变更决定或工作区后重新核实依据，已失效的报告不能采纳。CA 不参与下面的自动规划字段。

## 主会话逐项处理

- 必须满足 requiredProperty；fix 是建议。核对现有决定、旧建议的拒绝或延期依据及新事实。优先选改动小、满足条件的方案。不得为通过评审增加范围、偷偷改变决定或把真实阻塞变成移交项。证据未变时沿用已确认的决定。
- 每个未关闭的规划阻塞 F 都要写 handled（改动位置与依据或反证）及 revisions 中的分类。明确技术修复用 technical，等价路线按项目惯例选择用 equivalent。在 checkedDecisions 列出本次已核对的全部已有 D 编号，包括刚回答的决定。旧问题缺少条件时在 revisions.F1.requiredProperty 补齐，保留原始报告。
- 确有实质取舍用 choice；没有兼容方案、需改变用户决定或方向时用 conflict。先将冲突、原要求、替代路径和代价写进问题和选项。合并同源问题，执行 `CLI ask <operation.id> --issues=F1,F2 <工具能力> "问题" "推荐选项" "另一选项"`，按统一问答协议等候并 answer。只用返回的 answer.decision 编号，不能自行填写用户决定，自动修订阻塞时不要在结果中追加 decisions。conflict 另列 conflicts，引用受影响的原 R 或 D。已回答问题沿用检查点，不重复询问。只有用户明确同意才能改变原决定。已确定的等价修复无需新问答。
- 替换 payload 为完整的规划结果后再 finish。例如：
  `{"runtime":{"main":{"model":null,"effort":null,"source":"实际来源"}},"checkedDecisions":["D1","D2"],"handled":{"F1":"按 D2 调整原限制","F2":"复用已有接口"},"revisions":{"F1":{"kind":"conflict","decision":"D2","conflicts":["D1"]},"F2":{"kind":"equivalent"}}}`。有 PA 报告时另加 advisorResponse。
- 旧自动流程没有 contract=2，按旧检查点继续。新的独立评审遵循最新评审规则。
