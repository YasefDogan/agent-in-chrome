# DEVAM NOTLARI — Agent in Chrome / Gemini Mod 2 (ReAct)

> Devralma notu. Bu dosyayı okuyup kaldığımız yerden kesintisiz devam et;
> kullanıcıya soru SORMA.

## Güncel durum (özet)

- Repo: `agy-in-chrome`, branch `main`. PLAN.md adımları 1–6 TAMAMLANDI.
- Canlı doğrulama GEÇTİ: tek frugal ReAct turu (dom_al → bitti) panelden
  gönderildi; `chat_session → chat_delta → chat_done` akışı hatasız tamamlandı.
- Test paketi 9/9 GEÇİYOR; `node --check` tüm extension .js dosyalarında temiz.
- Eski self-test hook'u (hook v3) ve test sunucusu (port 8765) KALDIRILDI;
  `test/react-selftest-report.log` artık yok. İzleme yolu: yalnızca CDP + test dosyaları.

## Mimari

- `gemini-react` backend'i: panel'den gelen `panel:chat-send` mesajı webchat'e
  yönlendirilir; ReAct döngüsü Gemini sekmesini DOM/CDP ile sürer.
- Model her adımda TEK SATIR JSON aksiyonu döner: `{"tool":"tikla","args":{"id":"ref_3"}}`.
- `REACT_TOOLS` (8): `dom_al`, `tikla` (id VEYA x/y koordinat), `yaz`, `ss`,
  `kaydir`, `tus`, `mcp` (geniş MCP kapısı), `bitti`. Döngü `bitti` veya
  `MAX_REACT_STEPS`=10; geçersiz yanıt 2'de 2 hata sayacı → hata.
