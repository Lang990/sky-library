// SPDX-License-Identifier: MIT
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;

namespace SkyLibrary {
  internal static partial class Updater {
    // Optional CI fixture. Pin the published release before extracting it.
    // Never execute the previous binary, open the user's profile or go online.
    static void PreviousPackageTest(string root, string marker) {
      string archive = Environment.GetEnvironmentVariable("SKY_TEST_PREVIOUS_PACKAGE");
      if (string.IsNullOrEmpty(archive)) return;
      if (new FileInfo(archive).Length != 8919827) throw new InvalidDataException("Unexpected v0.3.4 size");
      var bytes = File.ReadAllBytes(archive);
      using (var hash = SHA256.Create()) {
        if (Hex(hash.ComputeHash(bytes)) != "CFF5BB6F4B06073505D23AC0B11FEC5CDB0CD501DA1E66FEFBEFD697AE555580")
          throw new InvalidDataException("Unexpected v0.3.4 digest");
      }
      string install = At(root, "migration");
      Directory.CreateDirectory(install);
      var original = Extract(install, bytes, new SoftwareRelease { version = "0.3.4" });
      var files = NativeFiles.Concat(SoftwareRelease.Read<string[]>(SoftwareRelease.Resource("ReaderAssets"))
        .Select(name => "Library/" + name)).ToList();
      if (files.Any(name => !Allowed(name))) throw new InvalidDataException();
      string keep = At(install, "personal.txt");
      File.WriteAllText(keep, "个人收录、笔记、收藏");
      var before = original.Union(files).ToDictionary(name => name, name => Digest(install, name));
      var after = files.ToDictionary(name => name, name => Digest(Home, name));
      foreach (bool interrupt in new[] { true, false }) {
        string stage = Stage(install, Guid.NewGuid().ToString("N"));
        foreach (string name in files) {
          string next = At(stage, "new/" + name);
          Directory.CreateDirectory(Path.GetDirectoryName(next));
          File.Copy(At(Home, name), next);
        }
        try {
          Replace(install, stage, files, () => {
            if (after.Any(pair => Digest(install, pair.Key) != pair.Value))
              throw new InvalidOperationException("Installed bytes do not match the package");
            if (interrupt) throw new RecoveryRequired();
          }, marker);
          if (interrupt) throw new InvalidOperationException("Interrupted update not detected");
        } catch (RecoveryRequired) when (interrupt) {
          Restore(install, marker);
          if (before.Any(pair => Digest(install, pair.Key) != pair.Value))
            throw new InvalidOperationException("Restored bytes do not match v0.3.4");
        }
        if (File.Exists(marker) || File.ReadAllText(keep) != "个人收录、笔记、收藏")
          throw new InvalidOperationException("Migration left a marker or modified an unrelated file");
      }
    }

    // Disposable installation. Simulate losing the worker after replacing
    // the executable, then retry rollback using only the on-disk journal.
    static void RecoveryTest(string root, string marker) {
      string stage = Stage(root, Guid.NewGuid().ToString("N"));
      string old = At(root, "Library/index.html"), added = At(root, "Library/extra.js");
      string exe = At(root, Exe), before = At(stage, "previous/" + Exe);
      Directory.CreateDirectory(At(stage, "new/Library"));
      File.WriteAllText(old, "old-reader");
      File.WriteAllText(exe, "0.3.3");
      File.WriteAllText(At(stage, "new/Library/index.html"), "new-reader");
      File.WriteAllText(At(stage, "new/Library/extra.js"), "extra");
      File.WriteAllText(At(stage, "new/" + Exe), SoftwareRelease.Current);
      var files = new List<string> { Exe, "Library/index.html", "Library/extra.js" };
      try {
        Replace(root, stage, files, () => { throw new RecoveryRequired(); }, marker);
        throw new InvalidDataException("Unconfirmed reader committed");
      } catch (RecoveryRequired) { }
      if (!File.Exists(marker) || File.ReadAllText(before) != "0.3.3" ||
          File.ReadAllText(exe) != SoftwareRelease.Current || File.ReadAllText(added) != "extra")
        throw new InvalidDataException("Missing recovery plan");
      string contents = File.ReadAllText(marker);
      File.AppendAllText(marker, "../personal.txt|-|" + new string('A', 64) + Environment.NewLine);
      try {
        Restore(root, marker);
        throw new InvalidOperationException("Accepted unsafe path");
      } catch (InvalidDataException) { }
      File.WriteAllText(marker, contents);
      File.WriteAllText(before, "damaged");
      try {
        Restore(root, marker);
        throw new InvalidOperationException("Used an altered backup");
      } catch (IOException) { }
      if (!File.Exists(marker) || File.ReadAllText(old) != "new-reader" || File.ReadAllText(added) != "extra")
        throw new InvalidOperationException("Partial restoration on preflight failure");
      File.WriteAllText(before, "0.3.3");
      // A second interruption after one restore must also be recoverable.
      File.Replace(before, exe, null);
      Restore(root, marker);
      if (File.Exists(marker) || File.Exists(added) || File.ReadAllText(exe) != "0.3.3" ||
          File.ReadAllText(old) != "old-reader" || File.ReadAllText(At(root, "personal.txt")) != "keep")
        throw new InvalidOperationException("Interrupted recovery lost data");
      PreviousPackageTest(root, marker);
    }
  }
}
