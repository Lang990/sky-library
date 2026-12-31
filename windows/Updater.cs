// SPDX-License-Identifier: MIT
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace SkyLibrary {
  // The short-lived installer is a copy of the running application. It uses
  // framework libraries only. No shell, executable URL or install path input.
  internal static partial class Updater {
    const string Prefix = ".sky-update-";
    const string Exe = "SkyLibrary.exe";
    static readonly string Home = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
    static readonly string[] NativeFiles = {
      Exe, "SkyLibrary.exe.config", "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll",
      "WebView2Loader.dll", "runtimes/win-x64/native/WebView2Loader.dll",
      "START-HERE.txt", "DATA.md", "LICENSE", "WebView2-LICENSE.txt", "WebView2-NOTICE.txt"
    };
    static readonly string[] Required = { "Library/index.html", "Library/boot.js", "Library/catalog-data.js" };
    static string confirmation;
    internal static bool Confirming => confirmation != null;

    static string EventName(string token, string kind) => @"Local\SkyLibrary-" + token + "-" + kind;
    static string Stage(string root, string token) => Path.Combine(root, Prefix + token);
    static string At(string root, string name) => Path.Combine(root, name.Replace('/', Path.DirectorySeparatorChar));

    [STAThread]
    static int Main(string[] args) {
      if (args.Length == 1 && args[0] == "--probe-update") {
        // No WebView2, network, installation or filesystem writes in this mode.
        try {
          var sample = SoftwareRelease.Verify(SoftwareRelease.Resource("SignedUpdateFixture"));
          return sample.Newer ? 2 : 0;
        } catch { return 2; }
      }
      if (args.Length == 2 && args[0] == "--apply-update") {
        try { return Install(int.Parse(args[1])); }
        catch { return 2; } // Parent sees the helper exit before committing.
      }
      if (args.Length == 2 && args[0] == "--confirm-update" && Guid.TryParseExact(args[1], "N", out _)) {
        try {
          using (EventWaitHandle.OpenExisting(EventName(args[1], "ready"))) confirmation = args[1];
        } catch (WaitHandleCannotBeOpenedException) { return 2; }
      }
      if (args.Length == 2 && args[0] == "--resume-update") {
        try { return Resume(int.Parse(args[1])); }
        catch { return 2; }
      }
      if (!Confirming && !(args.Length == 1 && args[0] == "--smoke-test")) {
        try { if (ResumeIfNeeded()) return 0; }
        catch {
          MessageBox.Show("上一次软件更新仍在进行，或恢复文件不可用。请先关闭其他窗口再打开。请保留原目录和备份。", "天文文献库");
          return 3;
        }
      }
      return LaunchReader(args);
    }

    // The EXE-only worker must be able to run without the WebView2 DLLs.
    [MethodImpl(MethodImplOptions.NoInlining)]
    static int LaunchReader(string[] args) => Reader.Launch(args);

    internal static void Confirm() {
      string token = confirmation;
      using (var ready = EventWaitHandle.OpenExisting(EventName(token, "ready"))) ready.Set();
      confirmation = null;
      // The installer's executable stays locked until it exits.
      Task.Run(() => {
        string stage = Stage(Home, token);
        for (int i = 0; i < 60 && Directory.Exists(stage); i++) {
          Thread.Sleep(500);
          try {
            Plain(stage);
            if (Directory.GetFileSystemEntries(stage).Length != 1) continue;
            string path = At(stage, Exe);
            Plain(path);
            if (AssemblyName.GetAssemblyName(path).Name != "SkyLibrary") return;
            File.Delete(path);
            Directory.Delete(stage);
          } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
      });
    }

    static Process Start(string folder, string args) {
      return Process.Start(new ProcessStartInfo(At(folder, Exe), args) {
        WorkingDirectory = folder, UseShellExecute = false
      });
    }

    static bool Wait(Process process, EventWaitHandle signal, int seconds) {
      var elapsed = Stopwatch.StartNew();
      while (elapsed.Elapsed.TotalSeconds < seconds) {
        if (signal.WaitOne(100)) return true;
        if (process.HasExited) return signal.WaitOne(0);
      }
      return false;
    }

    internal static async Task Prepare(byte[] manifest, byte[] archive) {
      string token = Guid.NewGuid().ToString("N");
      string stage = Stage(Home, token);
      if (!string.Equals(Assembly.GetExecutingAssembly().Location, At(Home, Exe), StringComparison.OrdinalIgnoreCase))
        throw new InvalidDataException();
      Plain(Home);
      if (Directory.Exists(stage)) throw new IOException();
      Directory.CreateDirectory(stage);
      Plain(stage);
      try {
        using (var staged = new EventWaitHandle(false, EventResetMode.ManualReset, EventName(token, "staged")))
        using (var commit = new EventWaitHandle(false, EventResetMode.ManualReset, EventName(token, "commit"))) {
          await Task.Run(() => {
            File.Copy(At(Home, Exe), At(stage, Exe));
            using (var f = File.Open(At(stage, "feed.json"), FileMode.CreateNew)) f.Write(manifest, 0, manifest.Length);
            using (var f = File.Open(At(stage, "package.zip"), FileMode.CreateNew)) f.Write(archive, 0, archive.Length);
          });
          using (var current = Process.GetCurrentProcess())
          using (var worker = Start(stage, "--apply-update " + current.Id)) {
            if (!await Task.Run(() => Wait(worker, staged, 45))) throw new InvalidDataException();
            commit.Set();
          }
        }
      } catch {
        try { Clean(stage, false); } catch { }
        throw;
      }
    }

    static void Plain(string path) {
      if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) throw new InvalidDataException();
    }

    static void CheckParents(string folder, string relative) {
      Plain(folder);
      string[] parts = relative.Split('/');
      for (int i = 0; i < parts.Length - 1; i++) {
        folder = Path.Combine(folder, parts[i]);
        if (Directory.Exists(folder)) Plain(folder);
      }
    }

    // Only paths emitted by tools/package.py are accepted. Unknown assets may
    // be added by a newer reader, but must never overwrite another local file.
    static bool Allowed(string relative) => NativeFiles.Contains(relative) || relative == "Library/index.html" ||
      Regex.IsMatch(relative, @"\ALibrary/(?!CON\.|PRN\.|AUX\.|NUL\.|COM[0-9]\.|LPT[0-9]\.)[a-z0-9][a-z0-9_-]{0,79}\.(?:js|css)\z",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    static List<string> Extract(string folder, byte[] bytes, SoftwareRelease release) {
      string prefix = release.Prefix + "/";
      var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
      var files = new List<string>();
      long expanded = 0;
      using (var zip = new ZipArchive(new MemoryStream(bytes, false), ZipArchiveMode.Read)) {
        if (zip.Entries.Count > 256) throw new InvalidDataException();
        foreach (var entry in zip.Entries) {
          if (!entry.FullName.StartsWith(prefix, StringComparison.Ordinal)) throw new InvalidDataException();
          string name = entry.FullName.Substring(prefix.Length);
          if (!Allowed(name) || !seen.Add(name) || entry.Length < 1 || entry.Length > SoftwareRelease.PackageLimit ||
              (expanded += entry.Length) > 300 * 1024 * 1024) throw new InvalidDataException();
          files.Add(name);
          string path = At(folder, name);
          CheckParents(folder, name);
          Directory.CreateDirectory(Path.GetDirectoryName(path));
          // Extract bytes as regular files only, never restore external attributes or links.
          using (var input = entry.Open())
          using (var output = File.Open(path, FileMode.CreateNew)) {
            var buffer = new byte[65536];
            int n;
            while ((n = input.Read(buffer, 0, buffer.Length)) > 0) {
              if (output.Length + n > entry.Length) throw new InvalidDataException();
              output.Write(buffer, 0, n);
            }
            if (output.Length != entry.Length) throw new InvalidDataException();
            output.Flush(true);
          }
        }
      }
      if (!NativeFiles.Concat(Required).All(name => files.Contains(name))) throw new InvalidDataException();
      var identity = AssemblyName.GetAssemblyName(At(folder, Exe));
      if (identity.Name != "SkyLibrary" || identity.Version.ToString(3) != release.version)
        throw new InvalidDataException();
      return files;
    }

    static void Preflight(string root, List<string> files) {
      var existing = new HashSet<string>(NativeFiles, StringComparer.OrdinalIgnoreCase);
      foreach (string name in SoftwareRelease.Read<string[]>(SoftwareRelease.Resource("ReaderAssets")))
        existing.Add("Library/" + name);
      foreach (string name in files) {
        CheckParents(root, name);
        string path = At(root, name);
        if (Directory.Exists(path)) throw new IOException();
        if (!File.Exists(path)) continue;
        Plain(path);
        if (!existing.Contains(name) || (File.GetAttributes(path) & FileAttributes.ReadOnly) != 0)
          throw new IOException();
      }
    }

    sealed class RecoveryRequired : IOException { }

    static void LaunchAndCheck(string root, string token) {
      using (var ready = new EventWaitHandle(false, EventResetMode.ManualReset, EventName(token, "ready")))
      using (var child = Start(root, "--confirm-update " + token)) {
        if (Wait(child, ready, 95)) return;
        if (!child.HasExited) throw new RecoveryRequired();
        throw new InvalidOperationException("Startup check failed");
      }
    }

    static int Install(int pid) {
      string leaf = Path.GetFileName(Home);
      if (!leaf.StartsWith(Prefix, StringComparison.Ordinal)) return 2;
      string token = leaf.Substring(Prefix.Length);
      if (!Guid.TryParseExact(token, "N", out _)) return 2;
      string root = Directory.GetParent(Home).FullName;
      Plain(root); Plain(Home);
      using (var parent = Process.GetProcessById(pid))
      using (var staged = EventWaitHandle.OpenExisting(EventName(token, "staged")))
      using (var commit = EventWaitHandle.OpenExisting(EventName(token, "commit"))) {
        if (!string.Equals(parent.MainModule.FileName, At(root, Exe), StringComparison.OrdinalIgnoreCase))
          return 2;
        if (new FileInfo(At(Home, "feed.json")).Length > SoftwareRelease.FeedLimit ||
            new FileInfo(At(Home, "package.zip")).Length > SoftwareRelease.PackageLimit) return 2;
        var release = SoftwareRelease.Verify(File.ReadAllBytes(At(Home, "feed.json")));
        var bytes = File.ReadAllBytes(At(Home, "package.zip"));
        release.Validate(bytes);
        string next = At(Home, "new");
        Directory.CreateDirectory(next);
        var files = Extract(next, bytes, release);
        Preflight(root, files);
        staged.Set();
        if (!commit.WaitOne(15000) || !parent.WaitForExit(30000)) return 2;
        try {
          if (AssemblyName.GetAssemblyName(At(root, Exe)).Version.ToString(3) != SoftwareRelease.Current)
            throw new InvalidOperationException("Application version changed");
          Replace(root, Home, files, () => LaunchAndCheck(root, token), Pending(root));
        } catch (RecoveryRequired) {
          MessageBox.Show("请关闭所有文献库窗口后重新打开，程序将尝试恢复旧版。请保留原程序备份 " + At(Home, "previous"), "软件更新未完成");
          return 3;
        } catch {
          MessageBox.Show("已恢复原程序。请关闭其他窗口，检查程序目录权限和可用空间，再重试。", "软件更新未完成");
          try {
            LaunchAndCheck(root, token);
            Clean(Home, true);
          } catch { /* keep backups and stage if the old reader cannot restart */ }
          return 1;
        }
        try { Clean(Home, true); } catch { }
        return 0;
      }
    }

    static void Clean(string stage, bool running) {
      Plain(stage);
      foreach (string dir in new[] { "new", "previous" }) {
        string path = At(stage, dir);
        if (!Directory.Exists(path)) continue;
        Plain(path);
        Directory.Delete(path, true);
      }
      File.Delete(At(stage, "feed.json"));
      File.Delete(At(stage, "package.zip"));
      if (!running) { File.Delete(At(stage, Exe)); Directory.Delete(stage); }
    }

    internal static void SmokeTest() {
      string root = Stage(Path.GetTempPath(), Guid.NewGuid().ToString("N"));
      string stage = Stage(root, Guid.NewGuid().ToString("N"));
      string marker = At(root, "recovery.pending");
      string old = At(root, "Library/index.html");
      string fresh = At(stage, "new/Library/index.html");
      Directory.CreateDirectory(Path.GetDirectoryName(old));
      Directory.CreateDirectory(Path.GetDirectoryName(fresh));
      try {
        if (Allowed("../SkyLibrary.exe") || Allowed("Library/../file.js") || Allowed("Library/COM1.js") ||
            Allowed("Library/other:info.js") || Allowed("other.exe")) throw new InvalidDataException();
        // Build a tiny archive from the packaged EXE and synthetic assets.
        // Extraction is tested separately from authorizing a newer version.
        string isolated = At(root, "isolated");
        Directory.CreateDirectory(isolated);
        using (var bytes = new MemoryStream()) {
          var current = new SoftwareRelease { version = SoftwareRelease.Current };
          using (var zip = new ZipArchive(bytes, ZipArchiveMode.Create, true)) {
            foreach (string name in NativeFiles.Concat(Required)) {
              using (var stream = zip.CreateEntry(current.Prefix + "/" + name).Open()) {
                if (name == Exe) {
                  using (var input = File.OpenRead(At(Home, Exe))) input.CopyTo(stream);
                } else stream.WriteByte(1);
              }
            }
          }
          Extract(isolated, bytes.ToArray(), current);
        }
        string helper = At(root, "worker");
        Directory.CreateDirectory(helper);
        File.Copy(At(isolated, Exe), At(helper, Exe));
        using (var probe = Start(helper, "--probe-update"))
        using (var notReady = new EventWaitHandle(false, EventResetMode.ManualReset)) {
          if (Wait(probe, notReady, 12) || !probe.HasExited || probe.ExitCode != 0)
            throw new InvalidDataException("Standalone EXE verification failed or premature startup signal");
        }
        File.WriteAllText(old, "old");
        File.WriteAllText(fresh, "new");
        File.WriteAllText(At(root, "personal.txt"), "keep");
        var files = new List<string> { "Library/index.html" };
        try {
          Replace(root, stage, files, () => { throw new InvalidOperationException("Simulated failed launch"); }, marker);
          throw new InvalidDataException("No rollback");
        } catch (InvalidOperationException) { }
        if (File.ReadAllText(old) != "old") throw new InvalidDataException("Rollback failed");
        File.WriteAllText(fresh, "new");
        Replace(root, stage, files, () => { }, marker);
        if (File.ReadAllText(old) != "new" || File.ReadAllText(At(root, "personal.txt")) != "keep")
          throw new InvalidDataException("Unexpected replacement");
        RecoveryTest(root, marker);
      } finally { Directory.Delete(root, true); }
    }
  }
}
