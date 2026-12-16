# 代码评审清单

按指派的一个角色独立工作，各自先查关键失败路径，再检查相关工程建议。禁止自动修复。以下原文节选见[来源与许可](../licenses/复用对照.md)。

- CR1 需求符合性。拆解 R 和 D，核对每个 P 与实际分支和可观察结果，双向检查漏做、越界、与决定相悖之处。独立追踪调用者，不能根据作者自述下结论。
- CR2 正确性与反例。逐个核对 C，跟踪输入到持久化和输出。尝试错误输入、重复执行、并发交错、失败恢复、资源生命周期和兼容路径。对照基线复现并尝试证伪。数据路径适用时使用 gstack 检查项：
  - TOCTOU races: check-then-set patterns that should be atomic `WHERE` + `update_all`
  - find-or-create without unique DB index — concurrent calls can create duplicates
- CR3 工程质量。结合已有项目约定检查职责、重复、复杂度、接口兼容、依赖方向、异步阻塞和资源清理。风格偏好仅作建议。使用 Superpowers 检查项：
  - Does each file have one clear responsibility with a well-defined interface?
  - Are units decomposed so they can be understood and tested independently?
- CR4 测试有效性。独立运行有辨别力的测试，核对是否调用真实目标、断言能否抓住错误。构造反例，不改产品或测试。记录命令、结果与缺口。
- CR5 实际效果。按每类入口亲自操作，记录 runs 及原始证据。CLI 核对输入、输出、退出码；API 使用隔离服务核对请求、响应和状态变化；库通过公开导入验证调用者可见行为；其他入口给出等效实测。混合应用覆盖全部适用类型。初审必读[网页影响判断与验证清单](browser.md)，独立提交 browserImpact，复核时按全部必测入口补齐证据。gstack QA 原文：
  > Explore the selected surfaces and report reproducible behavior with evidence.

从任务起点审阅所有累计变化，含跨轮次、跳过评审、未提交和新建文件。按 changes 逐个对照当前内容与 original 指向的初始副本。没有副本时核实可见行为并说明限制；若无法完成必要比较，标记验证缺口。不要要求 Git。

1. 逐条核实原始需求、最新决定、当前规划和真实可观察结果，定位额外范围及遗漏。
2. 从公共入口和调用者追踪到实际分支、持久化及响应。检查边界值、错误恢复、并发、权限边界、兼容性和资源清理。找具体的输入和可观察的错误结果。
3. 检查测试是否真的执行目标分支、断言是否会因错误实现失败。按权限运行有辨别力的验证，给命令与实测结果，不能只复述实现者报告。
4. 需网页复现的发现填写 browser=true。CR5 对影响网页或影响不明的变更执行 Playwright 验证。对已修改问题和相邻路径做回归检查。旧问题在收到第二步材料后逐项用当前代码和运行结果核实。
5. 报告已检查、未检查、失败和不适用范围。具体缺陷按影响分级。设计偏好和非阻塞建议独立列出。
