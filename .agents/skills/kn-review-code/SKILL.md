---
name: kn-review-code
description: "用五位全新独立子 Agent 复核任务累计代码变更，网页应用再用 Playwright 验证。 仅在用户明确调用 $kn-review-code 时使用。"
---

# KN · 评审代码

本次只执行 `$kn-review-code`。可附加关注点或事实。评审对象是代码。固定创建五位全新独立子 Agent，按角色分批或并行执行，必须独立评审，不自行修改。
在工作目录向上定位本技能所属的 `.agents`，其父目录为项目根目录。
发起决策问答前先读协议、执行入口并用 `ask` 登记，即使用户要求先提问也要先保存问题。收到回答后用 `answer` 接续原操作。
先阅读 [统一协议](../../kn/workflows/protocol.md) 和 [本命令流程](../../kn/workflows/review.md)，再从项目根目录执行。
内部动作名为 `review-code`。以脚本返回的状态和命令列表为准，失败时停止，不用手工改状态绕过校验。完成后按统一协议给出回执。
