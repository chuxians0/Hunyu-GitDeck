# 混屿项目提交台 Hunyu GitDeck

GitHub 项目一览，看清哪些没提交，一键提交并推送。VS Code 质感界面（活动栏、源代码管理侧栏、标签页、面包屑、差异预览、底部输出面板、深青绿状态栏、亮暗双主题），中文 MiSans，英文与代码 JetBrains Mono。

## 功能

- 首次启动选项目总文件夹，记住位置，第二次直达；设置里可改总文件夹和 GitHub 用户名。
- 从 GitHub API 拉仓库列表（名称、公开/私有、语言、最近推送、描述、默认分支）。私有仓库需要在设置里填令牌（只存 Windows 凭据管理器，不明文落盘），或复用本机已登录的 gh CLI；没填令牌时只显示公开仓库并如实提示。注意生成 Fine-grained 令牌须选 All repositories，并点 Add permissions 加 Metadata（Read-only）和 Contents（Read-only）两项；只选 All repositories 不加权限看不到私有仓，工具会如实警告。
- 扫描总文件夹下两层内的 Git 仓库，按 remote 与 GitHub 仓库匹配，状态分：已同步 / 待提交 / 已提交未推送 / 本地未关联。未关联仓库可一键克隆、勾选后批量克隆全部，或关联已有文件夹。侧边栏字号可在设置里调（小/中/大）。
- 选中仓库看更改文件列表（M/U/D/A 标记），逐项勾选，点文件看带行号的差异预览；写提交说明后「提交并推送」或「仅提交」，推送前弹确认，绝不强制推送，失败如实显示 Git 输出。
- Ctrl+P 快速打开仓库，Ctrl+Shift+P 命令面板，Ctrl+R 刷新；输出面板实时显示执行的 Git 命令。
- 所有 Git 操作走系统 Git；检测不到 Git 时界面会提示安装。

## 安装

从 [Releases](https://github.com/chuxians0/Hunyu-GitDeck/releases) 下载带版本号的 `Hunyu-GitDeck_0.1.1_x64-setup.exe` 双击安装。如遇 SmartScreen 提示，点「更多信息 → 仍要运行」。

## 字体与许可证

- 中文 MiSans（小米官方字体，全局免费商用，见 hyperos.mi.com/font），以子集 woff2 内嵌于 `ui/fonts/misans/`。
- 英文/代码 JetBrains Mono，SIL Open Font License 1.1，许可证见 `ui/fonts/JetBrainsMono-OFL.txt`。
- 本项目 MIT 许可证，见 `LICENSE`。

© 2026 混屿工作室 · chuxians，个人开源项目，完全免费。收费卖本工具的一律是骗子，请只从本仓库下载。
