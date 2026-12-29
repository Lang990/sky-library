<div align="center">
  <img src="tools/mac/Icon.svg" alt="" width="92" />
  <h1>Sky Library · 天文文献库</h1>
  <p>在 Windows 和 macOS 上离线查阅彗星、活跃小天体和月球撞击闪光研究。</p>
  <p><a href="https://github.com/Lang990/sky-library/releases/tag/v0.2.0"><strong>下载试用版</strong></a> · <a href="docs/engine.md">更新自己的文献库</a> · <a href="https://github.com/Lang990/sky-library/issues">反馈问题</a></p>
</div>

![Sky Library 的三栏阅读界面，左侧选择分库，中间选择文献，右侧查看中文导读、研究来源及笔记](docs/preview.jpg)

## 选择下载包

[打开 v0.2.0 发布页](https://github.com/Lang990/sky-library/releases/tag/v0.2.0)，在 **Assets** 中下载一个 ZIP。先完整解压，保留里面的文件夹结构。日常阅读无需 Python、Codex、GitHub 账号或 ADS Token。

| 平台 | 文件 | 打开方式 |
|---|---|---|
| Windows 10 / 11，x64 | [Windows 桌面版](https://github.com/Lang990/sky-library/releases/download/v0.2.0/SkyLibrary-0.2.0-Windows-x64.zip) | 双击 `SkyLibrary.exe` |
| macOS 13 或更新版本，Apple 芯片及 Intel | [Mac 通用版](https://github.com/Lang990/sky-library/releases/download/v0.2.0/SkyLibrary-0.2.0-macOS-universal.zip) | 打开 `Sky Library.app` |
| 现代桌面浏览器 | [离线网页版](https://github.com/Lang990/sky-library/releases/download/v0.2.0/SkyLibrary-0.2.0-Portable.zip) | 用浏览器打开 `index.html` |

Windows 版使用 .NET Framework 4.8 和 [Microsoft Edge WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。Windows 版未签名，Mac 版使用临时签名，尚未经过 Apple 公证。如果系统阻止启动，请使用离线网页版，无需降低系统安全设置。GitHub 自动附带的 Source code 需要自行构建。

## 每周更新文献

v0.2.0 提供 **文献更新 → 检查更新 → 下载并更新 → 重新载入**。仅下载本机缺少的数据，支持一次补齐多周、同周修订、历史补录和离线回退。笔记、收藏和本地 PDF 关联保存在独立位置，不随题录更新。

旧版 v0.1.0 需要升级一次。桌面版请沿用原系统账户。网页版请保留原浏览器和文件路径，更换环境前导出阅读记录并保留 PDF 原件。[查看更新方法、故障恢复和每周发布步骤](docs/updates.md)

## 从一个天体开始

1. 在三栏阅读中输入 **67P**、**3I/ATLAS** 或作者名，结合年份和文献类型缩小范围。在右侧查看中文导读、版本与来源、原文入口。
2. 进入天体专题对照历年研究。彗星周报可以直接选择年份和周次。月闪、月闪模拟和小天体学位论文各有独立入口。
3. 收藏、加标签、标记待读，或关联自己拥有的 PDF。通过统计分析与年度分布检查样本构成，点击图表回到相应文献。

**阅读记录只保存在当前设备。** 换设备、升级软件或清理浏览器前请导出阅读记录 JSON，并在新环境导入。PDF 正文不随 JSON 导出，请保留自己的文件。不同应用或浏览器的笔记不会自动同步。外部原文与更新检索需要网络。

## 数据快照

内置第 0 批整理到 2026 年第 52 周，共 **5,600 项**独立文献及研究资料，关联 **8,164 条**事件。收录 1,469 期小天体周报、282 篇小天体学位论文和 367 条月闪资料，其中 101 条涉及模拟。各栏目有交叉，同一份研究也可能在不同周首发和出版。

目录可以辅助查阅，不能保证查全。预印本、会议、数据集、天文通报和正式出版有不同标记。仅能确定年份或月份的资料单独归档。请按原文核对结论和引用信息。

## 从源码运行

从项目根目录执行，使用 Python 3.10 或以上。以下命令只使用 Python 标准库。Windows 可把 `python3` 换为 `py -3`。

```sh
python3 cometbot.py build
python3 cometbot.py validate
```

完成后双击 `index.html`。构建会生成离线网页数据和 SQLite 目录。阅读器随版本提供数据快照，维护者可联网检索后核读条目，导入并重新构建。[检索与导入指南](docs/engine.md) · [构建桌面应用、测试及发布](docs/build.md)

## 参与项目

欢迎通过 Issues 提交遗漏、日期订正和功能建议。请附 DOI、arXiv 编号或机构公开链接，说明依据。请勿提交个人笔记、密钥、论文全文或未经核对的检索草稿。提交代码前请执行自动测试。

代码和自制图标使用 [MIT 许可](LICENSE)。文献数据及第三方资料见[数据说明](DATA.md)。Windows 包包含 Microsoft WebView2 组件和随附许可。

---

**English** · Sky Library is a Chinese-language, offline-first desktop reader for comet, active small-body and lunar impact flash literature. Download a [prebuilt ZIP](https://github.com/Lang990/sky-library/releases/tag/v0.2.0), extract the entire folder, then start the app or open `index.html` in the portable edition. Choose 文献更新 to check for incremental bibliography updates. No account is required for reading. Notes stay on your device. Source code is MIT licensed. See [data terms](DATA.md) for the bibliography.
