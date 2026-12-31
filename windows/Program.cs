using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace SkyLibrary {
  internal sealed class Reader : Form {
    const string Host = "reader.sky-library.invalid";
    const string PageReady = "window.libraryReady === true && !document.body.classList.contains('starting')";
    const string Healthy = PageReady + " && window.skyStorageHealthy === true && !window.skyStorageFailed" +
      " && !window.SkyNotebookLoadError && !window.SkyWeeklyLoadError && !window.SkyFeedLoadError" +
      " && !document.querySelector('#storageWarning')";
    const string BaseUrl = "https://" + Host + "/index.html";
    readonly WebView2 web = new WebView2 { Dock = DockStyle.Fill };
    readonly bool test;
    int step;
    readonly string[] routes = { "library", "objects", "comet", "theses", "lunar", "charts", "coverage" };
    readonly Timer watchdog = new Timer { Interval = 90000 };

    internal static int Launch(string[] args) {
      bool test = args.Length == 1 && args[0] == "--smoke-test";
      Application.EnableVisualStyles();
      Application.SetCompatibleTextRenderingDefault(false);
      Environment.ExitCode = test ? 2 : 0;
      using (var reader = new Reader(test)) Application.Run(reader);
      return Environment.ExitCode;
    }

    Reader(bool smoke) {
      test = smoke;
      Text = "天文文献库";
      Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
      AutoScaleMode = AutoScaleMode.Dpi;
      ClientSize = new Size(1370, 910);
      MinimumSize = new Size(750, 520);
      StartPosition = FormStartPosition.CenterScreen;
      Controls.Add(web);
      Shown += async (_, __) => await StartReader();
      watchdog.Tick += (_, __) => { watchdog.Stop(); Close(); };
      FormClosed += (_, __) => watchdog.Dispose();
    }

    static bool Local(Uri u) => u.Scheme == Uri.UriSchemeHttps && u.Host == Host &&
         u.IsDefaultPort && u.UserInfo.Length == 0 && u.AbsolutePath == "/index.html";

    static void OpenExternal(Uri url) {
      if ((url.Scheme != Uri.UriSchemeHttps && url.Scheme != Uri.UriSchemeHttp) ||
          url.Host == Host || url.UserInfo.Length > 0 || url.IsLoopback) return;
      try { Process.Start(new ProcessStartInfo(url.AbsoluteUri) { UseShellExecute = true }); }
      catch { MessageBox.Show("请检查默认浏览器设置。", "天文文献库"); }
    }

    async Task StartReader() {
      try {
        if (Updater.Confirming) Enabled = false;
        if (test || Updater.Confirming) watchdog.Start();
        var assets = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Library");
        if (!File.Exists(Path.Combine(assets, "index.html"))) throw new FileNotFoundException("请先完整解压下载包。");
        string profile = test ? Path.Combine(Path.GetTempPath(), "sky-smoke-" + Guid.NewGuid().ToString("N")) :
          Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SkyLibrary", "WebView2");
        var env = await CoreWebView2Environment.CreateAsync(null, profile);
        await web.EnsureCoreWebView2Async(env);
        var view = web.CoreWebView2;
        view.Settings.AreHostObjectsAllowed = false;
        view.Settings.IsWebMessageEnabled = true;
        view.Settings.IsPasswordAutosaveEnabled = false;
        view.Settings.IsGeneralAutofillEnabled = false;
        view.Settings.AreDevToolsEnabled = false;
        view.Settings.AreDefaultContextMenusEnabled = false;
        view.SetVirtualHostNameToFolderMapping(Host, assets, CoreWebView2HostResourceAccessKind.Deny);
        string research = test ? Path.Combine(profile, "test-research") : Path.GetDirectoryName(profile);
        ResearchLibrary.Register(view, env, research);
        Scholar.Register(view, env);
        AppUpdate.Register(this, view, test);
        TextExport.Register(this, view, test);
        if (Updater.Confirming) {
          view.NavigationCompleted += async (_, e) => {
            if (!Updater.Confirming) return;
            try {
              if (e.IsSuccess) {
                for (int i = 0; i < 200; i++) {
                  if (await view.ExecuteScriptAsync(Healthy) == "true") {
                    Updater.Confirm();
                    Enabled = true;
                    watchdog.Stop();
                    return;
                  }
                  await Task.Delay(100);
                }
              }
            } catch { }
            if (!IsDisposed) Close();
          };
        }
        view.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
        view.NewWindowRequested += (_, e) => {
          e.Handled = true;
          if (e.IsUserInitiated && Uri.TryCreate(e.Uri, UriKind.Absolute, out var u)) OpenExternal(u);
        };
        view.NavigationStarting += (_, e) => {
          if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var u)) { e.Cancel = true; return; }
          if (Local(u)) return;
          e.Cancel = true;
          if (e.IsUserInitiated) OpenExternal(u);
        };
        view.DocumentTitleChanged += (_, __) => Text = view.DocumentTitle;
        if (test) view.NavigationCompleted += async (_, e) => {
          try {
            if (!e.IsSuccess) throw new InvalidOperationException(e.WebErrorStatus.ToString());
            for (int i = 0; i < 100; i++) {
              if (await view.ExecuteScriptAsync(step == 0 ? Healthy : PageReady) == "true") {
                if (step == 0) {
                  // This is a disposable WebView2 profile. Open the real dialog without going online.
                  if (await view.ExecuteScriptAsync("((ok)=>ok(window)&&!ok({libraryReady:true,skyStorageHealthy:false})&&" +
                      "!ok({libraryReady:true,skyStorageHealthy:true,SkyNotebookLoadError:'test'}))(window=>(" +
                      Healthy + "))") != "true") throw new InvalidOperationException("Storage confirmation guard");
                  await ResearchLibrary.SmokeTest(view, research);
                  await Scholar.CheckBridge(view);
                  await AppUpdate.SmokeTest(view);
                  await TextExport.SmokeTest(view);
                  await view.ExecuteScriptAsync("document.getElementById('weeklyButton').click()");
                  bool ready = false;
                  for (int attempt = 0; attempt < 60; attempt++) {
                    if (await view.ExecuteScriptAsync(@"!!(document.getElementById('weeklyDialog').open &&
                        document.getElementById('wkDate').value && document.getElementById('wkKeywords').value &&
                        window.SkyNotices && window.SkyAds && window.SkySpecial &&
                        document.getElementById('wkLimit').value==='0' &&
                        document.querySelectorAll('#wkSources input:checked').length===8 &&
                        !document.getElementById('wkRun').disabled)") == "true") { ready = true; break; }
                    await Task.Delay(100);
                  }
                  if (!ready) throw new InvalidOperationException("Weekly UI or IndexedDB unavailable");
                  using (var script = new StreamReader(typeof(Reader).Assembly.GetManifestResourceStream("WeeklyDesktopTest"))) {
                    await view.ExecuteScriptAsync(script.ReadToEnd());
                  }
                  for (int attempt = 0; ; attempt++) {
                    string result = await view.ExecuteScriptAsync("window.reviewed === true ? true : (window.testProblem || false)");
                    if (result == "true") break;
                    if (result != "false" || attempt >= 150)
                      throw new InvalidOperationException("Weekly import / history check: " + result);
                    await Task.Delay(100);
                  }
                  await view.ExecuteScriptAsync("document.getElementById('wkClose').click()");
                  await view.ExecuteScriptAsync("document.getElementById('updateButton').click()");
                  bool opened = false;
                  for (int attempt = 0; attempt < 60; attempt++) {
                    if (await view.ExecuteScriptAsync(@"!!(window.crypto.subtle &&
                        document.getElementById('updateDialog').open &&
                        document.getElementById('updateSeq').textContent === '内置 #0' &&
                        document.getElementById('updateMessage').dataset.kind !== 'error' &&
                        !document.getElementById('checkUpdates').disabled)") == "true") {
                      opened = true;
                      break;
                    }
                    await Task.Delay(100);
                  }
                  if (!opened) throw new InvalidOperationException("Update panel or IndexedDB unavailable");
                  await view.ExecuteScriptAsync("document.getElementById('closeUpdates').click()");
                }
                if (++step < routes.Length) view.Navigate(BaseUrl + "?topic=" + routes[step]);
                else { Environment.ExitCode = 0; Close(); }
                return;
              }
              await Task.Delay(100);
            }
            throw new TimeoutException(routes[step]);
          } catch (Exception error) { Fail(error); }
        };
        view.Navigate(BaseUrl + "?topic=library");
      } catch (Exception error) { Fail(error); }
    }

    void Fail(Exception error) {
      Environment.ExitCode = 1;
      if (test) File.WriteAllText("smoke-error.txt", error.ToString());
      else if (Updater.Confirming) { Close(); return; }
      else MessageBox.Show(this, "无法打开文献库。请完整解压，并检查 Microsoft Edge WebView2 运行时。也可用浏览器打开 Library 文件夹里的 index.html。\n\n" + error.Message, "天文文献库");
      Close();
    }
  }
}
