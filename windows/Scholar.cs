using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;

namespace SkyLibrary {
  // Keep this origin separate from the folder mapping. WebView2 can resolve mapped
  // paths directly, before the WebResourceRequested interception point.
  internal static class Scholar {
    const string ReaderOrigin = "https://reader.sky-library.invalid";
    const string SearchOrigin = "https://scholar.sky-library.invalid";
    const string Prefix = SearchOrigin + "/search?url=";
    const int MaxBytes = 6 * 1024 * 1024;
    const string Headers = "Access-Control-Allow-Origin: " + ReaderOrigin + "\r\n" +
      "Content-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\n" +
      "X-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'";
    static readonly HashSet<string> Crossref = new HashSet<string>(StringComparer.Ordinal) {
      "query", "query.bibliographic", "query.title", "query.author", "filter",
      "select", "rows", "offset", "sort", "order"
    };
    static readonly HashSet<string> Datacite = new HashSet<string>(StringComparer.Ordinal) {
      "query", "page[size]", "page[number]"
    };
    static readonly HashSet<string> Arxiv = new HashSet<string>(StringComparer.Ordinal) {
      "search_query", "start", "max_results", "sortBy", "sortOrder", "id_list"
    };
    static readonly Regex DirectoryRoute = new Regex(@"\Ahttps://(?:" +
      "www[.]minorplanetcenter[.]net/mpec/RecentMPECs[.]html|" +
      "mpec[.]jostjahn[.]de/MPECS-LIST[.]tsv|" +
      "cbat[.]eps[.]harvard[.]edu/cbet/RecentCBETs[.]html|" +
      "www[.]astronomerstelegram[.]org/(?:[?]displayall)?|" +
      "aero[.]cst[.]nihon-u[.]ac[.]jp/abe-s/[0-9]{4}/(?:0[1-9]|1[0-2])/(?:page/[1-9][0-9]{0,2}/)?|" +
      "www[.]alpo-astronomy[.]org/Lunar/Programs/ImpactBlog[?]pg=[1-9][0-9]{0,2}|" +
      "britastro[.]org/section_news_item/[a-z0-9][a-z0-9-]{0,180}|" +
      "britastro[.]org/(?:page/[1-9][0-9]{0,2})?[?]s=impact[+]flashes&year=[0-9]{4}&monthnum=(?:[1-9]|1[0-2])|" +
      "dataverse[.]jpl[.]nasa[.]gov/api/datasets/:persistentId/[?]persistentId=doi:10[.]48577/jpl[.][A-Z0-9]{6}|" +
      "archive[.]stsci[.]edu/doi/resolve/resolve[.]html[?]doi=10[.]17909/[a-z0-9]{2,8}(?:-[a-z0-9]{2,8}){1,3}|" +
      "api[.]figshare[.]com/v2/articles/[1-9][0-9]{0,11}/versions/[1-9][0-9]{0,5}|" +
      "api[.]figshare[.]com/v2/articles[?]item_type=8&order=published_date&order_direction=asc&page_size=100&page=[1-9][0-9]{0,2}&published_since=[0-9]{4}-[0-9]{2}-[0-9]{2})\\z",RegexOptions.CultureInvariant);
    static readonly SemaphoreSlim Slots = new SemaphoreSlim(3, 3);
    sealed class PageTooLarge : IOException { }
    sealed class Unavailable : IOException { }
    static readonly HttpClient Client = new HttpClient(new HttpClientHandler {
      AllowAutoRedirect = false, UseCookies = false, UseDefaultCredentials = false,
      AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate
    }) { Timeout = TimeSpan.FromSeconds(49), MaxResponseContentBufferSize = MaxBytes };

    static bool GetTarget(string address, out Uri target) {
      target = null;
      if (address.Length > 24576 || !address.StartsWith(Prefix, StringComparison.Ordinal)) return false;
      string encoded = address.Substring(Prefix.Length);
      if (encoded.Contains("&") || encoded.Contains("#")) return false;
      string text = Uri.UnescapeDataString(encoded);
      if (text.Length > 8192 || text.IndexOfAny(new[] {'#', '\\', '\n', '\r', '\0'}) >= 0) return false;
      int split = text.IndexOf('?');
      if (DirectoryRoute.IsMatch(text)) return Uri.TryCreate(text, UriKind.Absolute, out target);
      if (split < 0) return false;
      HashSet<string> allowed;
      switch (text.Substring(0, split)) {
        case "https://api.datacite.org/dois": allowed = Datacite; break;
        case "https://api.crossref.org/works": allowed = Crossref; break;
        case "https://export.arxiv.org/api/query": allowed = Arxiv; break;
        default: return false;
      }
      var seen = new HashSet<string>(StringComparer.Ordinal);
      foreach (string pair in text.Substring(split + 1).Split('&')) {
        int equals = pair.IndexOf('=');
        if (equals <= 0 || equals == pair.Length - 1) return false;
        string key = Uri.UnescapeDataString(pair.Substring(0, equals));
        string value = Uri.UnescapeDataString(pair.Substring(equals + 1));
        if (!allowed.Contains(key) || !seen.Add(key) || value.Trim().Length == 0 ||
            value.IndexOfAny(new[] {'\n','\r','\0'}) >= 0) return false;
        bool size = key == "rows" || key == "max_results" || key == "page[size]";
        bool page = key == "page[number]";
        if (size || page || key == "start" || key == "offset") {
          if (value.Length > 6 || !int.TryParse(value, System.Globalization.NumberStyles.None,
              System.Globalization.CultureInfo.InvariantCulture, out int n) ||
              ((size || page) && n < 1) || (size && n > 100)) return false;
        }
      }
      bool hasQuery = allowed == Arxiv
        ? seen.Contains("search_query") || seen.Contains("id_list")
        : seen.Contains("query") || seen.Contains("query.bibliographic") ||
          seen.Contains("query.title") || seen.Contains("query.author");
      return hasQuery && Uri.TryCreate(text, UriKind.Absolute, out target);
    }

