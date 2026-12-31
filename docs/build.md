# 从源码构建天文文献库 v0.3.4

先运行 `python3 cometbot.py build` 和 `python3 cometbot.py validate`。源数据和生成物放在不同目录时，请保留原来的相对路径。代码检出后要先构建，Git 不保存生成的四个数据脚本和 SQLite 目录。

## 运行测试

建议 Python 3.12 和 Node.js 24。无需安装 npm 包。Windows 将 `python3` 替换为 `py -3`。

```sh
python3 -X utf8 -m unittest discover -s tests
node --test "tests/*.cjs"
python3 cometbot.py backup verify
python3 -m tools.weekly_update --verify
python3 tools/package.py portable
```

## Mac 通用应用

在 macOS 13 或以上安装 Xcode 命令行工具。以下步骤将读取公开页面资源，运行独立的 WebKit 测试应用，再编译两个架构，输出到 dist。可加 `--test --preview` 更新本页项目的界面预览。

```sh
python3 tools/build_reader.py --test
python3 tools/build_reader.py
python3 tools/package.py mac
```

默认输出 `dist/天文文献库.app`。可使用 `--identity` 指定自己的开发者签名。公证单独进行。正式程序沿用 `org.skylibrary.reader`。测试在临时目录读取应用副本，分开验证笔记、公开更新和本机周报。可选的 `SKY_LIVE_CHECK=1 python3 tools/build_reader.py --test` 会向检索来源发起真实请求，可能因网络或来源限流失败。

## Windows x64

从微软安装 .NET 10 SDK。运行目标是 .NET Framework 4.8，NuGet 锁文件固定编译引用和 WebView2 组件。以下命令在 PowerShell 中运行，打包时要能访问还原时的 NuGet 缓存。

```powershell
dotnet restore windows/SkyLibrary.csproj --locked-mode
dotnet build windows/SkyLibrary.csproj --no-restore -c Release
py -3 tools/package.py windows
Expand-Archive dist/SkyLibrary-0.3.4-Windows-x64.zip -DestinationPath dist/test
$p = Start-Process dist/test/SkyLibrary-0.3.4-Windows-x64/SkyLibrary.exe -ArgumentList '--smoke-test' -PassThru
if (-not $p.WaitForExit(120000) -or $p.ExitCode -ne 0) { throw 'Reader test failed' }
```

正常启动不添加测试参数。应用将本地目录映射到隔离的虚拟来源，不监听网络端口。正式阅读记录位于用户的 LocalAppData/SkyLibrary/WebView2 下。试用版未使用 Authenticode 证书。

## 版本发布

核对 `tools/package.py`、`tools/build_reader.py`、`windows/SkyLibrary.csproj`、`.github/workflows/preview.yml` 的版本号及 `releases/0.3.4.md` 的文件名。三个包均附带 `START-HERE.txt`，由 `docs/start.txt` 生成。在 GitHub Actions 查看 Windows 和 Mac 两个任务，下载包使用文件白名单构建。预发布工作流仅允许原始仓库的 main 分支创建指定版本，已有标签或版本不会被覆盖。发布前抽查题录、链接和日期边界，勿将私人数据、草稿、测试笔记或备份目录加入仓库。

首次发布桌面包后，按[软件清单签名与验证](software-release.md)发布对应的软件更新清单。为保证已有用户能继续升级，后续构建沿用同一份公钥。私钥应始终保存在仓库外，构建、测试和读者安装不需要私钥。

每周维护只需[发布文献增量](updates.md)，不需要改动安装包或重建基线。
