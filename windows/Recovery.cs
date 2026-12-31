// SPDX-License-Identifier: MIT
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace SkyLibrary {
  internal static partial class Updater {
    // Keep the per-install journal outside the downloaded tree. Merely
    // unpacking a zip containing an old staging directory must do nothing.
    static string Hex(byte[] bytes) => BitConverter.ToString(bytes).Replace("-", "");
    static string Pending(string root) {
      string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
      if (string.IsNullOrEmpty(local)) throw new IOException();
      using (var hash = SHA256.Create()) {
        var key = Hex(hash.ComputeHash(Encoding.UTF8.GetBytes(Path.GetFullPath(root).ToUpperInvariant())));
        return Path.Combine(local, "SkyLibrary", "Recovery", key + ".pending");
      }
    }

    static FileStream Lock(string marker) {
      Directory.CreateDirectory(Path.GetDirectoryName(marker));
      return new FileStream(marker + ".lock", FileMode.OpenOrCreate, FileAccess.ReadWrite,
        FileShare.None, 4096, FileOptions.DeleteOnClose);
    }

    static string Digest(string folder, string name) {
      CheckParents(folder, name);
      string path = At(folder, name);
      if (Directory.Exists(path)) throw new IOException();
      if (!File.Exists(path)) return "-";
      Plain(path);
      using (var file = File.OpenRead(path))
      using (var hash = SHA256.Create()) return Hex(hash.ComputeHash(file));
    }

    sealed class Change {
      internal string Name, Before, After;
      internal Change(string name, string before, string after) {
        Name = name; Before = before; After = after;
      }
    }

    // A complete, flushed backup and journal precede the first change. The
    // executable switches last so either reader can start the recovery worker.
    static void Replace(string root, string stage, List<string> files, Action launch, string marker) {
      using (Lock(marker)) {
        if (File.Exists(marker)) throw new RecoveryRequired();
        Preflight(root, files);
        string updated = At(stage, "new"), previous = At(stage, "previous");
        Plain(stage);
        Directory.CreateDirectory(previous);
        Plain(previous);
        var changes = new List<Change>();
        var journal = new StringBuilder().AppendLine(Path.GetFileName(stage));
        foreach (string name in files.OrderBy(name => name == Exe)) {
          if (!Allowed(name)) throw new InvalidDataException();
          string before = Digest(root, name), after = Digest(updated, name);
          if (after == "-") throw new InvalidDataException();
          if (after == before) continue;
          if (before != "-") {
            string backup = At(previous, name);
            CheckParents(previous, name);
            Directory.CreateDirectory(Path.GetDirectoryName(backup));
            using (var input = File.OpenRead(At(root, name)))
            using (var output = File.Open(backup, FileMode.CreateNew)) {
              input.CopyTo(output);
              output.Flush(true);
            }
            if (Digest(previous, name) != before) throw new IOException();
          }
          changes.Add(new Change(name, before, after));
          journal.AppendLine(name + "|" + before + "|" + after);
        }
        if (changes.Count == 0) { launch(); return; }
        string temp = marker + "." + Guid.NewGuid().ToString("N");
        try {
          byte[] data = Encoding.UTF8.GetBytes(journal.ToString());
          using (var file = File.Open(temp, FileMode.CreateNew)) {
            file.Write(data, 0, data.Length);
            file.Flush(true);
          }
          File.Move(temp, marker);
        } finally { File.Delete(temp); }

        try {
          foreach (var change in changes) {
            string name = change.Name, old = At(root, name), next = At(updated, name);
            if (Digest(root, name) != change.Before || Digest(updated, name) != change.After)
              throw new IOException();
            Directory.CreateDirectory(Path.GetDirectoryName(old));
            if (change.Before == "-") File.Move(next, old);
            else File.Replace(next, old, null);
          }
          launch();
        } catch (RecoveryRequired) {
          // Do not touch a child that might still be running. Its next
          // ordinary start will hand the journal to a fresh recovery worker.
          throw;
        } catch {
          try { Restore(root, marker); }
          catch { throw new RecoveryRequired(); }
          throw;
        }
        // Never roll back a live application on journal cleanup failure.
        try { File.Delete(marker); }
        catch { throw new RecoveryRequired(); }
      }
    }

    static string ReadPlan(string root, string marker, out List<Change> changes) {
      Plain(marker);
      if (new FileInfo(marker).Length > 128 * 1024) throw new InvalidDataException();
      string[] lines = File.ReadAllLines(marker);
      if (lines.Length < 2 || lines.Length > 257 || !lines[0].StartsWith(Prefix, StringComparison.Ordinal) ||
          !Guid.TryParseExact(lines[0].Substring(Prefix.Length), "N", out _)) throw new InvalidDataException();
      string stage = At(root, lines[0]);
      Plain(root); Plain(stage); Plain(At(stage, "previous"));
      var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
      changes = new List<Change>();
      foreach (string line in lines.Skip(1)) {
        string[] row = line.Split('|');
        if (row.Length != 3 || !Allowed(row[0]) || !seen.Add(row[0]) ||
            !Regex.IsMatch(row[1], @"\A(-|[A-F0-9]{64})\z") ||
            !Regex.IsMatch(row[2], @"\A[A-F0-9]{64}\z")) throw new InvalidDataException();
        changes.Add(new Change(row[0], row[1], row[2]));
      }
      return stage;
    }

    // Validate every file before changing any. A second interruption is
    // recoverable: files already back to their before-hash need no backup.
    static void Restore(string root, string marker) {
      string stage = ReadPlan(root, marker, out var changes);
      string previous = At(stage, "previous");
      changes.Reverse();
      foreach (var change in changes) {
        string current = Digest(root, change.Name);
        if (current == change.Before) continue;
        if (current != "-" && current != change.After) throw new IOException();
        if (change.Before != "-" && Digest(previous, change.Name) != change.Before) throw new IOException();
      }
      foreach (var change in changes) {
        string name = change.Name, dest = At(root, name), backup = At(previous, name);
        string current = Digest(root, name);
        if (current == change.Before) continue;
        if (current != "-" && current != change.After) throw new IOException();
        if (change.Before == "-") File.Delete(dest);
        else {
          if (Digest(previous, name) != change.Before) throw new IOException();
          if (current != "-") File.Replace(backup, dest, null);
          else File.Move(backup, dest);
        }
        if (Digest(root, name) != change.Before) throw new IOException();
      }
      File.Delete(marker);
    }

    // The reader EXE may be among the files to restore. Bootstrap a fresh
    // copy of this running EXE, never start an abandoned helper from disk.
    static bool ResumeIfNeeded() {
      string marker = Pending(Home);
      if (!File.Exists(marker)) return false;
      using (Lock(marker)) {
        if (!File.Exists(marker)) return false;
        ReadPlan(Home, marker, out _);
      }
      string nonce = Guid.NewGuid().ToString("N"), worker = Stage(Home, nonce);
      using (var ready = new EventWaitHandle(false, EventResetMode.ManualReset, EventName(nonce, "resume"))) {
        Directory.CreateDirectory(worker);
        Plain(worker);
        File.Copy(Assembly.GetExecutingAssembly().Location, At(worker, Exe));
        using (var parent = Process.GetCurrentProcess())
        using (var process = Start(worker, "--resume-update " + parent.Id)) {
          if (!Wait(process, ready, 20)) throw new IOException();
        }
      }
      return true;
    }

    static int Resume(int pid) {
      string leaf = Path.GetFileName(Home);
      if (!leaf.StartsWith(Prefix, StringComparison.Ordinal)) return 2;
      string nonce = leaf.Substring(Prefix.Length);
      if (!Guid.TryParseExact(nonce, "N", out _)) return 2;
      string root = Directory.GetParent(Home).FullName;
      string marker = Pending(root);
      using (var parent = Process.GetProcessById(pid))
      using (var ready = EventWaitHandle.OpenExisting(EventName(nonce, "resume")))
      using (Lock(marker)) {
        if (!string.Equals(parent.MainModule.FileName, At(root, Exe), StringComparison.OrdinalIgnoreCase))
          return 2;
        string stage = ReadPlan(root, marker, out _);
        ready.Set();
        if (!parent.WaitForExit(30000)) return 2;
        try { Restore(root, marker); }
        catch {
          MessageBox.Show("上次更新中断，文件被占用或已改变。请关闭其他窗口重试，并保留备份 " +
            At(stage, "previous"), "自动恢复未完成");
          return 3;
        }
        // Keep an interrupted stage for inspection. No recursive deletion
        // of directories which may have changed since the interruption.
        try { LaunchAndCheck(root, nonce); }
        catch {
          MessageBox.Show("已恢复原程序文件。请检查个人资料目录权限并重新打开。", "天文文献库");
          return 1;
        }
        return 0;
      }
    }
  }
}
