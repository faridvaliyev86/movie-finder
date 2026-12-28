import AVKit
import UIKit
import UniformTypeIdentifiers
import WebKit

final class MainViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, UIDocumentPickerDelegate {
    private var uiWebView: WKWebView!
    private var siteWebView: WKWebView!
    private var siteOverlay: UIView!
    private var siteCloseBtn: UIButton!
    private var sitePlayBtn: UIButton!
    private var lastSniffedMediaUrl = ""
    private var uiReady = false
    private var pendingDeepLinkImdbId = ""
    private var pendingExtractReqId: String?
    private var pendingAjaxReqIds: Set<String> = []
    private var currentAppLang = "en"
    private weak var activePlayerVC: PlayerViewController?
    private var activeSeamlessReqId = ""
    private var pendingBackupExportPayload = ""

    private static let streamSnifferJs = """
    (function(){
      if(window.__mfHooked)return;window.__mfHooked=true;
      function report(u,k){if(typeof u==='string'&&u.indexOf('http')===0&&window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.siteNative){try{window.webkit.messageHandlers.siteNative.postMessage({t:'media',u:u,k:k||'video'});}catch(e){}}}
      var origFetch=window.fetch;if(origFetch){window.fetch=function(i){try{var u=typeof i==='string'?i:(i&&i.url);report(u,'net');}catch(e){}return origFetch.apply(this,arguments);};}
      var origOpen=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){try{report(u,'net');}catch(e){}return origOpen.apply(this,arguments);};
      function scan(){try{
        document.querySelectorAll('video,source').forEach(function(el){if(el.src)report(el.src,'video');if(el.currentSrc)report(el.currentSrc,'video');});
        document.querySelectorAll('track').forEach(function(tr){if(tr.src)report(tr.src,'sub:'+(tr.label||tr.srclang||'Sub'));});
      }catch(e){}}
      setInterval(scan,1500);scan();
    })();
    """

    private static let rezkaExtractJs = """
    (function(){
      try{
        var post=function(kind,payload){window.webkit.messageHandlers.siteNative.postMessage({t:kind,d:payload});};
        var html=document.documentElement?document.documentElement.innerHTML:'';
        var titleText=document.title||'';
        var isChallenge=titleText.indexOf('Проверяем')!==-1||html.indexOf('within.website')!==-1||html.indexOf('cf-browser-verification')!==-1;
        if(isChallenge){post('extract',JSON.stringify({challenge:true,url:location.href}));return;}
        var h1=document.querySelector('h1[itemprop="name"],.b-post__title h1');
        var orig=document.querySelector('.b-post__origtitle');
        var desc=document.querySelector('.b-post__description_text');
        var img=document.querySelector('.b-sidecover img');
        var imdb=document.querySelector('.b-post__info_rates .imdb .bold');
        var kp=document.querySelector('.b-post__info_rates .kp .bold');
        var imdbId='';
        var imdbLink=document.querySelector('.b-post__info_rates .imdb a, a[href*="imdb.com/title/tt"]');
        if(imdbLink){
          var ih=imdbLink.getAttribute('href')||'';
          var mid=ih.match(/tt\\d{6,10}/i);
          if(mid){imdbId=mid[0].toLowerCase();}
          else{
            var mh=ih.match(/\\/help\\/([^\\/]+)/);
            if(mh){try{var dec=atob(decodeURIComponent(mh[1]));var mid2=dec.match(/tt\\d{6,10}/i);if(mid2)imdbId=mid2[0].toLowerCase();}catch(e){}}
          }
        }
        var idEl=document.querySelector('#send-video-issue,[data-id]');
        var id=idEl?idEl.getAttribute('data-id'):'';
        if(!id){var mId=location.pathname.match(/\\/(\\d+)-/);if(mId)id=mId[1];}
        var translators=[];
        document.querySelectorAll('#translators-list [data-translator_id]').forEach(function(el){
          var p=el.parentElement;
          translators.push({
            id:el.getAttribute('data-translator_id')||'',
            name:(el.textContent||'').trim(),
            active:el.classList.contains('active')||!!(p&&p.classList.contains('active')),
            camrip:el.getAttribute('data-camrip')||'0',
            ads:el.getAttribute('data-ads')||'0',
            director:el.getAttribute('data-director')||'0',
            premium:(el.innerHTML&&/prem/i.test(el.innerHTML))||/prem/i.test(el.className||'')||!!(p&&/prem/i.test(p.className||''))
          });
        });
        var seasons=[];
        document.querySelectorAll('#simple-seasons-tabs .b-simple_season__item').forEach(function(el){
          seasons.push({id:el.getAttribute('data-tab_id')||'',name:(el.textContent||'').trim(),active:el.classList.contains('active')});
        });
        var episodes=[];
        document.querySelectorAll('#simple-episodes-tabs .b-simple_episode__item').forEach(function(el){
          episodes.push({season:el.getAttribute('data-season_id')||'',episode:el.getAttribute('data-episode_id')||'',name:(el.textContent||'').trim(),active:el.classList.contains('active')});
        });
        var isSeries=seasons.length>0||episodes.length>0||html.indexOf('initCDNSeriesEvents')!==-1;
        var rawStreams='';var rawSubtitles='';var defTransId='';
        if(window.CDNPlayerInfo){rawStreams=CDNPlayerInfo.streams||'';rawSubtitles=CDNPlayerInfo.subtitle||'';}
        var scripts=document.querySelectorAll('script');
        for(var i=0;i<scripts.length;i++){
          var st=scripts[i].textContent||'';
          var mi=st.match(/initCDN(?:Movies|Series)Events\\s*\\(\\s*(\\d+)\\s*,\\s*(\\d+)/);
          if(mi){if(!id)id=mi[1];defTransId=mi[2];}
          if(!rawStreams){var ms=st.match(/"streams"\\s*:\\s*"([^"]+)"/);if(ms)rawStreams=ms[1].replace(/\\\\\\//g,'/');}
          if(!rawSubtitles){var msub=st.match(/"subtitle"\\s*:\\s*"([^"]+)"/);if(msub)rawSubtitles=msub[1].replace(/\\\\\\//g,'/');}
        }
        if(translators.length===0&&defTransId){translators.push({id:defTransId,name:'Default',active:true,camrip:'0',ads:'0',director:'0'});}
        var infoLines=[];
        document.querySelectorAll('.b-post__info tr').forEach(function(tr){
          var tds=tr.querySelectorAll('td');if(tds.length>=2){
            var k=(tds[0].textContent||'').trim();var v=(tds[1].textContent||'').replace(/\\s+/g,' ').trim();
            if(/Год|Страна|Жанр|Время|Режиссер/i.test(k)&&v)infoLines.push(v);
          }
        });
        var ratingParts=[];
        if(imdb&&imdb.textContent)ratingParts.push('IMDb '+imdb.textContent.trim());
        if(kp&&kp.textContent)ratingParts.push('KP '+kp.textContent.trim());
        post('extract',JSON.stringify({
          challenge:false, id:id, imdbId:imdbId, url:location.href,
          title:h1?(h1.textContent||'').trim():titleText,
          origTitle:orig?(orig.textContent||'').trim():'',
          posterUrl:img?(img.src||''):'',
          description:desc?(desc.textContent||'').trim():'',
          rating:ratingParts.join(' · '),
          meta:infoLines.slice(0,4).join(' · '),
          isSeries:isSeries, translators:translators, seasons:seasons, episodes:episodes,
          rawStreams:rawStreams, rawSubtitles:rawSubtitles
        }));
      }catch(e){window.webkit.messageHandlers.siteNative.postMessage({t:'extract',d:JSON.stringify({error:String(e)})});}
    })();
    """

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        _ = LocalStreamProxy.shared.ensureStarted()

