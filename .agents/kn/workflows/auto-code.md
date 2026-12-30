# 自动实现

只在用户明确调用 $kn-auto-code 时开启。已有未结束的自动实现时按[恢复交接](recovery.md)接续。没有操作时不派评、不改文件。当前规划、需求轮次和任务保持不变。

## 启动前

1. 按[统一协议](protocol.md)查 status 和最新 next。核对当前需求、决定和补充说明。若要增加业务目标或改变已确认约定，先提示用 $kn-plan。若首步应为评审，用户却要求先改，提示用 $kn-code。两种情况均不启动。不能只依靠脚本识别自然语言。需要澄清时先问，不猜测。
2. 以一个参数原样传入可选说明，运行一次 `CLI auto-code`。显式要求实测的入口在这一次进程环境 KN_AUTO_CODE_TARGETS 中用逗号分隔（cli、api、library、playwright、other）。若已有阻塞且不能确认旧证据覆盖新增核验场景，同次设置 KN_AUTO_CODE_REVIEW=1 先重评。不要全局设置。已有外改先确认归属，未确认时停止写入。恢复或确认后重新读取 operation.action，原修复依据已失效时先评审。
3. 从 autoCode.input 读取本次说明。向评审者提供中立的核验要求，将修复约束留给实现步骤。不能把说明当作新增需求、重复追加到决定或附带用户期望的评审结论。不得从旧评审中挑选部分缺陷跳过其余阻塞。

## 按返回的 operation 工作

- code 按[实现流程](code.md)执行，保持同一行为约束。每个未关闭的代码阻塞都须记录 handled，逐项写实际修复依据或反证。既有实现如已改动，先查检查点与当前现场。不得覆盖用户修改或把归属确认当作修改授权。
- review-code 按[评审流程](review.md)新建五位独立评审者，恢复已登记评审时接续原角色。保持全局检查、独立初审、证据复核、必测入口、Playwright 和仲裁要求。相同根因、触发条件、机制及错误结果均复现时，沿用原 F 和 key，明确记录 persistent 与失败证据。仅表述不同可沿用原 trigger、mechanism 和 impact。不同情形不能为了计数强行归为同一缺陷。
- 每次 finish 后先看 operation。仍有操作只简报当前版本、阻塞、已完成完整评审次数和下一步，再按新的操作编号继续。不要另发命令或自动归档、推送。需要用户决定时沿用 ask / answer，不能把等待算作完成。评审不可用按原协议登记 unavailable。权限、外部变化或证据异常时保留检查点，不绕过校验。

## 同一修复连续无效

operation.diagnosis 存在时先按[修复策略](code.md#收敛分析后的首次编辑)执行。若 diagnosis.failed 有记录，逐项对照最近两次实际做法与独立复现结果。按[顾问协议](advisor.md)处理 CA，缺失如实登记。必须有实质不同的可行方案，说明为什么原修法失效、将改变的机制、用原失败输入如何验证。不得仅改文字重试。

有新方案用原 repair 步骤登记。无新方案时保持工作区不变，把以下对象写入 operation.payload 后运行一次 `CLI repair <operation.id>`。示例中的运行配置按真实来源填写，已完成 CA 时另附 advisorResponse，需重核时另附 rechecked。

```json
{"runtime":{"main":{"model":null,"effort":null,"source":"未知"}},"analysis":"两种写入修正均无法恢复解析时丢失的数字","stop":"尚无法取得原始输入，缺少可验证的新方案"}
```

## 停止

以 autoCode.reviews 为准，最多三次新完整评审。无阻塞且完整为 ready，有缺口为 incomplete，第三次完整评审仍阻塞为 limit，无新方案为 stalled，规划外改失效为 plan-changed。结束时直接展示返回的十节 reviewMarkdown，含各步链接、推理配置、停止原因与最新菜单。缺少有效评审结果时说明当前依据与恢复办法，不能重放旧结论。
