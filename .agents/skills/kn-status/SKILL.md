---
name: kn-status
description: "只读查看 KN 任务绑定、版本、未决问题、中断位置和可执行的命令。 仅在用户明确调用 $kn-status 时使用。"
---

# KN · 查看状态

本次只执行 `$kn-status`。不接受参数。只运行 status，不恢复或创建任务。
在工作目录向上定位本技能所属的 `.agents`，其父目录为项目根目录。
先阅读 [统一协议](../../kn/workflows/protocol.md) 和 [本命令流程](../../kn/workflows/recovery.md)，再从项目根目录执行。
内部动作名为 `status`。以脚本返回的状态和命令列表为准，失败时停止，不用手工改状态绕过校验。完成后按统一协议给出回执。