        setupUiWebView()
        setupSiteWebView()

        OfflineDownloadManager.shared.onUpdate = { [weak self] list in
            guard let self, self.uiReady,
                  let data = try? JSONSerialization.data(withJSONObject: list),
                  let json = String(data: data, encoding: .utf8) else { return }
            self.uiWebView.evaluateJavaScript("window.__onDownloadsUpdate && window.__onDownloadsUpdate(\(json))")
        }
    }

    private func setupUiWebView() {
        let ucc = WKUserContentController()
        ucc.add(self, name: "mfNative")
        if let bridgeUrl = Bundle.main.url(forResource: "ios_bridge", withExtension: "js"),
           let bridgeJs = try? String(contentsOf: bridgeUrl, encoding: .utf8) {
            ucc.addUserScript(WKUserScript(source: bridgeJs, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        let cfg = WKWebViewConfiguration()
        cfg.userContentController = ucc
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []

        uiWebView = WKWebView(frame: view.bounds, configuration: cfg)
        uiWebView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        uiWebView.backgroundColor = .black
        uiWebView.isOpaque = false
        uiWebView.scrollView.contentInsetAdjustmentBehavior = .never
        uiWebView.navigationDelegate = self
        uiWebView.uiDelegate = self
        view.addSubview(uiWebView)

        if let webDir = Bundle.main.url(forResource: "web", withExtension: nil),
           FileManager.default.fileExists(atPath: webDir.appendingPathComponent("index.html").path) {
            uiWebView.loadFileURL(webDir.appendingPathComponent("index.html"), allowingReadAccessTo: webDir)
        }
    }

    private func setupSiteWebView() {
        siteOverlay = UIView(frame: view.bounds)
        siteOverlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        siteOverlay.backgroundColor = .black
        siteOverlay.isHidden = true

        let ucc = WKUserContentController()
        ucc.add(self, name: "siteNative")
        let cfg = WKWebViewConfiguration()
        cfg.userContentController = ucc
        cfg.allowsInlineMediaPlayback = true

        siteWebView = WKWebView(frame: .zero, configuration: cfg)
        siteWebView.customUserAgent = LocalStreamProxy.defaultUserAgent
        siteWebView.navigationDelegate = self
        siteWebView.translatesAutoresizingMaskIntoConstraints = false
        siteOverlay.addSubview(siteWebView)

        siteCloseBtn = UIButton(type: .system)
        siteCloseBtn.setTitle("Close", for: .normal)
        siteCloseBtn.setTitleColor(.white, for: .normal)
        siteCloseBtn.backgroundColor = UIColor(white: 0.16, alpha: 1.0)
        siteCloseBtn.layer.cornerRadius = 8
        siteCloseBtn.translatesAutoresizingMaskIntoConstraints = false
        siteCloseBtn.addTarget(self, action: #selector(onSiteCloseTapped), for: .touchUpInside)
        siteOverlay.addSubview(siteCloseBtn)

        sitePlayBtn = UIButton(type: .system)
        sitePlayBtn.setTitle("Play Stream", for: .normal)
        sitePlayBtn.setTitleColor(.black, for: .normal)
        sitePlayBtn.backgroundColor = .white
        sitePlayBtn.layer.cornerRadius = 8
        sitePlayBtn.titleLabel?.font = .systemFont(ofSize: 13, weight: .bold)
        sitePlayBtn.isHidden = true
        sitePlayBtn.translatesAutoresizingMaskIntoConstraints = false
        sitePlayBtn.addTarget(self, action: #selector(onSitePlayTapped), for: .touchUpInside)
        siteOverlay.addSubview(sitePlayBtn)

        view.addSubview(siteOverlay)
        let safe = siteOverlay.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            siteCloseBtn.topAnchor.constraint(equalTo: safe.topAnchor, constant: 8),
            siteCloseBtn.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -12),
            siteCloseBtn.widthAnchor.constraint(equalToConstant: 78),
            siteCloseBtn.heightAnchor.constraint(equalToConstant: 34),

            sitePlayBtn.topAnchor.constraint(equalTo: safe.topAnchor, constant: 8),
            sitePlayBtn.trailingAnchor.constraint(equalTo: siteCloseBtn.leadingAnchor, constant: -8),
            sitePlayBtn.widthAnchor.constraint(equalToConstant: 108),
            sitePlayBtn.heightAnchor.constraint(equalToConstant: 34),

            siteWebView.topAnchor.constraint(equalTo: siteCloseBtn.bottomAnchor, constant: 8),
            siteWebView.bottomAnchor.constraint(equalTo: siteOverlay.bottomAnchor),
            siteWebView.leadingAnchor.constraint(equalTo: siteOverlay.leadingAnchor),
            siteWebView.trailingAnchor.constraint(equalTo: siteOverlay.trailingAnchor)
        ])
    }

    @objc private func onSitePlayTapped() {
        let u = lastSniffedMediaUrl
        guard !u.isEmpty else { return }
        let ref = siteWebView.url?.absoluteString ?? ""
        let pageTitle = siteWebView.title ?? "Video"
        siteOverlay.isHidden = true
        sitePlayBtn.isHidden = true
        lastSniffedMediaUrl = ""
        siteWebView.load(URLRequest(url: URL(string: "about:blank")!))
        let p = PlayerViewController.Payload(
            streamUrl: u,
            fallbackUrl: "",
            title: pageTitle,
            referer: ref,
            cookie: "",
            resumeSec: 0,
            qualities: [],
            streams: [["quality": "Stream", "url": u, "mp4Url": ""]],
            qualityIndex: 0,
            translators: [],
            translatorId: "",
            subtitles: [],
            subtitleIndex: -1,
            subtitleOffsetMs: 0,
            hasPrev: false,
            hasNext: false,
            mediaKey: "",
            imdbId: "",
            isSeries: false,
            season: "",
            episode: "",
            autoNext: false,
            lang: currentAppLang,
            posterUrl: ""
        )
        presentNativePlayer(p)
    }

    @objc private func onSiteCloseTapped() {
        siteOverlay.isHidden = true
        sitePlayBtn.isHidden = true
        lastSniffedMediaUrl = ""
        siteWebView.load(URLRequest(url: URL(string: "about:blank")!))
        if let req = pendingExtractReqId {
            pendingExtractReqId = nil
            replyToJs(reqId: req, ok: false, payload: "Cancelled")
        }
    }

    func handleIncomingURL(_ url: URL) {
        let raw = url.absoluteString
        guard let re = try? NSRegularExpression(pattern: "(tt\\d{5,})", options: .caseInsensitive) else { return }
        let ns = raw as NSString
        guard let m = re.firstMatch(in: raw, range: NSRange(location: 0, length: ns.length)) else { return }
        let imdbId = ns.substring(with: m.range(at: 1)).lowercased()
        if uiReady {
            uiWebView.evaluateJavaScript("window.__openImdbDeepLink && window.__openImdbDeepLink(\(jsQuote(imdbId)))")
        } else {
            pendingDeepLinkImdbId = imdbId
        }
    }

    func onAppForegrounded() {
        if uiReady {
            uiWebView.evaluateJavaScript("window.__onAppResumed && window.__onAppResumed()")
        }
    }

    // MARK: - WKNavigationDelegate
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if webView === uiWebView {
            uiReady = true
            if !pendingDeepLinkImdbId.isEmpty {
                let id = pendingDeepLinkImdbId
                pendingDeepLinkImdbId = ""
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                    self.uiWebView.evaluateJavaScript("window.__openImdbDeepLink && window.__openImdbDeepLink(\(self.jsQuote(id)))")
                }
            }
            return
        }
        if webView === siteWebView {
            if !siteOverlay.isHidden {
                siteWebView.evaluateJavaScript(Self.streamSnifferJs)
            }
            if pendingExtractReqId != nil {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
                    if self.pendingExtractReqId != nil {
                        self.siteWebView.evaluateJavaScript(Self.rezkaExtractJs)
                    }
                }
            }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if webView === siteWebView, let req = pendingExtractReqId {
            pendingExtractReqId = nil
            replyToJs(reqId: req, ok: false, payload: error.localizedDescription)
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if webView === siteWebView, let req = pendingExtractReqId {
            pendingExtractReqId = nil
            replyToJs(reqId: req, ok: false, payload: error.localizedDescription)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if webView === siteWebView, let u = navigationAction.request.url?.absoluteString {
            if StreamDetector.isBlockedAdUrl(u) || (!u.hasPrefix("http://") && !u.hasPrefix("https://") && u != "about:blank") {
                decisionHandler(.cancel)
                return
            }
        }
        decisionHandler(.allow)
    }

    // MARK: - Synchronous Bridge via WKUIDelegate prompt
    func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (String?) -> Void
    ) {
        guard prompt.hasPrefix("__mf_sync:"),
              let data = String(prompt.dropFirst(10)).data(using: .utf8),
              let msg = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let fn = msg["fn"] as? String else {
            completionHandler(nil)
            return
        }
        let args = (msg["args"] as? [Any]) ?? []
        let val = handleSyncCall(fn: fn, args: args)
        let wrapped: [String: Any] = ["v": val as Any]
        if let out = try? JSONSerialization.data(withJSONObject: wrapped), let str = String(data: out, encoding: .utf8) {
            completionHandler(str)
        } else {
            completionHandler("{\"v\":null}")
        }
    }

    private func handleSyncCall(fn: String, args: [Any]) -> Any? {
        switch fn {
        case "getAppVersion":
            return (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "7.28.2"
        case "isSystemDarkTheme":
            return traitCollection.userInterfaceStyle == .dark
        case "getSavedProgress":
            let key = (args.first as? String) ?? ""
            return key.isEmpty ? 0 : UserDefaults.standard.integer(forKey: "mf_pos_\(key)")
        case "getAllSavedProgressJson":
            let keys = UserDefaults.standard.stringArray(forKey: "mf_progress_keys") ?? []
            var out: [String: Any] = [:]
            for k in keys {
                let pos = UserDefaults.standard.integer(forKey: "mf_pos_\(k)")
                let dur = UserDefaults.standard.integer(forKey: "mf_dur_\(k)")
                let ts = UserDefaults.standard.object(forKey: "mf_ts_\(k)") as? Int64 ?? 0
                out[k] = ["pos": pos, "dur": dur, "ts": ts]
            }
            if let data = try? JSONSerialization.data(withJSONObject: out), let s = String(data: data, encoding: .utf8) {
                return s
            }
            return "{}"
        case "getDownloads":
            return OfflineDownloadManager.shared.getAllJsonString()
        case "isDownloadsWifiOnly":
            return OfflineDownloadManager.shared.isWifiOnly()
        case "findCompletedDownload":
            let key = (args.first as? String) ?? ""
            return OfflineDownloadManager.shared.findCompletedByMediaKey(key)?.id ?? ""
        case "startDownloadV2":
            let title = strArg(args, 0)
            let quality = strArg(args, 1)
            let mediaKey = strArg(args, 2)
            let imdbId = strArg(args, 3)
            let pageUrl = strArg(args, 4)
            let downloadUrl = strArg(args, 5)
            let referer = strArg(args, 6)
            let posterUrl = strArg(args, 7)
            let subLabel = strArg(args, 8)
            let subUrl = strArg(args, 9)
            let transId = strArg(args, 10)
            return OfflineDownloadManager.shared.startDownload(
                title: title, quality: quality, mediaKey: mediaKey, imdbId: imdbId, pageUrl: pageUrl,
                downloadUrl: downloadUrl, referer: referer, cookie: "", posterUrl: posterUrl,
                subtitleLabel: subLabel, subtitleUrl: subUrl, translatorId: transId
            )
        case "deleteDownloadByMediaKey":
            return OfflineDownloadManager.shared.deleteByMediaKey(strArg(args, 0))
        case "refreshDownloadUrlV2":
            return OfflineDownloadManager.shared.refreshDownloadUrlAndResume(
                id: strArg(args, 0), newUrl: strArg(args, 1), referer: strArg(args, 2), cookie: "", quality: strArg(args, 3)
            )
        default:
            return nil
        }
    }

    // MARK: - Async JS Messages
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "siteNative", let body = message.body as? [String: Any], let t = body["t"] as? String {
            if t == "extract", let d = body["d"] as? String {
                handleRezkaExtractResult(d)
            } else if t == "ajax", let reqId = body["id"] as? String, pendingAjaxReqIds.remove(reqId) != nil {
                let ok = (body["ok"] as? Bool) ?? false
                let res = (body["res"] as? String) ?? ""
                replyToJs(reqId: reqId, ok: ok, payload: res)
            } else if t == "media", let u = body["u"] as? String, !siteOverlay.isHidden {
                let low = u.lowercased()
                if (low.contains(".m3u8") || low.contains(".mp4")) && !StreamDetector.isBlockedAdUrl(u) {
                    lastSniffedMediaUrl = u
                    DispatchQueue.main.async { self.sitePlayBtn?.isHidden = false }
                }
            }
            return
        }

        guard message.name == "mfNative", let body = message.body as? [String: Any],
              let fn = body["fn"] as? String else { return }
        let args = (body["args"] as? [Any]) ?? []
        handleAsyncCall(fn: fn, args: args)
    }

    private func handleAsyncCall(fn: String, args: [Any]) {
        switch fn {
        case "setThemeMode":
            let mode = strArg(args, 0)
            overrideUserInterfaceStyle = mode == "light" ? .light : (mode == "dark" ? .dark : .unspecified)
        case "setAppLang":
            currentAppLang = strArg(args, 0).lowercased() == "ru" ? "ru" : "en"
        case "openAirPlay":
            let picker = AVRoutePickerView(frame: CGRect(x: 0, y: 0, width: 44, height: 44))
            picker.prioritizesVideoDevices = true
            view.addSubview(picker)
            for sub in picker.subviews {
                if let btn = sub as? UIButton {
                    btn.sendActions(for: .touchUpInside)
                }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { picker.removeFromSuperview() }
        case "unsupported":
            replyToJs(reqId: strArg(args, 0), ok: false, payload: strArg(args, 1))
        case "fetchText":
            let reqId = strArg(args, 0)
            let urlStr = strArg(args, 1)
            Task { await self.performFetchText(reqId: reqId, urlStr: urlStr) }
        case "loadRezkaMovie":
            let reqId = strArg(args, 0)
            let urlStr = strArg(args, 1)
            if let prev = pendingExtractReqId, prev != reqId {
                replyToJs(reqId: prev, ok: false, payload: "Superseded")
            }
            pendingExtractReqId = reqId
            if let u = URL(string: urlStr) {
                siteWebView.load(URLRequest(url: u))
            } else {
                pendingExtractReqId = nil
                replyToJs(reqId: reqId, ok: false, payload: "Invalid URL")
            }
        case "loadKinoGoMovie":
            let reqId = strArg(args, 0)
            let imdbId = strArg(args, 1)
            let title = strArg(args, 2)
            let year = intArg(args, 3)
            let isSeries = boolArg(args, 4)
            Task {
                let json = await KinoGoClient.resolveAndLoad(imdbId: imdbId, title: title, year: year, isSeries: isSeries)
                self.replyToJs(reqId: reqId, ok: true, payload: json)
            }
        case "fetchRezkaStreams":
            let reqId = strArg(args, 0)
            let movieId = strArg(args, 1)
            let transId = strArg(args, 2)
            let isSeries = boolArg(args, 3)
            let season = strArg(args, 4)
            let episode = strArg(args, 5)
            let camrip = strArg(args, 6)
            let ads = strArg(args, 7)
            let director = strArg(args, 8)
            pendingAjaxReqIds.insert(reqId)
            var items: [String] = [
                "id=\(urlEncode(movieId))",
                "translator_id=\(urlEncode(transId))",
                "action=\(isSeries ? "get_stream" : "get_movie")"
            ]
            if isSeries {
                items.append("season=\(urlEncode(season.isEmpty ? "1" : season))")
                items.append("episode=\(urlEncode(episode.isEmpty ? "1" : episode))")
            } else {
                items.append("is_camrip=\(urlEncode(camrip.isEmpty ? "0" : camrip))")
                items.append("is_ads=\(urlEncode(ads.isEmpty ? "0" : ads))")
                items.append("is_director=\(urlEncode(director.isEmpty ? "0" : director))")
            }
            let bodyStr = items.joined(separator: "&")
            let js = """
            (function(){
              fetch('/ajax/get_cdn_series/?t='+Date.now(),{
                method:'POST',credentials:'include',
                headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8','X-Requested-With':'XMLHttpRequest'},
                body:\(jsQuote(bodyStr))
              }).then(function(r){return r.text();}).then(function(txt){
                try{
                  var j=JSON.parse(txt);
                  var seasons=[];var episodes=[];
                  if(j.seasons){var d1=document.createElement('div');d1.innerHTML=j.seasons;d1.querySelectorAll('.b-simple_season__item').forEach(function(el){seasons.push({id:el.getAttribute('data-tab_id')||'',name:(el.textContent||'').trim(),active:el.classList.contains('active')});});}
                  if(j.episodes){var d2=document.createElement('div');d2.innerHTML=j.episodes;d2.querySelectorAll('.b-simple_episode__item').forEach(function(el){episodes.push({season:el.getAttribute('data-season_id')||'',episode:el.getAttribute('data-episode_id')||'',name:(el.textContent||'').trim(),active:el.classList.contains('active')});});}
                  window.webkit.messageHandlers.siteNative.postMessage({t:'ajax',id:\(jsQuote(reqId)),ok:true,res:JSON.stringify({success:!!j.success,message:j.message||'',rawStreams:j.url||'',rawSubtitles:j.subtitle||'',seasons:seasons,episodes:episodes})});
                }catch(e){window.webkit.messageHandlers.siteNative.postMessage({t:'ajax',id:\(jsQuote(reqId)),ok:false,res:'Invalid response from rezka'});}
              }).catch(function(e){window.webkit.messageHandlers.siteNative.postMessage({t:'ajax',id:\(jsQuote(reqId)),ok:false,res:String(e)});});
            })();
            """
            siteWebView.evaluateJavaScript(js) { [weak self] _, error in
                if let error, let self, self.pendingAjaxReqIds.remove(reqId) != nil {
                    self.replyToJs(reqId: reqId, ok: false, payload: error.localizedDescription)
                }
            }
        case "probeStreamDurations":
            let reqId = strArg(args, 0)
            let urlsJson = strArg(args, 1)
            let referer = strArg(args, 2)
            Task { await self.probeDurations(reqId: reqId, urlsJson: urlsJson, referer: referer) }
        case "probeLiveChannels":
            let reqId = strArg(args, 0)
            let channelsJson = strArg(args, 1)
            let minHeight = max(0, intArg(args, 2))
            Task { await self.probeLiveChannels(reqId: reqId, channelsJson: channelsJson, minHeight: minHeight) }
        case "openWebPage":
            let urlStr = strArg(args, 0)
            lastSniffedMediaUrl = ""
            sitePlayBtn.isHidden = true
            siteOverlay.isHidden = false
            if let u = URL(string: urlStr) { siteWebView.load(URLRequest(url: u)) }
        case "openYouTubeTrailer":
            let vid = strArg(args, 0).replacingOccurrences(of: "[^a-zA-Z0-9_-]", with: "", options: .regularExpression)
            if !vid.isEmpty, let u = URL(string: "https://www.youtube.com/watch?v=\(vid)") {
                UIApplication.shared.open(u)
            }
        case "shareMovie":
            let title = strArg(args, 0)
            let year = strArg(args, 1)
            let rating = strArg(args, 2)
            let overview = strArg(args, 3)
            let imdbId = strArg(args, 5)
            var text = title.isEmpty ? "Movie" : title
            if !year.isEmpty { text += " (\(year))" }
            if !rating.isEmpty { text += " · \(rating)" }
            if !overview.isEmpty { text += "\n\n" + String(overview.prefix(160)) }
            if !imdbId.isEmpty { text += "\n\nIMDb: https://www.imdb.com/title/\(imdbId)/" }
            let vc = UIActivityViewController(activityItems: [text], applicationActivities: nil)
            if let pop = vc.popoverPresentationController {
                pop.sourceView = view
                pop.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
            }
            present(vc, animated: true)
        case "playOnPhoneV5":
            let streamsArr = parseJsonArray(strArg(args, 6))
            var parsedQualities = parseJsonArray(strArg(args, 5))
            if parsedQualities.isEmpty && !streamsArr.isEmpty {
                parsedQualities = streamsArr.map { st in
                    let lbl = (st["quality"] as? String) ?? (st["label"] as? String) ?? "Stream"
                    return ["label": lbl]
                }
            }
            let p = PlayerViewController.Payload(
                streamUrl: strArg(args, 0),
                fallbackUrl: strArg(args, 1),
                title: strArg(args, 2),
                referer: strArg(args, 3),
                cookie: "",
                resumeSec: doubleArg(args, 4),
                qualities: parsedQualities,
                streams: streamsArr,
                qualityIndex: intArg(args, 7),
                translators: parseJsonArray(strArg(args, 8)),
                translatorId: strArg(args, 9),
                subtitles: parseJsonArray(strArg(args, 10)),
                subtitleIndex: intArg(args, 11),
                subtitleOffsetMs: intArg(args, 12),
                hasPrev: boolArg(args, 13),
                hasNext: boolArg(args, 14),
                mediaKey: strArg(args, 15),
                imdbId: strArg(args, 16),
                isSeries: boolArg(args, 17),
                season: strArg(args, 18),
                episode: strArg(args, 19),
                autoNext: boolArg(args, 20),
                lang: strArg(args, 21),
                posterUrl: strArg(args, 22)
            )
            presentNativePlayer(p)
        case "deliverSeamlessStream":
            let reqId = strArg(args, 0)
            let pJson = strArg(args, 1)
            if reqId == activeSeamlessReqId, let obj = parseJsonDict(pJson) {
                activePlayerVC?.applySeamlessSwitch(json: obj)
            }
        case "updatePlayerTranslators":
            let tArr = parseJsonArray(strArg(args, 0))
            let tid = strArg(args, 1)
            activePlayerVC?.updateTranslators(tArr, translatorId: tid)
        case "saveProgressWithTs":
            let key = strArg(args, 0)
            guard !key.isEmpty else { return }
            var pos = max(0, Int64(doubleArg(args, 1)))
            let dur = max(0, Int64(doubleArg(args, 2)))
            let ts = Int64(doubleArg(args, 3))
            if dur > 60 && pos > dur - 15 { pos = 0 }
            let sp = UserDefaults.standard
            let curTs = sp.object(forKey: "mf_ts_\(key)") as? Int64 ?? 0
            if curTs > 0 && ts > 0 && ts < curTs { return }
            sp.set(pos, forKey: "mf_pos_\(key)")
            sp.set(dur, forKey: "mf_dur_\(key)")
            sp.set(ts > 0 ? ts : Int64(Date().timeIntervalSince1970 * 1000), forKey: "mf_ts_\(key)")
            var keys = sp.stringArray(forKey: "mf_progress_keys") ?? []
            if !keys.contains(key) {
                keys.append(key)
                sp.set(keys, forKey: "mf_progress_keys")
            }
        case "setDownloadsWifiOnly":
            OfflineDownloadManager.shared.setWifiOnly(boolArg(args, 0))
        case "pauseDownload":
            OfflineDownloadManager.shared.pauseDownload(id: strArg(args, 0))
        case "resumeDownload":
            OfflineDownloadManager.shared.resumeDownload(id: strArg(args, 0))
        case "deleteDownload":
            OfflineDownloadManager.shared.deleteDownload(id: strArg(args, 0))
        case "playOfflineDownload":
            let id = strArg(args, 0)
            guard let item = OfflineDownloadManager.shared.getItem(id),
                  FileManager.default.fileExists(atPath: item.videoPath) else { return }
            let mKey = item.mediaKey.isEmpty ? "offline:\(item.id)" : item.mediaKey
            let pos = Double(UserDefaults.standard.integer(forKey: "mf_pos_\(mKey)"))
            var subs: [[String: Any]] = []
            if !item.subtitlePath.isEmpty && FileManager.default.fileExists(atPath: item.subtitlePath) {
                subs.append([
                    "label": item.subtitleLabel.isEmpty ? "Offline" : item.subtitleLabel,
                    "url": URL(fileURLWithPath: item.subtitlePath).absoluteString,
                    "lang": "en"
                ])
            }
            let p = PlayerViewController.Payload(
                streamUrl: URL(fileURLWithPath: item.videoPath).absoluteString,
                fallbackUrl: "",
                title: item.title,
                referer: "",
                cookie: "",
                resumeSec: pos,
                qualities: [],
                streams: [],
                qualityIndex: 0,
                translators: [],
                translatorId: "",
                subtitles: subs,
                subtitleIndex: subs.isEmpty ? -1 : 0,
                subtitleOffsetMs: 0,
                hasPrev: false,
                hasNext: false,
                mediaKey: mKey,
                imdbId: item.imdbId,
                isSeries: false,
                season: "",
                episode: "",
                autoNext: false,
                lang: currentAppLang,
                posterUrl: item.posterUrl
            )
            presentNativePlayer(p)
        case "exportBackupJson":
            let json = strArg(args, 0)
            guard !json.isEmpty else { return }
            let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("movie-finder-backup.json")
            try? Data(json.utf8).write(to: tmp)
            let vc = UIActivityViewController(activityItems: [tmp], applicationActivities: nil)
            if let pop = vc.popoverPresentationController {
                pop.sourceView = view
                pop.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
            }
            present(vc, animated: true)
        case "importBackupJson":
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.json, .plainText])
            picker.delegate = self
            present(picker, animated: true)
        default:
            break
        }
    }

    private func presentNativePlayer(_ p: PlayerViewController.Payload) {
        let vc = PlayerViewController(payload: p)
        activePlayerVC = vc
        vc.onPlayerAction = { [weak self] action, info in
            guard let self else { return }
            if action == "switchAudio" || action == "switchQuality" || action == "prevEpisode" || action == "nextEpisode" {
                let reqId = "ios_sw_\(Int(Date().timeIntervalSince1970 * 1000))"
                self.activeSeamlessReqId = reqId
                if let data = try? JSONSerialization.data(withJSONObject: info),
                   let pStr = String(data: data, encoding: .utf8) {
                    let js = "window.__seamlessPlayerSwitch && window.__seamlessPlayerSwitch(\(self.jsQuote(reqId)),\(self.jsQuote(action)),\(self.jsQuote(pStr)))"
                    self.uiWebView.evaluateJavaScript(js)
                }
                return
            }
            if let data = try? JSONSerialization.data(withJSONObject: info),
               let pStr = String(data: data, encoding: .utf8) {
                let js = "window.__phonePlayerAction && window.__phonePlayerAction(\(self.jsQuote(action)),\(self.jsQuote(pStr)))"
                self.uiWebView.evaluateJavaScript(js)
            }
        }
        present(vc, animated: true)
    }

    private func handleRezkaExtractResult(_ json: String) {
        guard let reqId = pendingExtractReqId else { return }
        if let dict = parseJsonDict(json), (dict["challenge"] as? Bool) == true {
            // Let JS auto-fall back to backup mirrors (hdrezka.me / hdrezka.ag) if challenge does not clear in 3.5s
            DispatchQueue.main.asyncAfter(deadline: .now() + 3.5) { [weak self] in
                guard let self, self.pendingExtractReqId == reqId else { return }
                self.pendingExtractReqId = nil
                self.siteOverlay.isHidden = true
                self.replyToJs(reqId: reqId, ok: false, payload: "Mirror challenged")
            }
            return
        }
        pendingExtractReqId = nil
        siteOverlay.isHidden = true
        replyToJs(reqId: reqId, ok: true, payload: json)
    }

    private func performFetchText(reqId: String, urlStr: String) async {
        guard let url = URL(string: urlStr), urlStr.hasPrefix("http://") || urlStr.hasPrefix("https://") else {
            replyToJs(reqId: reqId, ok: false, payload: "Invalid URL")
            return
        }
        var req = URLRequest(url: url, timeoutInterval: 20)
        req.setValue(LocalStreamProxy.defaultUserAgent, forHTTPHeaderField: "User-Agent")
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                  let txt = String(data: data, encoding: .utf8) else {
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                replyToJs(reqId: reqId, ok: false, payload: "HTTP \(code)")
                return
            }
            replyToJs(reqId: reqId, ok: true, payload: txt)
        } catch {
            replyToJs(reqId: reqId, ok: false, payload: error.localizedDescription)
        }
    }

    private func probeDurations(reqId: String, urlsJson: String, referer: String) async {
        guard let data = urlsJson.data(using: .utf8),
              let arr = (try? JSONSerialization.jsonObject(with: data)) as? [String], !arr.isEmpty else {
            replyToJs(reqId: reqId, ok: true, payload: "[]")
            return
        }
        let limited = Array(arr.prefix(6))
        var results = [Int](repeating: -1, count: limited.count)
        await withTaskGroup(of: (Int, Int).self) { group in
            for (i, u) in limited.enumerated() {
                group.addTask {
                    let dur = await self.probeSingleDuration(urlStr: u, referer: referer)
                    return (i, Int(dur.rounded()))
                }
            }
            for await (idx, val) in group {
                results[idx] = val
            }
        }
        if let outData = try? JSONSerialization.data(withJSONObject: results),
           let s = String(data: outData, encoding: .utf8) {
            replyToJs(reqId: reqId, ok: true, payload: s)
        } else {
            replyToJs(reqId: reqId, ok: true, payload: "[]")
        }
    }

    private func probeSingleDuration(urlStr: String, referer: String) async -> Double {
        guard let body = await fetchSmallText(urlStr: urlStr, referer: referer), !body.isEmpty else { return -1 }
        let dur = StreamDetector.parseHlsDurationSeconds(body)
        if dur > 0 { return dur }
        let variant = StreamDetector.extractFirstHlsVariantUrl(body, baseUrl: urlStr)
        if !variant.isEmpty, let child = await fetchSmallText(urlStr: variant, referer: referer) {
            return StreamDetector.parseHlsDurationSeconds(child)
        }
        return -1
    }

    private func fetchSmallText(urlStr: String, referer: String) async -> String? {
        guard let url = URL(string: urlStr) else { return nil }
        var req = URLRequest(url: url, timeoutInterval: 5)
        req.setValue(LocalStreamProxy.defaultUserAgent, forHTTPHeaderField: "User-Agent")
        if !referer.isEmpty { req.setValue(referer, forHTTPHeaderField: "Referer") }
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { return nil }
            return String(data: data.prefix(262_144), encoding: .utf8)
        } catch {
            return nil
        }
    }

    private func probeLiveChannels(reqId: String, channelsJson: String, minHeight: Int) async {
        guard let data = channelsJson.data(using: .utf8),
              let arr = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]], !arr.isEmpty else {
            replyToJs(reqId: reqId, ok: true, payload: "{}")
            return
        }
        var tasks: [(String, [[String: Any]])] = []
        for item in arr {
            let id = (item["id"] as? String) ?? (item["key"] as? String) ?? ""
            guard !id.isEmpty else { continue }
            var candidates: [[String: Any]] = []
            if let streamObjs = item["streams"] as? [[String: Any]], !streamObjs.isEmpty {
                candidates = streamObjs
            } else if let urls = item["urls"] as? [String] {
                let ref = (item["referer"] as? String) ?? ""
                let ua = (item["userAgent"] as? String) ?? ""
                let hh = (item["heightHint"] as? Int) ?? 0
                candidates = urls.map { ["url": $0, "referer": ref, "userAgent": ua, "heightHint": hh] }
            }
            guard !candidates.isEmpty else { continue }
            tasks.append((id, candidates))
        }
        var results: [String: [String: Any]] = [:]
        await withTaskGroup(of: (String, [String: Any]).self) { group in
            let maxConcurrent = 6
            var nextIdx = 0
            while nextIdx < min(maxConcurrent, tasks.count) {
                let (id, cands) = tasks[nextIdx]
                nextIdx += 1
                group.addTask {
                    let res = await self.probeBestLiveCandidate(streams: cands, minHeight: minHeight)
                    return (id, res)
                }
            }
            for await (k, val) in group {
                results[k] = val
                if nextIdx < tasks.count {
                    let (id, cands) = tasks[nextIdx]
                    nextIdx += 1
                    group.addTask {
                        let res = await self.probeBestLiveCandidate(streams: cands, minHeight: minHeight)
                        return (id, res)
                    }
                }
            }
        }
        if let outData = try? JSONSerialization.data(withJSONObject: results),
           let s = String(data: outData, encoding: .utf8) {
            replyToJs(reqId: reqId, ok: true, payload: s)
        } else {
            replyToJs(reqId: reqId, ok: true, payload: "{}")
        }
    }

    private func probeBestLiveCandidate(streams: [[String: Any]], minHeight: Int) async -> [String: Any] {
        var bestUrl = ""
        var bestHeight = -1
        for st in streams {
            let rawUrl = ((st["url"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let referer = (st["referer"] as? String) ?? ""
            let userAgent = (st["userAgent"] as? String) ?? ""
            let heightHint = (st["heightHint"] as? Int) ?? 0
            guard let u = URL(string: rawUrl), rawUrl.hasPrefix("http://") || rawUrl.hasPrefix("https://") else { continue }
            var req = URLRequest(url: u, timeoutInterval: 3.5)
            req.setValue(userAgent.isEmpty ? LocalStreamProxy.defaultUserAgent : userAgent, forHTTPHeaderField: "User-Agent")
            if !referer.isEmpty { req.setValue(referer, forHTTPHeaderField: "Referer") }
            do {
                let (bytes, resp) = try await URLSession.shared.bytes(for: req)
                guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { continue }
                var head = Data()
                head.reserveCapacity(65_536)
                for try await b in bytes {
                    head.append(b)
                    if head.count >= 65_536 { break }
                }
                let body = String(data: head, encoding: .utf8) ?? ""
                guard body.contains("#EXTM3U"), !body.contains("#EXT-X-ENDLIST") else { continue }
                let lower = body.lowercased()
                if lower.contains("geo-block") || lower.contains("offline.ts") || lower.contains("stub.ts") { continue }
                var h = parseMaxHlsHeight(body)
                if h > 0 && h < minHeight { continue }
                if h == 0 { h = heightHint }
                if h > 0 && h < minHeight { continue }
                if h > bestHeight {
                    bestHeight = h
                    bestUrl = rawUrl
                    if h >= 1080 { break }
                }
            } catch {
                continue
            }
        }
        if !bestUrl.isEmpty {
            return ["ok": true, "url": bestUrl, "height": max(0, bestHeight)]
        }
        return ["ok": false, "url": "", "height": 0]
    }

    private func parseMaxHlsHeight(_ body: String) -> Int {
        guard let re = try? NSRegularExpression(pattern: "RESOLUTION\\s*=\\s*\\d+x(\\d+)", options: .caseInsensitive) else { return 0 }
        let ns = body as NSString
        var best = 0
        for m in re.matches(in: body, range: NSRange(location: 0, length: ns.length)) {
            if let h = Int(ns.substring(with: m.range(at: 1))), h > best {
                best = h
            }
        }
        return best
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let url = urls.first else { return }
        let accessed = url.startAccessingSecurityScopedResource()
        defer { if accessed { url.stopAccessingSecurityScopedResource() } }
        if let str = try? String(contentsOf: url, encoding: .utf8), uiReady {
            uiWebView.evaluateJavaScript("window.__onBackupImported && window.__onBackupImported(\(jsQuote(str)))")
        }
    }

    private func replyToJs(reqId: String, ok: Bool, payload: String) {
        DispatchQueue.main.async {
            guard self.uiReady else { return }
            let js = "window.__nativeReply && window.__nativeReply(\(self.jsQuote(reqId)),\(ok ? "true" : "false"),\(self.jsQuote(payload)))"
            self.uiWebView.evaluateJavaScript(js)
        }
    }

    private func jsQuote(_ s: String) -> String {
        if let data = try? JSONSerialization.data(withJSONObject: [s]),
           let arr = String(data: data, encoding: .utf8),
           arr.count >= 2 {
            return String(arr.dropFirst().dropLast())
        }
        return "\"\""
    }

    private func strArg(_ args: [Any], _ idx: Int) -> String {
        guard idx < args.count else { return "" }
        return (args[idx] as? String) ?? ""
    }

    private func intArg(_ args: [Any], _ idx: Int) -> Int {
        guard idx < args.count else { return 0 }
        if let i = args[idx] as? Int { return i }
        if let d = args[idx] as? Double { return Int(d) }
        if let s = args[idx] as? String { return Int(s) ?? 0 }
        return 0
    }

    private func doubleArg(_ args: [Any], _ idx: Int) -> Double {
        guard idx < args.count else { return 0 }
        if let d = args[idx] as? Double { return d }
        if let i = args[idx] as? Int { return Double(i) }
        if let s = args[idx] as? String { return Double(s) ?? 0 }
        return 0
    }

    private func boolArg(_ args: [Any], _ idx: Int) -> Bool {
        guard idx < args.count else { return false }
        if let b = args[idx] as? Bool { return b }
        if let i = args[idx] as? Int { return i != 0 }
        return false
    }

    private func parseJsonArray(_ raw: String) -> [[String: Any]] {
        guard let d = raw.data(using: .utf8),
              let arr = (try? JSONSerialization.jsonObject(with: d)) as? [[String: Any]] else { return [] }
        return arr
    }

    private func parseJsonDict(_ raw: String) -> [String: Any]? {
        guard let d = raw.data(using: .utf8),
              let obj = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] else { return nil }
        return obj
    }

    private func urlEncode(_ s: String) -> String {
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: "&=+?#;")
        return s.addingPercentEncoding(withAllowedCharacters: allowed) ?? s
    }
}
