# LumiCode

LumiCode 是一款 Windows 桌面 AI 编程工作台。你可以在同一个窗口管理多个项目和会话，也可以把对话缩成悬浮小窗，边做其他工作边查看进度、回复消息。

**[下载 Windows x64 独立安装包](https://github.com/Anking8704/LumiCode/releases/download/v0.1.17/LumiCode-0.1.17-x64.exe)** · [版本记录与校验文件](https://github.com/Anking8704/LumiCode/releases)

## 第一次使用

1. 安装后选择界面语言，按引导连接自己的模型服务商，再选新对话使用的默认模型。也可以跳过引导，稍后在「设置 → 通用」里完成。
2. 打开一个项目，或者直接开始对话。左侧优先显示工作中的会话，右侧可以查看模型、任务进度和资源使用情况。
3. 点发送键旁的「小窗」或按 `Ctrl + Shift + M`，就可以在其他窗口上方查看和回复对话。

## 设置协作

点击输入框旁的「协作」按钮启用或关闭多智能体协作。点旁边的下拉箭头，选择一个可用模型，填入它负责的工作并添加。对于有多档推理强度的模型，点击「新增强度」可以给同一个模型安排另一类工作。

例如，把日常小修分给 Medium，把复杂改动的审查分给 High。每档都能单独启用、停用或删除。可用档位取决于服务商和模型，子代理可能额外消耗模型额度。

## 下载与校验

本仓库用于发布 Windows 独立安装包及其 SHA-256 校验文件。安装包未进行代码签名。下载后，可以在文件所在目录打开 PowerShell，计算校验值并与同一版本发布页上的 SHA-256 比对。

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\LumiCode-0.1.17-x64.exe
```

LumiCode 基于 [T3 Code](https://t3.codes/) 定制开发，保留了[上游 MIT 许可](LICENSE-T3.txt)。