    static async Task<byte[]> Download(Uri target) {
      using (var request = new HttpRequestMessage(HttpMethod.Get, target)) {
        request.Headers.UserAgent.ParseAdd("SkyLibrary/0.3.5");
        // Return 413 for size failures, not a generic 502. Bound decompressed bytes
        // while reading. Only the two indivisible public archives have a larger cap.
        int cap = target.AbsoluteUri == "https://mpec.jostjahn.de/MPECS-LIST.tsv" ||
                  target.AbsoluteUri == "https://www.astronomerstelegram.org/?displayall" ? 16 * 1024 * 1024 : MaxBytes;
        using (var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(47)))
        using (var response = await Client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token)) {
          if ((int)response.StatusCode == 429) return null;
          if ((int)response.StatusCode == 413) throw new PageTooLarge();
          if ((int)response.StatusCode == 503) throw new Unavailable();
          if (response.StatusCode != HttpStatusCode.OK) throw new HttpRequestException();
          if (response.Content.Headers.ContentLength > cap) throw new PageTooLarge();
          using (var stream = await response.Content.ReadAsStreamAsync())
          using (timeout.Token.Register(stream.Dispose))
          using (var buffer = new MemoryStream()) {
            var chunk = new byte[32768];
            int count;
            while ((count = await stream.ReadAsync(chunk, 0, chunk.Length, timeout.Token)) != 0) {
              if (buffer.Length + count > cap) throw new PageTooLarge();
              buffer.Write(chunk, 0, count);
            }
            timeout.Token.ThrowIfCancellationRequested();
            if (buffer.Length == 0) throw new InvalidDataException();
            var data = buffer.ToArray();
            new UTF8Encoding(false, true).GetCharCount(data);
            return data;
          }
        }
      }
    }

    public static void Register(CoreWebView2 view, CoreWebView2Environment env) {
      view.AddWebResourceRequestedFilter(SearchOrigin + "/*", CoreWebView2WebResourceContext.All);
      view.WebResourceRequested += async (_, e) => {
        if (!e.Request.Uri.StartsWith(SearchOrigin + "/", StringComparison.Ordinal)) return;
        try { await Serve(view, env, e); }
        // A pending fetch can be cancelled by a navigation or closing the app.
        // WebView2 may have disposed the response or deferral by the time we reply.
        catch (InvalidOperationException) { }
        catch (System.Runtime.InteropServices.COMException) { }
      };
    }

    static async Task Serve(CoreWebView2 view, CoreWebView2Environment env,
                            CoreWebView2WebResourceRequestedEventArgs e) {
      using (e.GetDeferral()) {
        void Reply(int code, string reason, byte[] body = null) {
          e.Response = env.CreateWebResourceResponse(
            new MemoryStream(body ?? Encoding.UTF8.GetBytes(reason), false), code, reason, Headers);
        }
        try {
          var r = e.Request;
          if (!Uri.TryCreate(view.Source, UriKind.Absolute, out var page) ||
              !page.GetLeftPart(UriPartial.Path).Equals(ReaderOrigin + "/index.html", StringComparison.Ordinal) ||
              r.Method != "GET" || (e.ResourceContext != CoreWebView2WebResourceContext.Fetch &&
                                    e.ResourceContext != CoreWebView2WebResourceContext.XmlHttpRequest) ||
              (r.Headers.Contains("Origin") && r.Headers.GetHeader("Origin") != ReaderOrigin)) {
            Reply(403, "Forbidden");
            return;
          }
          if (!GetTarget(r.Uri, out var target)) { Reply(400, "Bad Request"); return; }
          if (!await Slots.WaitAsync(30000)) { Reply(429, "Too Many Requests"); return; }
          try {
            byte[] data = await Download(target);
            if (data == null) Reply(429, "Too Many Requests");
            else Reply(200, "OK", data);
          } finally { Slots.Release(); }
        } catch (PageTooLarge) { Reply(413, "Payload Too Large"); }
          catch (Unavailable) { Reply(503, "Service Unavailable"); }
          catch (ObjectDisposedException) { Reply(504, "Gateway Timeout"); }
          catch (OperationCanceledException) { Reply(504, "Gateway Timeout"); }
          catch (Exception ex) when (ex is HttpRequestException || ex is IOException ||
                                     ex is InvalidDataException || ex is DecoderFallbackException) {
            Reply(502, "Bad Gateway");
          }
      }
    }

    // Probe local interception and CORS in the isolated --smoke-test profile.
    // The unsupported target must be rejected before any network access.
    public static async Task CheckBridge(CoreWebView2 view) {
      await view.ExecuteScriptAsync("window.searchProbe=0;fetch('" + Prefix +
        "' + encodeURIComponent('https://example.invalid/blocked?query=test')," +
        "{credentials:'omit',redirect:'error'}).then(r=>window.searchProbe=r.status)" +
        ".catch(()=>window.searchProbe=-1);void 0");
      for (int i = 0; i < 60; i++) {
        string status = await view.ExecuteScriptAsync("window.searchProbe");
        if (status == "400") return;
        if (status != "0") throw new InvalidOperationException("Search bridge rejected probe: " + status);
        await Task.Delay(100);
      }
      throw new TimeoutException("Search bridge unavailable");
    }
  }
}
