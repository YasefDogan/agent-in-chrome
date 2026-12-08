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