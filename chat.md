# chat.md — Yan panel sohbeti: çoklu backend spesifikasyonu

Amaç: eklenti ikonuna basınca yan panelde tek bir sohbet açılsın; üstteki
sekmelerden motor seçilsin (OpenCode / Claude Code / Codex / Agent in Chrome / Gemini) ve
yazılan mesaj o motorla, **yandaki aktif sekme üzerinde** çalışsın. Terminal
açılmayacak: hiçbir CLI penceresi görünmeyecek, hepsi arka planda.
Kod yazımı bu dosyadan sonra, ayrı adımda yapılacak.

## 1. Durum: ne mümkün, ne değil

| Hedef | Mümkün? | Arka plan çalıştırma | Cevap akışı |
|---|---|---|---|
| opencode | Evet | `opencode serve --port <p>` (gizli süreç) | HTTP + SSE |
| Claude Code | Evet | `claude -p --output-format stream-json` | JSONL (stdout) |
| Codex | Evet | `codex exec --json` veya `codex app-server` | JSONL / JSON-RPC |
| Agent in Chrome MCP | Evet | Mevcut named-pipe MCP sunucusu | MCP `tools/call` |
| Gemini / ChatGPT / Claude web | Evet | Süreç gerekmez (sekme otomasyonu) | DOM + `MutationObserver` |
| Claude Desktop | **Hayır** | — | Desktop bir MCP istemcisi; dışarıdan sohbetine mesaj enjekte edilemez |

Tek kısıt: MV3 eklentisi süreç başlatamaz. Bu yüzden tüm CLI motorları mevcut
native messaging host (`host/native-host.js`) üzerinden çalışır; host zaten
Chrome tarafından ayağa kaldırılıyor ve arka planda kalıcı.

## 2. Mimari

```
sidepanel/panel.js  (sekme çubuğu + sohbet)
   │  chrome.runtime.connectNative("com.agentin.chrome")
   ▼
native-host.js  ──►  backends/<id>.js
   │                   ├── opencode.js   (spawn + HTTP/SSE)
   │                   ├── claude.js     (spawn + JSONL)
   │                   ├── codex.js      (spawn + JSONL)
   │                   ├── agent-in-chrome.js (pipe üzerinden MCP)
   │                   └── gemini.js     (sekme otomasyonu, background üzerinden)
   ▼
panel  ◄── chat.delta / chat.tool / chat.done / chat.error
```

- Sohbet geçmişi `chrome.storage.session` içinde `{backend, sessionId}` başına.
- Araç çağrıları background'un mevcut `executeAgentTool` + CDP katmanına gider;
  sonuç adaptöre geri döner. Böylece yeni bir araç seti yazılmaz.
- Aynı `workingIndicator` kullanılır: araç çalışırken sayfada mavi çerçeve
  yanar, tur bitince söner.

## 3. Sekmeler (UI)

```
┌────────────────────────────────────────────┐
│ OpenCode │ Claude Code │ Codex │ Agent in Chrome │ Web │  ← sekme çubuğu
├────────────────────────────────────────────┤
│  ● hazır / başlatılıyor / hata             │  ← durum satırı
│                                            │
│  sen: youtube'da s sport kartını kaldır    │
│  ajan: 3 araç çalıştırdı…                  │
│    ▸ javascript_tool  (13 ms)              │
│    ▸ browser_page     (24 ms)              │
│  ajan: kaldırdım.                          │
├────────────────────────────────────────────┤
│ [ mesaj yaz… ]                     [gönder]│
└────────────────────────────────────────────┘
```

- Sekme değişince o backend'in oturumu korunur; geçmiş sekme başına ayrı.
- `Enter` gönderir, `Shift+Enter` alt satır.
- `Esc` / durdur düğmesi çalışan turu iptal eder (`chat.cancel`).
- İlk açılışta sekme sırası: OpenCode, Claude Code, Codex, Agent in Chrome, Web.

## 4. Ortak adaptör arayüzü

```js
// host/backends/<id>.js
export default {
  id: "opencode",
  label: "opencode",
  /** Motoru hazırla: gerekiyorsa gizli süreç başlat, sağlık kontrolü yap. */
  async ensure(ctx) {},                       // → { ok, port?, error? }
  /** Tek tur: emit ile parça parça cevap ver. */
  async send(sessionId, text, emit) {},       // emit({type, ...})
  async cancel(sessionId) {},
  async dispose() {}                           // panel kapanınca / boşta
};
```

`emit` tipleri: `delta` (metin), `tool` (araç çağrısı), `tool_result`,
`done`, `error`.

Yeni motor eklemek = tek dosya + `host/backends/index.js` içine bir satır.

## 5. Motor bazlı notlar

### opencode
- `opencode serve --port 4096` gizli başlatılır (port doluysa dokunulmaz).
- `POST /session` → `sessionId`; `POST /session/{id}/message` → SSE.
- SSE `text` parçaları `delta`'ya, tool parçaları `tool`'a maplenir.

