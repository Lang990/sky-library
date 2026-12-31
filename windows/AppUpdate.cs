// SPDX-License-Identifier: MIT
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Xml;
using Microsoft.Web.WebView2.Core;

namespace SkyLibrary {
  // Only the pinned public key, never information from a web page, authorizes code.
  [DataContract]
  internal sealed class SoftwareRelease {
    [DataContract] sealed class Envelope {
      [DataMember(IsRequired = true)] public string payload { get; set; }
      [DataMember(IsRequired = true)] public string signature { get; set; }
    }
    [DataContract] internal sealed class Asset {
      [DataMember(IsRequired = true)] public int size { get; set; }
      [DataMember(IsRequired = true)] public string sha256 { get; set; }
    }
    [DataMember(IsRequired = true)] public int schema { get; set; }
    [DataMember(IsRequired = true)] public string version { get; set; }
    [DataMember(IsRequired = true)] public string notes { get; set; }
    [DataMember(IsRequired = true)] public Asset windows { get; set; }
    internal static readonly string Current = Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
    internal const int FeedLimit = 32768, PackageLimit = 100 * 1024 * 1024;
    internal string Prefix => "SkyLibrary-" + version + "-Windows-x64";
    internal bool Newer => Version.Parse(version) > Version.Parse(Current);

    internal static T Read<T>(byte[] bytes) {
      using (var stream = new MemoryStream(bytes, false))
        return (T)new DataContractJsonSerializer(typeof(T)).ReadObject(stream);
    }
    internal static byte[] Resource(string name) {
      using (var file = typeof(SoftwareRelease).Assembly.GetManifestResourceStream(name))
      using (var output = new MemoryStream()) { file.CopyTo(output); return output.ToArray(); }
    }

    internal static SoftwareRelease Verify(byte[] manifest) {
      if (manifest.Length > FeedLimit) throw new InvalidDataException();
      var envelope = Read<Envelope>(manifest);
      byte[] signed = Convert.FromBase64String(envelope.payload);
      var xml = new XmlDocument { XmlResolver = null };
      xml.LoadXml(Encoding.UTF8.GetString(Resource("SoftwarePublicKey")));
      using (var rsa = new RSACng()) {
        rsa.ImportParameters(new RSAParameters {
          Modulus = Convert.FromBase64String(xml.DocumentElement["Modulus"].InnerText),
          Exponent = Convert.FromBase64String(xml.DocumentElement["Exponent"].InnerText)
        });
        if (!rsa.VerifyData(signed, Convert.FromBase64String(envelope.signature),
              HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)) throw new CryptographicException();
      }
      var offer = Read<SoftwareRelease>(signed);
      if (offer.schema != 1 || !Regex.IsMatch(offer.version ?? "", @"\A(?:0|[1-9][0-9]{0,3})(?:\.(?:0|[1-9][0-9]{0,3})){2}\z") ||
          offer.notes == null || offer.notes.Length > 3000 || offer.windows == null ||
          offer.windows.size < 1 || offer.windows.size > PackageLimit ||
          !Regex.IsMatch(offer.windows.sha256 ?? "", @"\A[a-f0-9]{64}\z")) throw new InvalidDataException();
      return offer;
    }

    internal void Validate(byte[] archive) {
      if (!Newer || archive.Length != windows.size) throw new InvalidDataException();
      using (var sha = SHA256.Create())
        if (BitConverter.ToString(sha.ComputeHash(archive)).Replace("-", "").ToLowerInvariant() != windows.sha256)
          throw new CryptographicException();
    }
  }

  internal sealed class AppUpdate {
    const string Feed = "https://raw.githubusercontent.com/Lang990/sky-library/main/software/v1.json";
    const string Channel = "sky-app-update";
    static readonly HttpClient Client = new HttpClient(new HttpClientHandler {
      AllowAutoRedirect = false, UseCookies = false, UseDefaultCredentials = false
    });
    readonly Form reader;
    readonly CoreWebView2 view;
    readonly bool test;
    SoftwareRelease offer;
    byte[] manifest;
    bool busy, closing;
    AppUpdate(Form form, CoreWebView2 browser, bool smoke) {
      reader = form; view = browser; test = smoke;
    }
    [DataContract] sealed class Request {
      [DataMember] public string type { get; set; }
      [DataMember] public string op { get; set; }
    }
    [DataContract] sealed class Response {
      [DataMember] public string type = Channel;
      [DataMember] public string op, state, version, notes, message;
      [DataMember] public string current = SoftwareRelease.Current;
      [DataMember] public int size;
    }

