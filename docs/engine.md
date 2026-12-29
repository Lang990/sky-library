# 维护自己的文献库

在桌面软件里[联网搜索和每周检索](search.md)无需 Python。本页面向需要核读、编辑和构建公开题录的维护者。请在可写的**源码副本**中维护自己的数据，避免用新版安装包覆盖个人资料。所有示例都从项目根目录执行，使用 Python 3.10 或更高版本。Windows PowerShell 中将 `python3` 换成 `py -3`。

## 从源码构建

```sh
python3 cometbot.py build
python3 cometbot.py validate
```

构建读取 `data/reports.json`、`data/lunar.json` 和 `data/theses.json`，并在存在时读取 `data/periods.json` 及 `data/coverage-evidence.json`。运行后重新打开本目录的 `index.html`，即可使用新的网页数据。已下载的独立应用包内置的副本不会因此自动更新。

## 软件检索、Codex 和维护命令如何配合

软件默认词组见 [weekly-presets.js](../weekly-presets.js)。用户在界面里保存的修改留在本机，下面的命令行采集器有独立的查询逻辑。两者可用的来源、分页和日期筛选会有差异。若要让 Codex 复核同一周，请一并指定周一至周日的日期、所选来源、实际使用的关键词和未完成的分页。仅提供必要信息即可。

Codex 是可选的外部工具。应用不内置模型，运行检索不会自动调用 Codex 或向 GitHub 上传结果。公开题录要经过核读与校验，详见[增量发布步骤](updates.md)。

## 发现彗星与小天体候选

```sh
python3 cometbot.py collect
python3 cometbot.py collect --start 2026-12-21 --end 2026-12-27 --output drafts/search.json
```

第一条按上海时区选上一个完整的周一到周日。第二条指定日期和文件名，起止日应在同一个 ISO 周。可以用 `--timezone UTC` 或 `--run-date 2026-12-28` 改变默认日期计算。Windows 缺少时区数据库时，上海时间按 UTC+8 处理。其他时区如有需要可另装 `tzdata`。

- 候选文件默认写入 `drafts/`，文件名含日期。不会覆盖既有文件或自动改动正式库。
- 联网查询 arXiv 和 NASA ADS。按天体类别、研究主题、编号和别名检索，通过 Crossref 核对 DOI。部分来源受限时尝试用 DataCite 补查 arXiv 登记信息。较早的文献只检索 arXiv 首次提交。
- 设定 `ADS_API_TOKEN` 环境变量后可使用 ADS API。没有令牌时尝试公开结果页。页面验证、接口限流和登记滞后都会造成遗漏。可选的 `COMET_BOT_CONTACT` 会作为请求中的联系信息，请勿填写密码。程序不自动读取 .env 文件。
- 先看输出的 `status` 和 `audit`，再核对 `relevantCandidates` 和 `weekEventsAfterHistoryDiff`。候选中可能有原文摘要、误命中和重复版本，建议在本机私下核读，避免将草稿加入发布包。工具不发送论文给第三方摘要模型。

## 手工核读后增补一个星期

将需要收录的论文逐篇核读，填写自己撰写的题名、摘要、总结与创新点。只采用可精确到日的首发、出版或通报日期。在 `drafts/reviewed.json` 保存如下结构。下方是**虚构的格式示例**，仅用于预览测试。

```json
{
  "weekStart": "2025-12-29",
  "articles": [
    {
      "title": "Demo observation of a comet",
      "zhTitle": "彗星观测示例",
      "authors": "Demo Team",
      "journal": "Demo Observatory",
      "date": "2026-01-02",
      "category": "core",
      "publicationType": "report",
      "recordUrl": "https://example.org/demo",
      "abstract": "此条仅展示表单结构。",
      "summary": "实际入库时请说明研究方法、发现及限制。",
      "innovation": ["实际入库时概括公开来源能支持的贡献。"],
      "tags": ["演示"]
    }
  ]
}
```

```sh
python3 cometbot.py import-week --input drafts/reviewed.json
```

第一条命令只预览。换成核读过的真实资料、确认预览符合预期后再执行写入。

```sh
python3 cometbot.py import-week --input drafts/reviewed.json --apply
python3 cometbot.py validate
```

- `weekStart` 是周一，`articles` 中的日期均应落在该周。分类为 `core` 彗星与奥尔特云、`interstellar` 星际天体、`mainbelt` 主带彗星与活跃小天体、`method` 观测方法与工具。
- 至少提供一个可核实标识，可用 `doi`、`arxivId` 或不含账号和凭据的 HTTPS `recordUrl`。正式发表还需提供出版 DOI 或机构链接。arXiv 仅接受基础编号或 v1，修订稿不会再建一张周报卡片。后续正式发表时可沿用原 arXiv 基础编号，并填写期刊 DOI 和正式出版日期。
- 允许的 `publicationType` 有 `preprint`、`accepted-manuscript`、`journal-article`、`conference-abstract`、`proceedings-article`、`report`、`dataset`、`software`、`circular`、`telegram`、`erratum`。同一周同一研究只交一项，重复导入不会覆盖同周已有卡片。
- 此入口仅用于彗星及小天体周报。月闪和学位论文请分别参照 `data/lunar.json` 和 `data/theses.json` 的结构编辑，再执行构建、校验。仅有年月的资料请使用年月归档。手动编辑前先运行备份命令。

## 备份与恢复

```sh
python3 cometbot.py backup create
python3 cometbot.py backup list
python3 cometbot.py backup verify
python3 cometbot.py backup restore 1 --output ../recovered-sky-library
```

每次构建完成和实际导入前均在 `.library-backups/` 保存去重快照，最近三个不同版本另存独立 ZIP。恢复命令中的 `1` 换成列表所示的版本号。目标路径应尚不存在。恢复会将源数据和部分网页文件取回到新目录，不会覆盖当前文献库。可在另一份同版本源码中换入已恢复的 `data/*.json` 后重新构建。备份不含浏览器或独立应用中的私人笔记、标签、阅读状态和检索草稿。请另外导出需要保留的资料。

需要维护时使用 `backup maintain --dry-run` 预览，再运行 `backup maintain`。Windows 跳过 Python 测试缓存清理，增量备份及轮换仍可用。
