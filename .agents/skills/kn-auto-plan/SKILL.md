---
name: kn-auto-plan
description: "仅在明确调用 $kn-auto-plan 时自动制定、独立评审和修订规划。每次最多完成三次评审，具备实施条件即停止，不编写业务代码。"
---

# KN · 自动规划

在工作目录向上定位本技能所属的 `.agents`，以其父目录为项目根。先读[统一协议](../../kn/workflows/protocol.md)和[自动规划流程](../../kn/workflows/auto-plan.md)。
仅启动一次内部动作 `auto-plan`。未绑定、实现后无探索成果或规划被外改时须提供内容。可移交的探索成果由脚本自动纳入首份规划，不重复输入或复用旧结论。
本次命令包含多次内部步骤。按脚本返回的 operation.action 继续，每次评审新建四位独立子 Agent，按需另行仲裁。只写任务资料。