### Claude Code
- `claude -p "<text>" --output-format stream-json --verbose`
- Her tur yeni süreç; süreklilik `--resume <sessionId>`.
- `assistant` → `delta`, `tool_use` → `tool`, `result` → `done`.

### Codex
- Birincil: `codex exec "<text>" --json` (JSONL olayları).
- Uzun oturumlar için `codex app-server` (JSON-RPC) alternatifi.
- `--cd` ile çalışma dizini verilir; `--sandbox` seçimi panelden ayarlanabilir.

### Agent in Chrome MCP
- Zaten çalışan named-pipe MCP sunucusu: `\\.\pipe\agent-in-chrome-<kullanıcı>`.
- Host bu pipe'a MCP istemcisi olarak bağlanır: `initialize` → `tools/call`.
- Avantaj: eklentinin kendi araç setiyle birebir aynı yetenekler; model seçimi
  opencode tarafında kalır.

### Web (Gemini / ChatGPT / Claude)
- Süreç yok; mevcut sağlayıcı sekmesine yazılır, cevap DOM'dan okunur.
- En kırılgan motor: arayüz değişiminde bozulur, bu yüzden son seçenek.

## 6. Arka plan / görünmezlik kuralları

1. Tüm `spawn` çağrıları `windowsHide: true`, `detached: true`, stdio `pipe`.
2. Sunucu portu/pipe doluysa yeniden başlatılmaz (EADDRINUSE yarışı yok).
3. Sağlık kontrolü: 3 sn arayla `/health` ya da pipe `ping`; 3 hatada sekme
   "başlatılamadı" durumuna düşer ve kullanıcıya tek satır sebep gösterilir.
4. Boşta 10 dk sonra süreç kapatılır; panel açılınca tekrar başlar.
5. Host ölürse (Chrome kapanır) süreçler `parent-watch` ile birlikte ölür —
   mevcut mekanizma aynen kullanılır.

## 7. Güvenlik

- Tüm trafik `127.0.0.1` / named pipe; dışarı açık port yok.
- API anahtarı saklanmaz: CLI'lar kendi oturumlarını kullanır.
- Panel yalnızca native host ile konuşur, `fetch` ile rastgele adres çağırmaz.
- Araç çağrıları mevcut izin katmanından geçer (parola/OTP/ödeme yok kuralı).

## 8. Yol haritası

1. [ ] `manifest.json`: `sidePanel` izni + `side_panel` girdisi; ikon tıklaması
       paneli açar (`setPanelBehavior`), kayıt başlatma panele taşınır.
2. [ ] `panel/` : sekme çubuğu, mesaj listesi, giriş kutusu, durum satırı.
3. [ ] `host/backends/index.js` + adaptör iskeleti; `chat.ensure/send/cancel`
       mesajlarının host tarafında yönlendirilmesi.
4. [ ] opencode adaptörü (HTTP + SSE) — ilk uçtan uca hedef.
5. [ ] Claude Code adaptörü (`stream-json`, `--resume`).
6. [ ] Codex adaptörü (`exec --json`).
7. [ ] Agent in Chrome adaptörü (pipe üzerinden MCP).
8. [ ] Araç çağrılarını `executeAgentTool` + CDP katmanına bağlama,
       `workingIndicator` entegrasyonu.
9. [ ] Web (Gemini/ChatGPT/Claude) adaptörü.

> Sıra önemli: 4 bittiğinde panel uçtan uca çalışır; 5–9 aynı iskelete dosya
> eklemekten ibarettir.

## Uygulanabilirlik incelemesi (2026-12-03)

- Tarayıcı içi sohbet mümkündür: MV3 `sidePanel` arayüzü ve bu depodaki Native Messaging/MCP köprüsü temel sağlar. Çoklu motor desteği ise ayrı adaptörler, akışlı yanıt, iptal ve oturum yönetimi gerektirir; mevcut eklentide henüz sohbet paneli yoktur.
- DeepSeek örneği `REAL/src/agisdk/REAL/harness.md` içindeki OpenRouter benchmark yapılandırmasıdır; eklentinin model entegrasyonu değildir. DeepSeek, MCP araç çağrısını destekleyen bir MCP istemcisi üzerinden kullanılabilir; yalnızca bu örneği kopyalamak Chrome sohbetini eklemez.
- Açık görev talimatı, o görevdeki sıradan görünür eylemler için yeterli yetkidir. Kullanıcı “gönder/kaydet” dediyse aynı işlem için tekrar tekrar onay sorulmaz; belirsizlikte durulur. Parola/OTP, ödeme, hesap silme ve toplu dış etki kapsam dışıdır.
- Panelin ilk dilimi: sohbet görünümü, seçili motor, işlem durumu, durdurma ve görev geçmişi. Model bağlantısı ve araç yürütme bundan sonra ayrı ayrı test edilmelidir; bu not tek başına güvenli sınırsız erişim anlamına gelmez.
