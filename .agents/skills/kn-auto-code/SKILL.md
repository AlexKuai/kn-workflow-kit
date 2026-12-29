---
name: kn-auto-code
description: "仅在明确调用 $kn-auto-code 时按已有规划自动实现、独立评审和修复。待评实现先评审，最多三次完整评审，手动归档。"
---

# KN · 自动实现

在工作目录向上定位本技能所属的 `.agents`，以其父目录为项目根。先读[统一协议](../../kn/workflows/protocol.md)和[自动实现流程](../../kn/workflows/auto-code.md)。
仅启动一次内部动作 `auto-code`。可附加实现约束或修复说明。只在已绑定任务的许可阶段启动，按返回的 operation 继续。每次评审新建五位独立评审者。不得自动归档或提交。
