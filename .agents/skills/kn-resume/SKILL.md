---
name: kn-resume
description: "恢复已暂停或意外中断的 KN 任务，检查变更归属并接续未完成的工作。 仅在用户明确调用 $kn-resume 时使用。"
---

# KN · 恢复任务

本次只执行 `$kn-resume`。可附加任务 ID。恢复前核对工作区和任务所有权。
在工作目录向上定位本技能所属的 `.agents`，其父目录为项目根目录。
先阅读 [统一协议](../../kn/workflows/protocol.md) 和 [本命令流程](../../kn/workflows/recovery.md)，再从项目根目录执行。
内部动作名为 `resume`。以脚本返回的状态和命令列表为准，失败时停止，不用手工改状态绕过校验。完成后按统一协议给出回执。
