// SPDX-License-Identifier: MIT
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using Microsoft.Win32.SafeHandles;

namespace SkyLibrary {
  // Intercept this separate virtual origin inside WebView2. No listener, no
  // HTTP client, and no directory mapping for the user's local research data.
  internal static class ResearchLibrary {
    const string ReaderOrigin = "https://reader.sky-library.invalid";
    const string Origin = "https://research.sky-library.invalid";
    const string Endpoint = Origin + "/library";
    const string Headers = "Access-Control-Allow-Origin: " + ReaderOrigin + "\r\n" +
      "Content-Type: application/json; charset=utf-8\r\nCache-Control: no-store\r\n" +
      "X-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'";
    const string Name = "research-library-v1.json";
    const int MaxBytes = 180 * 1024 * 1024;
    static readonly SemaphoreSlim Slot = new SemaphoreSlim(1, 1);

    // Open the directory and file without following junctions or symbolic
    // links. Hold the directory against rename while acquiring the file.
    [StructLayout(LayoutKind.Sequential)]
    struct FileInfoNative {
      public FileAttributes Attributes;
      public System.Runtime.InteropServices.ComTypes.FILETIME Created, Accessed, Modified;
      public uint Volume, High, Low, Links, IndexHigh, IndexLow;
    }
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode, ExactSpelling=true)]
    static extern SafeFileHandle CreateFileW(string file, uint access, FileShare share,
      IntPtr security, FileMode disposition, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError=true, ExactSpelling=true)]
    static extern bool GetFileInformationByHandle(SafeFileHandle handle, out FileInfoNative info);

    static SafeFileHandle Open(string path, bool directory) {
      const uint Read = 0x80000000, Attributes = 0x80, BackupSemantics = 0x02000000, Reparse = 0x00200000;
      var share = directory ? FileShare.ReadWrite : FileShare.Read | FileShare.Delete;
      var file = CreateFileW(path, directory ? Attributes : Read, share, IntPtr.Zero, FileMode.Open,
        directory ? Reparse | BackupSemantics : Reparse, IntPtr.Zero);
      if (file.IsInvalid) {
        int code = Marshal.GetLastWin32Error();
        file.Dispose();
        if (code == 2 || code == 3) return null;
        throw new IOException();
      }
      if (!GetFileInformationByHandle(file, out var info) ||
          (info.Attributes & FileAttributes.ReparsePoint) != 0 ||
          directory != ((info.Attributes & FileAttributes.Directory) != 0) ||
          !directory && info.Links != 1) {
        file.Dispose();
        throw new InvalidDataException();
      }
      return file;
    }

    static byte[] Read(string folder) {
      using (var dir = Open(folder, true)) {
        if (dir == null) return null;
        using (var handle = Open(Path.Combine(folder, Name), false)) {
          if (handle == null) return null;
          using (var file = new FileStream(handle, FileAccess.Read)) {
            long size = file.Length;
            if (size <= 0 || size > MaxBytes) throw new InvalidDataException();
            byte[] bytes = new byte[(int)size];
            for (int pos = 0; pos < bytes.Length;) {
              int n = file.Read(bytes, pos, bytes.Length - pos);
              if (n <= 0) throw new EndOfStreamException();
              pos += n;
            }
            if (file.ReadByte() != -1) throw new InvalidDataException();
            new UTF8Encoding(false,true).GetCharCount(bytes);
            return bytes;
          }
        }
      }
    }

    static bool ReaderPage(string source) => Uri.TryCreate(source,UriKind.Absolute,out var u) &&
      u.GetLeftPart(UriPartial.Path) == ReaderOrigin + "/index.html";

    internal static void Register(CoreWebView2 view, CoreWebView2Environment env, string folder) {
      view.AddWebResourceRequestedFilter(Origin + "/*", CoreWebView2WebResourceContext.All);
      view.WebResourceRequested += async (_, e) => {
        if (!e.Request.Uri.StartsWith(Origin + "/", StringComparison.Ordinal)) return;
        try {
          using (e.GetDeferral()) {
            void Reply(int status, string reason, byte[] bytes = null) {
              e.Response = env.CreateWebResourceResponse(
                new MemoryStream(bytes ?? Array.Empty<byte>(), false), status, reason, Headers);
            }
            var req = e.Request;
            if (!ReaderPage(view.Source) || req.Uri != Endpoint || req.Method != "GET" ||
                (e.ResourceContext != CoreWebView2WebResourceContext.Fetch &&
                 e.ResourceContext != CoreWebView2WebResourceContext.XmlHttpRequest) ||
                (req.Headers.Contains("Origin") && req.Headers.GetHeader("Origin") != ReaderOrigin)) {
              Reply(403, "Forbidden");
              return;
            }
            if (!Slot.Wait(0)) { Reply(429, "Busy"); return; }
            try {
              byte[] body = await Task.Run(() => Read(folder));
              if (!ReaderPage(view.Source)) Reply(403, "Forbidden");
              else if (body == null) Reply(204, "No Content");
              else Reply(200, "OK", body);
            } catch (Exception ex) when (ex is IOException || ex is InvalidDataException ||
                ex is UnauthorizedAccessException || ex is DecoderFallbackException || ex is ArgumentException ||
                ex is System.Security.SecurityException) {
              Reply(500, "Read Error");
            } finally { Slot.Release(); }
          }
        } catch (InvalidOperationException) { } // The page closed while reading.
          catch (COMException) { }
      };
    }

    static async Task Probe(CoreWebView2 view, string path, int expected) {
      await view.ExecuteScriptAsync("window.localResearchProbe=0;fetch('" + Endpoint + path +
        "',{credentials:'omit',cache:'no-store',redirect:'error'}).then(async r=>{" +
        "if(r.status===200&&(await r.json()).value!=='测试 🌙')throw Error('local read');" +
        "window.localResearchProbe=r.status;}).catch(()=>window.localResearchProbe=-1);void 0");
      for (int i=0; i<60; i++) {
        string code = await view.ExecuteScriptAsync("window.localResearchProbe");
        if (code == expected.ToString()) return;
        if (code != "0") throw new InvalidOperationException("Local catalogue bridge: " + code);
        await Task.Delay(100);
      }
      throw new TimeoutException("Local catalogue bridge");
    }

    // Smoke profiles are disposable. No release reader writes to this channel.
    internal static async Task SmokeTest(CoreWebView2 view, string folder) {
      if (Path.GetFileName(folder) != "test-research" ||
          !Path.GetFileName(Path.GetDirectoryName(folder)).StartsWith("sky-smoke-",StringComparison.Ordinal) ||
          Directory.Exists(folder)) throw new InvalidOperationException("Expected an isolated library folder");
      await Probe(view, "", 204);
      Directory.CreateDirectory(folder);
      string path = Path.Combine(folder, Name);
      try {
        File.WriteAllText(path, "{\"value\":\"测试 🌙\"}", new UTF8Encoding(false));
        await Probe(view, "", 200);
        await Probe(view, "?file=other", 403);
        File.WriteAllBytes(path, new byte[]{0xff});
        await Probe(view, "", 500);
        using (var large = new FileStream(path, FileMode.Create, FileAccess.Write)) large.SetLength(MaxBytes+1);
        await Probe(view, "", 500);
      } finally {
        File.Delete(path);
        Directory.Delete(folder);
      }
    }
  }
}
