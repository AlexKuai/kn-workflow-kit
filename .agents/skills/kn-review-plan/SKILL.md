---
name: kn-review-plan
description: "用全新独立子 Agent 检查当前规划的需求覆盖、可执行性和验收标准。 仅在用户明确调用 $kn-review-plan 时使用。"
---

# KN · 评审规划

本次只执行 `$kn-review-plan`。可附加关注点或事实。评审对象是规划。必须独立评审，不自行修订。
在工作目录向上定位本技能所属的 `.agents`，其父目录为项目根目录。
先阅读 [统一协议](../../kn/workflows/protocol.md) 和 [本命令流程](../../kn/workflows/review.md)，再从项目根目录执行。
内部动作名为 `review-plan`。以脚本返回的状态和命令列表为准，失败时停止，不用手工改状态绕过校验。完成后按统一协议给出回执。
