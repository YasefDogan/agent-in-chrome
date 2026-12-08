# GEMINI MOD 2 — KALAN İŞ PLANI

> Durum: live ReAct testi geçti; background.js revert edildi, executor wiring kayboldu.
> SIRA: 1 → 2 → 3 → 4 → 5 → 6. Hepsi bitince commit (main, ASLA push).

## 1. background.js: import + executor wiring (BAŞLA BURADAN)
- L6: `import { isWebBackend }` yanlış kaynak — `./webchat.js` DEĞİL `./webchat-core.js`'den al
  (webchat.js re-export etmiyor, SW crash oluyor).
- Import'tan hemen sonra `import { setReactExecutors } from "./webchat.js"` ve şu bloğu ekle:
  - `domAl(tabId)` → content `getIndexedElements` mesajı → `{index, ref, x, y, role, name}`
  - `click(tabId, id)` → `resolveRefToCoordinates` (L789) + `mouseClick` (L1093)
  - `type(tabId, text)` → compose'ya tıkla + CDP `Input.insertText` (truncate oluyor, CDP şart)
  - `ss(tabId)` → `chrome.tabs.captureVisibleTab` (activate/restore pattern, L3212 örneği) → data URL
  - `insertText(tabId, text)` → CDP `Input.insertText`
  - `wake(tabId)` → CDP `Page.setWebLifecycleState {state:"active"}` +
    `Emulation.setFocusEmulationEnabled {enabled:true}` (gizli sekme akışı için KRİTİK, kullanıcı doğruladı)
- Doğrula: `node --check extension/background.js`

## 2. webchat.js: aynı sohbeti sürdür
- `runReactTurn` içinde L585–590'deki her turda `chrome.tabs.update(tabId, { url: site.url })`
  navigasyonunu SİL (stale-memory comment'i de sil).
- Yeni chat sadece panel'den açık istek gelince (mevcut "new chat" akışı kalsın).
- Üst üste prompt'lar aynı Gemini konuşmasına yazılabilmeli.

## 3. ss kuralı + görsel akışı
- `webchat-core.js` `REACT_SYSTEM_PROMPT`/`buildReactPrompt`: takılınca `{"tool":"ss","args":{}}`
  kuralını ekle; ss sonucu data URL olarak panel'e `[[img:<dataUrl>]]` ile iletilmeli
  (panel `chatImages` render yolu zaten var — doğrula).
- `webchat.js` ReAct döngüsünde ss sonucu → `[[img:...]]` mesajı olarak panele gönder.

## 3b. dom_al yetersiz kalıyor → alternatif yollar (KULLANICI ISTEGI)
- dom_al listesi bazı öğeleri BULAMIYOR (gizli/iframe/canvas/özel öğeler).
  Modelin sıkışıp "bulamıyorum" demesi normal — çareleri sun:
- `ss` (ekran görüntüsü) + KOORDİNAT TABANLI tıklama: screenshot'ta koordinat okuyup
  `{"tool":"tikla","args":{"x":320,"y":480}}` ile pixel bazlı tıklat.
  - `tikla` args'a `x/y` desteği ekle: `ref`/`id` varsa ref'e, yoksa direkt
    CDP `Input.dispatchMouseEvent` (mousePressed/mouseReleased) ile tıkla.
- `scroll` aracı (fare tekerleği/klavye) — liste dışındaki öğeyi getirmek için.
- `yaz` hedefe tıklayıp CDP `Input.insertText` ile yazma zaten var; focus sorununda
  önce tıkla sonra yaz.
- `ctrl+f` / sayfa içi bul (klavye kısayolu olarak `tus`/`key` aracı) — metin aramak için.
- İframe durumu: content script tüm frame'lerde mi çalışıyor kontrol et;
  gemini sekmesinde dom_al boş dönüyorsa ss+koordinat yolu tek çare.
- PROMPT GÜNCELLEMESİ: modele kural ekle — "dom_al'da öğe yoksa: ss al, koordinatı
  hesapla, x/y ile tikla; scroll'u dene; HİÇBİR DURUMDA takılıp kalma".

## 4. MCP araçlarını Gemini Mod 2'ye aç (TÜM ÖZELLİKLER — kullanıcı israrlı)
- `background.js` `toolHandlers` (L1499) + `handleToolRequest` (L3047) MCP dispatch yolu.
- `REACT_TOOLS`'u genişlet: neredeyse tüm MCP araçları (read_page, navigate, tabs_*, click, type,
  scroll, ss, extract vb. — `host/tool-definitions.js` 45KB kataloğa bak).
- Hedef: MCP'nın TÜM özellikleri Mod 2'de de erişilebilir olsun — dom_al'ın
  bulamadığı her durumda (öğe gizli, iframe, canvas, custom element) alternatif
  yol açık kalmalı: ss + koordinat tıklama, scroll, klavye, navigate, okuma araçları.
- ReAct executor'larını `handleToolRequest` üzerinden de çağırabilcek şekilde map;
  prompt'ta araç listesi + JSON örnekleri güncellenmeli.
- DİKKAT: tabId fallback/`isInGroup` kontrolleri Gemini sekmesini dışarıda bırakabilir —
  gemini sekmesine izin ver (webchat hedef sekmesi her zaman kabul edilsin).

## 5. Test + canlı doğrulama
- `node test/*.mjs` (9/9 geçmeli) + `node --check` tüm extension js.
- Yardımcı scriptler: `C:\Users\yasefdogan\AppData\Local\Temp\opencode\ext-reload.mjs`,
  `gemini-check.mjs`, `live-panel-turn.mjs`, `set-debug.mjs`.
- CANLI GEMINI ÇALIŞMASINI MİNİMUME İNDİR (kullanıcı bulut kotasını bitirdi):
  tek frugal live tur yeter (dom_al → bitti).
-BRAVE restart: `taskkill /F /T /IM brave.exe`; sonra
  `Start-Process 'C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe' -ArgumentList '--remote-debugging-port=9222','--restore-last-session','--enable-logging=stderr','--v=1' -RedirectStandardError ...\brave-err.log`; ~25s bekle.
- CDP port 9222; SW target ID her reload'da değişir → `http://127.0.0.1:9222/json/list`'ten bul.
- Extension ID: `lhegkbfbgkplchoejheoebcakmdocdhf`.

## 6. Temizlik + commit
- `HANDOFF.md` güncelle (eski: self-test hook / test server bahsi artık geçersiz).
- Tüm değişiklikleri `main`'e commit et. PUSH YOK.

## SABİTLER
- Tek satır JSON aksiyon: `{"tool":"tikla","args":{"id":"btn_1"}}`; döngü `bitti` veya
  `MAX_REACT_STEPS`=10.
- Gemini DOM: compose `rich-textarea .ql-editor`; send `gem-icon-button.send-button`;
  stop `button[aria-label="Yanıtı durdur"]` (sadece streaming'de); yanıt son `.response-content`.
- Streaming sırasında ASLA gönderme; stop kontrolüne ASLA tıklama.
- UTF-8 dosya düzenlemesi: sadece edit/write tool (PowerShell Set-Content bozuyor).
- Yanıtlar Türkçe, kısa. Soru sorma, ilerle.
