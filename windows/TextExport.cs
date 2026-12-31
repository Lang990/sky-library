// SPDX-License-Identifier: MIT
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace SkyLibrary {
  // Only text from the bundled reader is accepted. A native save dialog
  // supplies the output path, which is never returned to the web page.
  internal static class TextExport {
    const string Channel = "sky-export-text";
    const int Limit = 32 * 1024 * 1024;
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);

    [DataContract] sealed class Request {
      [DataMember] public string type { get; set; }
      [DataMember] public string name { get; set; }
      [DataMember] public string text { get; set; }
      [DataMember] public int index { get; set; }
      [DataMember] public int total { get; set; }
    }

    [DataContract] sealed class Response {
      [DataMember] public string type = Channel;
      [DataMember] public bool ok;
      [DataMember] public string error = "";
    }

    static bool Local(string url) => Uri.TryCreate(url, UriKind.Absolute, out var uri) &&
      uri.GetLeftPart(UriPartial.Path) == "https://reader.sky-library.invalid/index.html";

    static bool Valid(string name, string text) =>
      !string.IsNullOrEmpty(name) && name.Length <= 180 && name[0] != '.' &&
      name.IndexOfAny(Path.GetInvalidFileNameChars()) < 0 &&
      Regex.IsMatch(name, @"\A(?!CON\.|PRN\.|AUX\.|NUL\.|COM[0-9]\.|LPT[0-9]\.).+\.(csv|ris|bib|json)\z",
        RegexOptions.CultureInvariant | RegexOptions.IgnoreCase) &&
      !string.IsNullOrEmpty(text) && Utf8.GetByteCount(text) <= Limit;

    // Private backups can contain a large base64 PDF. Keep each IPC
    // message bounded, accept only contiguous chunks and save once, after
    // the final chunk. No path, temp file or partial export exists before
    // explicit user confirmation.
    sealed class Transfer {
      string name;
      int total, bytes;
      internal readonly List<byte[]> Parts = new List<byte[]>();
      internal bool Add(Request q) {
        if (!Valid(q.name, q.text)) throw new InvalidDataException();
        if (q.total == 0 && q.index == 0 && Parts.Count == 0) {
          Parts.Add(Utf8.GetBytes(q.text));
          return true;
        }
        if (q.total < 1 || q.total > 128 || q.index != Parts.Count + 1 || q.index > q.total ||
            !q.name.EndsWith(".json", StringComparison.OrdinalIgnoreCase) || q.text.Length > 1024 * 1024)
          throw new InvalidDataException();
        if (q.index == 1) { name = q.name; total = q.total; }
        if (name != q.name || total != q.total) throw new InvalidDataException();
        var data = Utf8.GetBytes(q.text);
        if ((bytes += data.Length) > 64 * 1024 * 1024) throw new InvalidDataException();
        Parts.Add(data);
        return q.index == q.total;
      }
    }

    static void Write(string path, IEnumerable<byte[]> parts) {
      string temp = Path.Combine(Path.GetDirectoryName(path), ".sky-export-" + Guid.NewGuid().ToString("N"));
      try {
        using (var file = File.Open(temp, FileMode.CreateNew)) {
          foreach (var data in parts) file.Write(data, 0, data.Length);
          file.Flush(true);
        }
        if (File.Exists(path)) {
          if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) throw new IOException();
          File.Replace(temp, path, null);
        } else File.Move(temp, path);
      } finally { File.Delete(temp); }
    }

    internal static void Register(Form reader, CoreWebView2 view, bool test) {
      bool busy = false;
      var transfer = new Transfer();
      view.NavigationStarting += (_, __) => transfer = new Transfer();
      view.WebMessageReceived += (_, e) => {
        try {
          if (!Local(e.Source) || e.Source != view.Source || reader.IsDisposed) return;
          string json = e.WebMessageAsJson;
          if (json.Length > 3 * Limit) return;
          var request = SoftwareRelease.Read<Request>(Encoding.UTF8.GetBytes(json));
          if (request?.type != Channel) return;
          reader.BeginInvoke((Action)(() => {
            if (reader.IsDisposed || !Local(view.Source) || busy) return;
            busy = true;
            var response = new Response();
            bool more = false;
            try {
              if (request.index <= 1) transfer = new Transfer();
              var pending = transfer;
              more = !pending.Add(request);
              if (more) response.ok = true;
              else if (!test) {
                string ext = Path.GetExtension(request.name).ToLowerInvariant();
                using (var panel = new SaveFileDialog {
                  FileName = request.name, DefaultExt = ext.Substring(1),
                  Filter = "文献文件 (*" + ext + ")|*" + ext, RestoreDirectory = true, OverwritePrompt = true
                }) {
                  if (panel.ShowDialog(reader) == DialogResult.OK) {
                    if (!string.Equals(Path.GetExtension(panel.FileName), ext, StringComparison.OrdinalIgnoreCase))
                      throw new InvalidDataException();
                    if (!ReferenceEquals(transfer, pending)) throw new IOException();
                    Write(panel.FileName, pending.Parts);
                    response.ok = true;
                  }
                }
              }
            } catch (InvalidDataException) {
              response.error = "导出名称、分块或大小不正确。文献文件上限 32 MiB，分块备份上限 64 MiB。";
            } catch { response.error = "文件未写入，请检查扩展名、目录权限和可用空间。"; }
            finally { if (!more) transfer = new Transfer(); busy = false; }
            if (reader.IsDisposed || !Local(view.Source)) return;
            using (var stream = new MemoryStream()) {
              new DataContractJsonSerializer(typeof(Response)).WriteObject(stream, response);
              view.PostWebMessageAsJson(Encoding.UTF8.GetString(stream.ToArray()));
            }
          }));
        } catch (Exception ex) when (ex is SerializationException || ex is System.Xml.XmlException ||
            ex is InvalidOperationException || ex is System.Runtime.InteropServices.COMException) { }
      };
    }

    internal static async Task SmokeTest(CoreWebView2 view) {
      if (Valid("..\\file.json", "x") || Valid("CON.ris", "x") || Valid("file.exe", "x") ||
          Valid("file.csv", "") || !Valid("个人文献.bib", "中文")) throw new InvalidDataException();
      string path = Path.GetTempFileName();
      try {
        var transfer = new Transfer();
        var chunk = new Request { name = "文献.json", text = "中", index = 1, total = 2 };
        if (transfer.Add(chunk)) throw new IOException("Premature export");
        try { transfer.Add(chunk); throw new IOException("Repeated chunk"); }
        catch (InvalidDataException) { }
        chunk.index = 2; chunk.text = "文";
        if (!transfer.Add(chunk)) throw new IOException("Incomplete export");
        Write(path, transfer.Parts);
        if (File.ReadAllText(path) != "中文") throw new IOException();
      } finally { File.Delete(path); }
      await view.ExecuteScriptAsync(@"window.__exportProbe = false;
        (async()=>{
          const post = msg => new Promise(resolve=>{
            function receive(e){
              if(e.data.type!=='sky-export-text')return;
              chrome.webview.removeEventListener('message',receive);
              resolve(e.data);
            }
            chrome.webview.addEventListener('message',receive);
            chrome.webview.postMessage({type:'sky-export-text',...msg});
          });
          const bad = await post({name:'../bad.json',text:'中文'});
          if(bad.ok || !bad.error)return;
          const first=await post({name:'备份.json',text:'a'.repeat(1048576),index:1,total:2});
          if(!first.ok || first.error)return;
          const last=await post({name:'备份.json',text:'文献',index:2,total:2});
          window.__exportProbe = last.ok===false && !last.error;
        })();void 0");
      for (int i = 0; i < 80; i++) {
        if (await view.ExecuteScriptAsync("window.__exportProbe") == "true") return;
        await Task.Delay(100);
      }
      throw new TimeoutException("Text export bridge unavailable");
    }
  }
}
