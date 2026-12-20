Agent Resource Manager 的 Windows x64 预发行版。侧栏可以按使用习惯整理，技能库和工具列表把低频操作收进菜单。日常使用仍可选择[稳定版 v0.3.0](https://github.com/Zerozero05/Agent_Resource_Manager/releases/tag/v0.3.0)。

## 这版有什么变化

- 在「设置 → 外观 → 自定义侧栏」调整顺序、隐藏部分页面。Ctrl+K 仍可打开隐藏的页面。侧栏收起或展开时，主导航图标保持原位。
- 在技能库按需展开筛选和视图菜单，把常用分类置顶。总览可显示置顶的 Skill、工具和最近打开的资源。操作记录保留撤销与重做。
- 工具详情分区加载，支持双向查看关联资源。搜索复用排序结果，长列表减少屏幕外排版。已核验的 GitHub 文件内容可以复用，缓存同时限制正文大小和条目数。
- Skill 所在目录改名或移走后，可在「变化」中重新定位。唯一同名候选也需要先预览、再确认。仅移除管理记录时保留原文件。
- 修正高缩放下的快捷键说明遮挡、分类排序和保存失败后的重复提示。

## 选择下载

需要 Windows x64 和 Microsoft Edge WebView2 Runtime。请先保存工作，从旧版右上角「？」菜单选择「完全退出管理器」。

- **推荐先试用便携版** `Agent_Resource_Manager_v0.3.1-dev.3_windows_x64_portable.zip`。完整解压到新的可写目录，运行 `app/agent-resource-manager.exe`。新目录默认使用包根目录下的 `data`，首次为空库属正常情况。请在「设置 → 保存位置」核对。试用结束后完全退出，再打开原版即可。
- **安装版** `Agent_Resource_Manager_v0.3.1-dev.3_windows_x64_setup.exe` 会更新当前用户的安装登记。需要保留原安装版时请选择便携包。沿用 v0.3.0 的管理库格式，新侧栏偏好可选，置顶记录只在当前库使用。请保留原数据目录和自定义路径文件。
- **源码与校验** 源码 ZIP、`SOURCE_MANIFEST.json`、`USER_GUIDE.md`、`RELEASE_NOTES.md` 和 `SHA256SUMS.txt` 随附。应用和安装器未做代码签名。可用 PowerShell 的 `Get-FileHash -Algorithm SHA256` 核对下载文件。

## 验证范围

[Windows 构建与测试](https://github.com/Zerozero05/Agent_Resource_Manager/actions/runs/50612460169)对应程序提交 [14c7198](https://github.com/Zerozero05/Agent_Resource_Manager/commit/14c7198378e17acd7b9464c0add72f491477f1b0)。安装、升级和首次启动的验证结果见同版 `SOURCE_MANIFEST.json`。

本地复查覆盖三种主题、56 组侧栏布局、85 组页面和 18 组操作。最后一次侧栏行高调整前，后台 Edge 在 1,000 个模拟 Skill 和 650 个模拟工具上完成 30 分钟、1,320 次操作，P95 为 42.78 毫秒。调整后复查了布局和短时性能。该长测使用模拟后台响应，未覆盖本版原生桌面整机长测、跨实体屏幕缩放或真实 GitHub 写入。