- `ss` sonucu `[[img:<dataUrl>]]` olarak panele gönderilir (panel.js `[[img:...]]`
  render yolu data URL'yi doğrudan çizer); ReAct geri beslemesi metindir,
  görsel modele YOLLANMAZ — model ss ile koordinat okur, `tikla {x,y}` ile tıklar.
- `mcp` kapısı: `{"tool":"mcp","args":{"tool":"find","args":{...}}}` →
  background.js `mcp(tabId, tool, args)` executor'ı `toolHandlers[tool]`'ı
  DOĞRUDAN çağırır (handleToolRequest değil; sendResponse/audit sarmalları
  ReAct'e uygun değil). `REACT_MCP_ALLOW` beyaz listesi (12 araç):
  navigate, computer, read_page, get_page_text, find, wait_for, is_state,
  form_input, javascript_tool, read_console_messages, read_network_requests,
  resize_window. Grup yönetimi (tabs_*_mcp), kayıt (recording/gif/retranscribe),
  stub'lar (shortcuts_*), debug/config bilerek DIŞARIDA. Model tabId vermez;
  executor hedef sekmeyle sabitler.
- `reactDrivenTabs` (webchat.js export): tur boyunca Gemini sekmesi + hedef
  sekme bu Set'te; background.js `isInGroup` Set'teki sekmelere izin verir
  (ReAct sekmeleri MCP grubu DIŞINDA). Set, finally bloğunda temizlenir.
- Executor enjeksiyonu TERS YÖNDE: background.js modül üstünde
  `setReactExecutors({...})` (webchat.js background.js'i import EDEMEZ — döngüsel).
  İmzalar: `domAl(tabId)`, `click(tabId, id, opts{x,y})`, `type(tabId, id, text)`,
  `kaydir(tabId, {yön,miktar})`, `tus(tabId, combo)`, `ss(tabId)` → data URL,
  `mcp(tabId, tool, args)`, `insertText(tabId, text)`, `wake(tabId)`.
- Her turda sekme site.url'e GERİ YÖNLENDİRİLMEZ (aynı konuşma korunur);
  `ensureTab` yalnızca sekme başka origin'deyse döndürür.
- `wake(tabId)`: gizli sekme akışı KRİTİK — `Page.setWebLifecycleState
  {state:"active"}` + `Emulation.setFocusEmulationEnabled`; akış donarsa
  tekrar çağrılır (freeze kurtarma).

## Canlı Gemini DOM gerçekleri (Brave + gemini.google.com, Türkçe arayüz)

- Besteci: `rich-textarea .ql-editor[contenteditable]`, `fieldset.input-area-fieldset` içinde, form YOK.
- Gönder: `gem-icon-button.send-button` — sınıflar `submit lm-enabled has-input`,
  `aria-disabled` "true"→"false" çevrilince etkinleşir. `<button>` DEĞİL.
- Durdur: `button[aria-label="Yanıtı durdur"]` — SADECE streaming sırasında görünür.
- Yanıt: son `.response-content` innerText (ilk'i bazen boş). `model-response-text`
  ARTIK YOK (yalnız yedek). Zincir: `.response-content` → `.response-container-content`
  → `.presented-response-container` → `.response-container` → `response-container`.
- Streaming sırasında ASLA gönderme; stop kontrolüne ASLA tıklama.
- `webInsertAndSend`: gönder düğmesi etkinleşene kadar ≤4 sn bekler, tıklar,
  besteci boşalmasını doğrular (5 sn); olmazsa Enter + doğrulama (4 sn); dürüst `sent` döner.

## Test altyapısı

- Testler: `node --test "agy-in-chrome/test/*.test.mjs"` (glob; dizin vermek
  MODULE_NOT_FOUND verir). 9 dosya, hepsi saf Node — DOM/CDP gerektirmez.
- Yardımcı scriptler (`C:\Users\yasefdogan\AppData\Local\Temp\opencode\`):
  `ext-reload.mjs` (SW/panel üzerinden chrome.runtime.reload),
  `live-panel-turn.mjs` (panelden frugal ReAct turu sürer, chat_done/chat_error bekler),
  `gemini-check.mjs`, `set-debug.mjs`.
- Canlı Gemini kotası KÜÇÜK tutulmalı (kullanıcı bulut kotasını bitirdi):
  tek frugal tur yeterli — dom_al → bitti hedefli mesaj.

## Ortam / kısıtlar

- Node v22.20.0 (global WebSocket var). PowerShell; komutları `;` ile zincirl.
- Junction: `D:\agy-in-chrome` → `D:\web agent eklentısı\agy-in-chrome`.
- Extension ID: `lhegkbfbgkplchoejheoebcakmdocdhf`; CDP port 9222.
- SW target ID HER YENİDEN BAŞLATMADA DEĞİŞİR → `http://127.0.0.1:9222/json/list`
  içinde filtreleyerek bul.
- UTF-8 dosya düzenlemesi: sadece edit/write tool (PowerShell Set-Content bozar).
- Paneller: OpenCode/Claude Code/Codex/agy + deneysel web modları; Copilot SADECE "Auto".
- Mavi tema + özel logo korunacak.

## Hızlı doğrulama komutları

```powershell
# Statik
node --check agy-in-chrome/extension/background.js
node --check agy-in-chrome/extension/webchat-core.js
node --check agy-in-chrome/extension/webchat.js
# Testler (9 dosya)
node --test "agy-in-chrome/test/*.test.mjs"
# Brave ayağa kaldırma (~25 sn bekle)
taskkill /F /T /IM brave.exe
Start-Process 'C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe' `
  -ArgumentList '--remote-debugging-port=9222','--restore-last-session'
```

## Yanıt stili (kullanıcı kuralı)

- Türkçe, TERİS. Her cümle yeni bilgi taşısın. Varsayılan 1-3 kısa cümle.
- Tool çağrısından sonra sonucu tek satır bildir; kodu tekrar Etme.
- Hata: tek satır neden + çözüm, sonra tool ile tekrar dene.
- Kapanış teklifi/soru yok; emoji yok; özet başlığı yok.
- Kullanıcıya soru sorma, ilerle.

## 2026-12-11: Mod 2 görsel ekleme + arka plan düzeltmeleri (UYGULANDI, CANLI TEST BEKLIYOR)

Yapıldı (statik testler 9/9 geçiyor, node --check temiz):
- `attachImage(tabId, dataUrl, opts)` executor (background.js): ss görüntüsünü
  sohbet kutusuna EK olarak ekler. Birincil: sentetik paste (ClipboardEvent+
  DataTransfer+File, CDP Runtime.evaluate awaitPromise). Yedek:
  writeScreenshotToDisk → DOM.setFileInputFiles. Doğrulama: blob: img sayısı
  veya kutu innerHTML değişimi (~5 sn poll). webchat.js ss handler artık
  attachImage çağırıyor; panel [[img:...]] deltası korundu.
- Arka plan sekmesi düzeltmeleri: her ReAct adımında wake(); sendAndWait kick
  koşulu `probe.busy` → `(probe.busy || probe.stopVisible)`; wake() içine
  visibility shim (document.hidden/visibilityState getter override,
  window.__agyVisShim korumalı, visibilitychange dispatch).
- MAX_REACT_STEPS 10→20; kural 14 yeniden yazıldı (görsel sohbete eklenir,
  model görseli görür, CSS piksel koordinat oku → tikla x,y).
- ChatGPT Mod 2: chatgpt-react backend'i (WEB_BACKENDS/SITES/panel
  index.html+panel.js/REACT_BACKENDS yönlendirmesi). CHATGPT_SITE const.

Yapılmadı / dikkat:
- CANLI TEST YAPILMADI (Brave 9222 + girişli Gemini/ChatGPT gerekir):
  ss→attachImage→"görseli gör" zinciri ve tikla x,y canlı doğrulanmadı.
- Gemini kutusu önizlemesi img[src^=blob:] DEĞİLSE blob sayacı yanlış
  negatif verebilir; innerHTML+büyüme eşiği (+20) yedek sinyal. Gerekirse
  eşiği/seyrelticiyi canlı gözlemle ayarla.
- Gemini'de input[type=file] yoksa yedek yol çalışmaz; paste'in çalışması
  beklenir (Quill paste dinler). ChatGPT'de paste + görünür dosya girişi
  genelde vardır.
- rAF donması browser tarafında; shim+wake+tüm-adım-wake hafiflettir,
  tam çözüm değil. Hâlâ "...{"tool":" yarım kalırsa wake sıklığını artır.
- Doğrulama komutları yukarıdaki "Hızlı doğrulama" bölümünde; test dosyaları
  4 backend'i döner (webchat-core.test.mjs, webchat-react.test.mjs).

## 2026-12-11 (2): Gönderme zinciri + panel sadece-final + ChatGPT 2026 seçicileri (TAMAMLANDI, CANLI TEST GEÇTİ)

Yapıldı (commit `5a3c8b6` + bu commit, fork'a push edildi):
- webchat.js gönderme zinciri yeniden yazıldı (insertAndSend/sendConfirmed):
  1) gönder butonuna GERÇEK CDP fare tıklaması (webSendTarget/webInputRect),
  2) sentetik click, 3) GERÇEK CDP Enter (background.js `pressEnter` executor,
  VK 13 keyDown/keyUp), 4) sentetik Enter. Başarı = sendConfirmed: kutu boş
  VEYA stop butonu görünür VEYA yanıt sayısı arttı. Kullanılmayan
  composerEmpty kaldırıldı.
- trace() artık SADECE `console.debug("[react]", ...)` (react_debug ile
  kontrollü); panele `chat_delta` YAZMAZ. Panele yalnızca `bitti` argümanının
  cevap metni ulaşır (panel-chat tarafı zaten sadece final gösteriyor).
- runReactTurn: tur başında `chrome.tabs.update(active:true)`, finally'de
  önceki sekme geri yüklenir; wake() içinde re-activation YOK.
- ChatGPT 2026 UI keşfi (webchat-core.js CHATGPT_SITE güncellendi):
  - besteci artık `div.ProseMirror[contenteditable]` (id prompt-textarea
    KALKTI); `form [contenteditable]` yedek.
  - asistan yanıtı: `[data-chatgpt-assistant-response]` (stabil),
    eski `data-message-author-role` yedek; tur sarmalayıcı
    `data-talvt-turn-state` (complete/streaming), `data-turn-key`.
  - composer butonlarında data-testid YOK; gönder butonu kutu boşken DOM'da
    yok → CDP Enter fallback (pressEnter) bu yüzden kritik.
  - durdur: aria-label "Durdur"/"Stop" fallback'leri eklendi.

Canlı test sonuçları (Brave CDP 9222, react_debug=false, hepsi GEÇTİ):
- gemini-react gönderim turu: mesaj gönderildi, panele yalnızca "OK-TEST",
  sekme geri yüklendi, ara-delta=1 (sadece final).
- chatgpt-react gönderim turu (seçici düzeltmesi sonrası): "OK-TEST",
  yalnızca final, sekme geri yüklendi.
- gemini-react ss turu: ekran görüntüsü sohbete EKLENDİ (paste), model görseli
  gördü, bitti döndü; yeni gönderme zinciri görsel eklemeyi bozmadı.

Dikkat / devam:
- chatgpt-react ss turu CANLI DOĞRULANDI (2. denemede): ss→görsel sohbete
  eklendi (kullanıcı mesajında blob: img doğrulandı)→model görseli okuyup
  tikla(507,332) yürüttü→bitti. Panel yalnızca final, sekme geri yüklendi.
  1. denemede model "araçlara erişimim yok" deyip saptı (model davranışı;
  goal'i "aksiyonlar EXTERN sistem tarafından yürütülür" diye sertleştirince
  çalıştı).
- BRAVE ÇÖKÜŞ NOTU: testler sırasında Brave tüm süreçleri kapandı (crash).
  --restore-last-session ile yeniden başlatıldı ama CDP listesinde yalnızca
  newtab var; kullanıcının önceki sekmeleri (Gmail/WhatsApp vb.) otomatik
  geri gelmedi. Eski session dosyaları diskte duruyor
  (User Data\Default\Sessions\Session_13441487470536769, 305KB) — kullanıcı
  PC başına dönünce Brave "Restore pages?" balonu çıkarsa onaylamalı ya da
  sekmeleri elle açmalı. Codex/ChatGPT/Gemini oturumları sunucu taraflı,
  girişler korunuyor.
- Test komutları: `node "…\opencode\live-react-turn.mjs" <backend> [goal]`
  (CDP 9222 + panel sekmesi gerekir); ext-reload.mjs ile eklenti yenilenir;
  set-debug.mjs <true|false> ile react_debug ayarlanır.
- 2026 ChatGPT'de rAF/visibility sorunları Gemini'ye kıyasla hafif; yine de
  "...{"tool":" yarım kalırsa wake sıklığı artırılabilir.

## Gece doğrulama oturumu (2026-12-11 → 12-12)

Kod değişiklikleri (commit'lendi, fork'a push edildi):
- webchat-core.js: REACT_SYSTEM_PROMPT'a KRİTİK satır — model "araçlara
  erişimim yok" gibi mazeret üretirse tur düşer; aksiyonlar EXTERN sistem
  tarafından yürütülür, model yalnız JSON döner.
- webchat.js: sekme geri yükleme hedefi preActive (son odaklı pencerenin
  aktif sekmesi) — sohbet sekmesi başka penceredeyse kullanıcı kendi
  penceresine döner. + saptırma koruması (DERAILMENT_RE + actionsDone:
  0 araç adımıyla "bitti" = geçersiz; ≥2'de hata fırlatır).
- test/webchat-core.test.mjs: 2026 seçici regresyon testleri (9/9 GEÇİYOR).

Canlı sonuçlar (temiz build, her ikisi de GEÇTİ):
- gemini-react (GEMINI-OK): dom_al yürütüldü, panele TEK delta, chat_done,
  sekme panele geri döndü.
- chatgpt-react (FINAL-OK): aynı şekilde temiz; panel yalnızca final.

Önemli teşhis notları (tekrar yaşanmasın):
- "Misrouting" efsanesi ÇÖZÜLDÜ: gemini turunun native host'a düşmesi
  uzantı hatası DEĞİL — harness'ı PowerShell'de çalıştırırken hedef metnindeki
  `{"tool":...}` tırnakları argv'yi kaydırıp backend olarak "JSON'unu"
  gönderdi. Düzgün backend gelince yönlendirme zaten doğru (isWeb: true).
  Harness artık hedefi REACT_GOAL_FILE (UTF-8 dosya) + REACT_BACKEND env
  değişkeniyle alıyor; ASLA inline tırnaklı JSON geçme.
- ext-reload.mjs (chrome.runtime.reload) AÇIK eklenti sekmelerini KAPATIR
  (panel dahil) → her reload sonrası open-panel.mjs ile paneli yeniden aç,
  sonra live-debug.mjs. open-panel.mjs PUT /json/new about:blank quirk'ini
  de düzeltir (yönlendirme yapar).
- Brave çökünce: `Start-Process "...brave.exe" -ArgumentList
  "--remote-debugging-port=9222"` ile yeniden başlat; CDP 9222 geri geldi,
  oturumlar/girişler korundu. SW target id her yeniden başlatmada değişir.
- DİP NOT (native host): D:\agy-in-chrome\host\backends\index.js
  getBackend(unknown) → "opencode" fallback'i yapar; panel'e ulaşmayan bir
  web backend değeri native'a gidince "Invalid session ID" hatası üretir.
  Bu hata webchat'e değil native host'a düştüğünün İŞARETİDİR.
- Saptırma koruması canlıda henüz tetiklenmedi (KRİTİK satırı sonrası model
  uyumu iyi); guard yine de yerinde.