    static bool ReaderPage(string url) => Uri.TryCreate(url, UriKind.Absolute, out var uri) &&
      uri.GetLeftPart(UriPartial.Path) == "https://reader.sky-library.invalid/index.html";

    // The feed permits no redirect. Release assets may redirect to GitHub's CDN.
    static bool AssetHost(Uri uri) => uri.IsAbsoluteUri && uri.Scheme == Uri.UriSchemeHttps &&
      uri.IsDefaultPort && uri.UserInfo.Length == 0 && uri.Fragment.Length == 0 &&
      (uri.Host == "release-assets.githubusercontent.com" || uri.Host == "objects.githubusercontent.com");

    static async Task<byte[]> Get(SoftwareRelease release = null) {
      var uri = new Uri(release == null ? Feed : "https://github.com/Lang990/sky-library/releases/download/v" +
        release.version + "/" + release.Prefix + ".zip");
      int limit = release == null ? SoftwareRelease.FeedLimit : release.windows.size;
      using (var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(release == null ? 30 : 180))) {
        for (int i = 0; i < 4; i++) {
          using (var request = new HttpRequestMessage(HttpMethod.Get, uri)) {
            request.Headers.UserAgent.ParseAdd("SkyLibrary/" + SoftwareRelease.Current);
            request.Headers.CacheControl = new System.Net.Http.Headers.CacheControlHeaderValue { NoCache = true };
            using (var response = await Client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token)) {
              var next = response.Headers.Location;
              if ((int)response.StatusCode >= 300 && (int)response.StatusCode < 400 &&
                  release != null && next != null && AssetHost(next)) { uri = next; continue; }
              if (response.StatusCode != HttpStatusCode.OK) throw new HttpRequestException();
              if (response.Content.Headers.ContentLength > limit) throw new InvalidDataException();
              using (var input = await response.Content.ReadAsStreamAsync())
              using (timeout.Token.Register(input.Dispose))
              using (var bytes = new MemoryStream()) {
                var buffer = new byte[65536];
                int n;
                while ((n = await input.ReadAsync(buffer, 0, buffer.Length, timeout.Token)) > 0) {
                  if (bytes.Length + n > limit) throw new InvalidDataException();
                  bytes.Write(buffer, 0, n);
                }
                timeout.Token.ThrowIfCancellationRequested();
                return bytes.ToArray();
              }
            }
          }
        }
      }
      throw new HttpRequestException();
    }

    void Reply(string op, string state, string message = "") {
      if (reader.IsDisposed || !ReaderPage(view.Source)) return;
      var result = new Response { op = op, state = state, message = message, version = offer?.version ?? "",
        notes = offer?.notes ?? "", size = offer?.windows.size ?? 0 };
      using (var stream = new MemoryStream()) {
        new DataContractJsonSerializer(typeof(Response)).WriteObject(stream, result);
        view.PostWebMessageAsJson(Encoding.UTF8.GetString(stream.ToArray()));
      }
    }

    public static void Register(Form form, CoreWebView2 view, bool test) {
      var update = new AppUpdate(form, view, test);
      view.WebMessageReceived += (_, e) => {
        try {
          if (!ReaderPage(e.Source) || !ReaderPage(view.Source) || e.Source != view.Source) return;
          string json = e.WebMessageAsJson;
          if (json.Length > 512) return;
          var q = SoftwareRelease.Read<Request>(Encoding.UTF8.GetBytes(json));
          if (q?.type != Channel || (q.op != "status" && q.op != "check" && q.op != "install")) return;
          // Do not run a native modal loop inside a WebView2 callback.
          form.BeginInvoke((Action)(() => update.Handle(q.op)));
        } catch (Exception ex) when (ex is SerializationException || ex is XmlException ||
                   ex is InvalidOperationException || ex is System.Runtime.InteropServices.COMException) { }
      };
      form.FormClosing += (_, e) => {
        if (update.closing && e.CloseReason == CloseReason.UserClosing) e.Cancel = true;
      };
    }

    async Task<bool> Ready() => !reader.IsDisposed && ReaderPage(view.Source) &&
      await view.ExecuteScriptAsync("window.SkySoftware?.canRestart?.() === true && window.skyStorageHealthy !== false && " +
        "!window.skyStorageFailed && !window.SkyNotebookLoadError && !window.SkyWeeklyLoadError && " +
        "!window.SkyFeedLoadError && !document.querySelector('#storageWarning')") == "true";

    async void Handle(string op) {
      bool acquired = false;
      try {
        if (reader.IsDisposed || !ReaderPage(view.Source)) return;
        if (op == "status") { Reply(op, "idle"); return; }
        if (test || busy) { Reply(op, "error", "当前无法启动另一项软件更新。"); return; }
        busy = acquired = true;
        if (op == "check") {
          offer = null;
          manifest = await Get();
          offer = SoftwareRelease.Verify(manifest);
          Reply(op, offer.Newer ? "available" : "current");
          return;
        }
        if (offer == null || !offer.Newer) { Reply(op, "error", "请先检查软件更新。"); return; }
        if (!await Ready()) { Reply(op, "error", "请先处理个人资料读取警告、保存笔记并等待检索和题录更新完成。"); return; }
        var bytes = await Get(offer);
        offer.Validate(bytes);
        if (!await Ready()) { Reply(op, "error", "请先保存当前工作，再安装更新。"); return; }
        if (MessageBox.Show(reader, "已验证 v" + offer.version + " 更新包。现在退出并重新打开天文文献库吗？\n\n个人题录、收藏和笔记将保留。",
            "安装软件更新", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) {
          Reply(op, "available", "已取消安装，仍在使用原版本。"); return;
        }
        if (!await Ready()) { Reply(op, "error", "请先保存当前工作，再安装更新。"); return; }
        closing = true;
        try { await Updater.Prepare(manifest, bytes); }
        finally { closing = false; }
        try { Reply(op, "restarting"); }
        finally { if (!reader.IsDisposed) reader.Close(); }
      } catch (Exception ex) {
        string reason = ex is CryptographicException || ex is InvalidDataException || ex is SerializationException || ex is FormatException ?
          "软件签名或更新包校验失败，已停止安装。" :
          ex is HttpRequestException || ex is OperationCanceledException || ex is ObjectDisposedException ?
          "未能从 GitHub 获取更新，请检查网络后重试。" :
          "无法准备更新，请关闭其他窗口，确认程序文件夹可写且空间充足。";
        try { Reply(op, "error", reason); } catch { /* window already closed */ }
      } finally { if (acquired) busy = false; }
    }

    internal static async Task SmokeTest(CoreWebView2 view) {
      var fixture = SoftwareRelease.Resource("SignedUpdateFixture");
      var old = SoftwareRelease.Verify(fixture);
      if (old.version != "0.3.2" || old.Newer || AssetHost(new Uri("https://github.com.example.invalid/a")))
        throw new InvalidDataException("Invalid update policy");
      string forged = Encoding.UTF8.GetString(fixture).Replace("eyJzY2hlbWEi", "eyJzY2hlbWFi");
      if (forged == Encoding.UTF8.GetString(fixture)) throw new InvalidDataException("Missing fixture payload");
      try { SoftwareRelease.Verify(Encoding.UTF8.GetBytes(forged)); throw new InvalidDataException("Unsigned manifest accepted"); }
      catch (CryptographicException) { }
      Updater.SmokeTest();
      await view.ExecuteScriptAsync(@"window.__versionProbe = false;
        chrome.webview.addEventListener('message', e => {
          if(e.data.type==='sky-app-update' && e.data.op==='status' && e.data.current==='" + SoftwareRelease.Current +
        @"' && e.data.state==='idle') window.__versionProbe = true;
        }); chrome.webview.postMessage({type:'sky-app-update',op:'status'});void 0");
      for (int i = 0; i < 70; i++) {
        if (await view.ExecuteScriptAsync("window.__versionProbe") == "true") return;
        await Task.Delay(100);
      }
      throw new TimeoutException("Software update bridge unavailable");
    }
  }
}
