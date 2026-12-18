# v0.3.0

Skill Manager 更名为 Agent Resource Manager。现在可以在一个窗口里查找 Skill、管理独立工具、查看客户端连接和处理更新。

## 主要变化

- 总览汇集收藏、任务和来源。按 Ctrl+K 打开快捷入口，点击 Skill 名称阅读说明，常用命令集中在「操作」菜单。
- 支持多个自动导入目录。目录改名后可核对新路径，也可以仅移除管理记录，保留原文件。已处理的变化会退出待办。
- 设置按用途分组。顶部侧栏开关位置固定，分类使用彩色标记，操作记录先显示最近摘要。改善窄窗口搜索、焦点提示和减少动效时的体验。
- 大型技能库减少重复排序和检查时的数据传输。保留分类、收藏、文件选择、上传预览和本地改动保护。
- 提供工具登记、本地 MCP、场景、维护时段、更新预览及分级卸载。运行与配置变更沿用本地授权。

## 下载与升级

需要 Windows x64 和 Microsoft Edge WebView2 Runtime。请按用途选择一个程序包。

- **安装版** `Agent_Resource_Manager_v0.3.0_windows_x64_setup.exe`。若正在使用旧版，请先从「？」菜单完全退出管理器。升级后在「设置 → 保存位置」核对原有管理库。
- **便携版** `Agent_Resource_Manager_v0.3.0_windows_x64_portable.zip`。完整解压到新目录，运行 `app/agent-resource-manager.exe`。全新便携库默认在包根目录的 `data` 保存管理数据。保留已有库和自定义路径文件。
- **开发与校验** 源码包、`SOURCE_MANIFEST.json` 和 `SHA256SUMS.txt` 随附。程序及安装器未做代码签名。可用 PowerShell 的 `Get-FileHash -Algorithm SHA256` 核对下载文件。详细步骤见随附的 `USER_GUIDE.md`。

## 验证范围

[Windows 稳定性测试](https://github.com/Zerozero05/Agent_Resource_Manager/actions/runs/50383930647)使用同一运行逻辑的开发候选、1,000 个合成 Skill 和 100 个工具。复用同一程序换环境后完成 30 分 12 秒，61 轮操作和 31 次检查，末段内存增长 0.341 MiB/分钟，空闲 CPU P95 为 0.128%。该轮未产生非空内容缓存负载。实体双屏跨缩放仍待实测。
