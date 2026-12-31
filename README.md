<div align="center">
  <img src="tools/mac/Icon.svg" alt="" width="92" />
  <h1>天文文献库 · Sky Library</h1>
  <p>在 Windows 和 macOS 上离线阅读、联网搜索，按自己的关键词整理每周文献。</p>
  <p><a href="https://github.com/Lang990/sky-library/releases/tag/v0.3.5"><strong>下载试用版</strong></a> · <a href="docs/search.md">每周检索指南</a> · <a href="https://github.com/Lang990/sky-library/issues">反馈问题</a></p>
</div>

![Sky Library 的三栏阅读界面，左侧选择分库，中间选择文献，右侧查看中文导读、研究来源及笔记](docs/preview.jpg)

## 下载 v0.3.5 试用版

从[发布页](https://github.com/Lang990/sky-library/releases/tag/v0.3.5)选择一个 ZIP，完整解压。桌面版整合了每周检索、公共题录和软件更新。无需单独安装搜索工具，也无需 Python、GitHub 账号、Codex 或 ADS 令牌。

| 平台 | 下载 | 解压后打开 |
|---|---|---|
| Windows 10 / 11 x64 | [Windows 桌面版](https://github.com/Lang990/sky-library/releases/download/v0.3.5/SkyLibrary-0.3.5-Windows-x64.zip) | `SkyLibrary.exe`，保留相邻文件和 `Library` 文件夹 |
| macOS 13 及以上，Apple 芯片或 Intel | [Mac 通用版](https://github.com/Lang990/sky-library/releases/download/v0.3.5/SkyLibrary-0.3.5-macOS-universal.zip) | `天文文献库.app` |
| 现代桌面浏览器 | [便携网页版](https://github.com/Lang990/sky-library/releases/download/v0.3.5/SkyLibrary-0.3.5-Portable.zip) | `index.html`，保留同目录的所有资源 |

Windows 版使用 .NET Framework 4.8 和 [Microsoft Edge WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。Windows 版未签名，Mac 版使用本地签名，尚未经过 Apple 公证。系统拦截时可使用便携网页版。浏览器可能限制联网检索或本地保存。GitHub 自动附带的 Source code 需要自行构建。

**v0.3.2 及更早版本请先手动升级一次。** 先导出阅读记录，保留 PDF 原件，退出旧版，再完整解压新版。沿用原系统账户打开新版。Mac 的 `Sky Library.app` 更名为 `天文文献库.app`，应用标识和存储目录不变。Windows 沿用原 WebView2 用户目录。核对收藏和笔记后再移除旧程序。网页版请使用原浏览器、用户配置和文件路径。[升级与恢复说明](docs/updates.md)

## 同一个程序，保留自己的资料

所有桌面用户通过同一更新通道获得新版。在同一台电脑上，只需安装一份天文文献库。内置题录、在线公共增量、本机研究库、笔记及检索记录分别保存，统一显示。普通用户无需配置研究库。使用本机研究库的用户也可以从更新中心直接升级。

[查看资料位置与每周更新方法](docs/local-library.md)

## 文献工具与资料保护

[查看文献工具使用说明](docs/research.md) · [本次更新说明](releases/0.3.5.md)

在「文献工具」中检查馆藏、核对出版事件、按项目整理文献、交换题录、检索 PDF 文字和记录页码批注。内置公开题录保持 5,600 项，5 篇论文的出版信息以只读方式补充。

## 以后怎样更新软件

在 Mac 或 Windows 桌面版打开 **更新中心 → 软件更新 → 检查软件更新**。有新版时，先看版本说明和大小，再点 **下载并安装**。软件核对更新清单签名和下载文件，确认重启后在原位置安装。默认手动检查。勾选「启动时检查新版」后每天最多自动检查一次，仍需本人确认安装。

请将应用完整解压到自己可写的文件夹。Mac 如遇只读或临时运行位置，请先退出，再将应用移到个人「应用程序」文件夹。Windows 请保留解压出的整个目录。便携网页版需手动替换文件。[查看升级和恢复步骤](docs/updates.md)

## 选择功能

| 我想做什么 | 在应用中选择 | 结果保存在哪里 |
|---|---|---|
| 临时查一个天体、题名或其他学科的关键词 | **联网搜索** | 查询 arXiv 和 Crossref，临时显示结果，可对照库内题录 |
| 自己查上周的论文，筛选后留在本机 | **每周检索** | 可查论文、通报、电报、月闪机构消息和学位论文，逐项确认收录 |
| 获取维护者核读后发布的题录与订正 | **更新中心 → 公共题录** | 只下载缺失批次，重新载入后生效，支持题录回退 |
| 安装新版桌面应用 | **更新中心 → 软件更新** | 核对签名和安装包，确认后重启，沿用本机个人资料 |

**自己更新一周文献**，打开「每周检索」→「回到上周」→「检索上周」。核对候选的日期和来源，勾选后点「收录所选」。升级前的未完成任务可以继续，新检索会将上一轮结果归档，并将有余页的未完成任务放入续查列表。

**复核同一周**，点击「继续未完成检索」重试失败页，点击「继续后续分页」读取余页。重新检索后，展开「检索历史与同周对比」即可查看新增、未再命中和版本合并。日期待核与关联不确定的候选有独立分组。零失败仍可能有未读页。

默认词覆盖彗星、活跃小天体、半人马、星际天体、月闪与模拟等方向。可按组改词，也可切换到「仅自定义词（保留排除词）」。ADS 提供网页复核链接，点击后由浏览器打开。Codex 可另行协助核读，应用不内置模型，也不会自动发布个人收录。

[查看检索示例和收录方法](docs/search.md) · [了解文献更新和每周发布](docs/updates.md)

## 从一个天体开始

1. 在三栏阅读中输入 **67P**、**3I/ATLAS** 或作者名，结合年份和文献类型缩小范围。在右侧查看中文导读、版本与来源、原文入口。
2. 进入天体专题对照历年研究。彗星周报可以直接选择年份和周次。月闪、月闪模拟和小天体学位论文各有独立入口。
3. 收藏、加标签、标记待读，或关联自己拥有的 PDF。通过统计分析与年度分布检查样本构成，点击图表回到相应文献。

**阅读记录只保存在当前设备。** 换设备前请在「备份与迁移」导出私人备份，按需勾选 PDF，保管所有未加密的分卷。在新设备按顺序导入并核对。仅导出阅读记录时不含 PDF。不同应用或浏览器的笔记不会自动同步。打开外部原文、检索新文献和下载更新需要网络。

## 数据快照

内置第 0 批整理到 2026 年第 52 周，共 **5,600 项**独立文献及研究资料，基线关联 **8,164 条**事件。叠加本版的出版订正后显示 **8,168 条**，包括 4 个新增的正式发表日期。收录 1,469 期小天体周报、282 篇小天体学位论文和 367 条月闪资料，其中 101 条涉及模拟。各栏目有交叉，同一份研究也可能在不同周首发和出版。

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

**English** · Sky Library is a Chinese-language desktop reader for comet, active small-body and lunar impact flash research. Extract one [v0.3.5 package](https://github.com/Lang990/sky-library/releases/tag/v0.3.5) and open `天文文献库.app` on Mac, `SkyLibrary.exe` on Windows or `index.html` in a browser. Use 联网搜索 for a one-off search, 每周检索 to review a week with your own keywords, and 更新中心 for catalogue and desktop software updates. Users of v0.3.2 or earlier need to upgrade manually once. Notes stay on your device. The code is MIT licensed. See [data terms](DATA.md) for the bibliography.
