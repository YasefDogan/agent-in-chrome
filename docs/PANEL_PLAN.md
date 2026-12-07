# Panel ve Çoklu Backend Planı

Durum: `main` = `48ceba9` (mavi kimlik + logo + vision tamam). Bu plandaki işler ayrı dalda, özyinelemeli commit'lerle yapılacak. Kullanıcı uykuda; her adım testle doğrulanacak, takılırsa web araştırması yapılacak.

## 0. Mevcut durum

- `extension/panel/panel.js` içindeki geçmiş düzeltmesi (sadece mesaj gönderilmiş sohbetler kaydedilir) henüz commit'lenmedi → önce `main`'e commit'lenecek.
- `chat.md` §4'teki eski adapter taslağı yerine güncel `host/backends/claude.js` deseni referans alınacak.
- Codex auth süresi doldu (401 "log out and sign in again") → canlı test yok; adapter mock fixture ile test edilecek, auth hatası panele net iletilecek.
- `agy` canlı çalışıyor; `agy models` ve `stream-json` şeması doğrulandı.

## 1. Backend adaptörleri: `codex` ve `agy`

`host/backends/index.js` kayıt defterine eklenir; her adaptör `{id, label, supportsModels, info(), send(), cancel(), setModel()}`.

### agy.js (Google Antigravity CLI)
- Spawn: `agy -p "<mesaj>" --model <m> --effort <low|medium|high|xhigh|max> --output-format stream-json`
- Devam: `--conversation <id>` (init olayından gelen `conversation_id` saklanır).
- Olay şeması (canlı doğrulandı):
  - `{"event":"init","conversation_id":...}`
  - `{"event":"step_update","step_update":{"state":"ACTIVE"|"DONE","step_type":"agent_response","text_delta":...}}`
  - `{"event":"result","result":{"status":"SUCCESS"|"...","response":...}}`
- Model kataloğu: `agy models` çıktısı (TSV: `id<TAB>ad`). Bu hesapta yalnızca `gemini-4-hydrogen-low/medium/high/xhigh` görünüyor.
- Mock test: yukarı üç olayın JSONL fixture'ı ile parse/notify testi.

### codex.js
- Spawn: `codex exec --json -s read-only --skip-git-repo-check` (+ `-c model_reasoning_effort=<effort>`)
- Devam: `codex exec resume <thread_id>` (`thread.started` olayından `thread_id`).
- JSONL olayları parse edilir (`thread.started`, `item.*`, `turn.completed`); stderr'deki `ERROR ... 401` satırları auth hatası olarak panele raporlanır ("Codex oturumu süresi doldu, tekrar giriş yapın").
- Mock test: `thread.started` + tamam/401 fixture'ları.

## 2. Model kataloğu: yalnızca kullanılabilir modeller

- Kaynak dinamik: `agy models` çıktısı; OpenCode için mevcut enabled-model filtresi (`host/opencode-chat.js`); Claude/Codex kendi katalog komutları (erişilemezse bilinen stabil liste fallback).
- GitHub Copilot üyeliği yalnızca **Auto** modunu destekliyor → Copilot seçiliyken menüde tek "Auto" seçeneği, kullanılamayan modeller listelenmez.
- Backend'e ulaşılamazsa statik fallback liste + hata durumu panelde gösterilir.

## 3. Model → Effort adım çekmecesi (step drawer)

- `panel/index.html` + `panel.css`: model paneli içine ikinci adım (effort sekmesi) eklenir.
- Akış: model tıklanır → çekmece effort adımına geçer → effort tıklanır → çekmece kapanır, model+effort uygulanır.
- Mevcut alttaki ayrı effort bölümü kaldırılır.
- `modelLabel`'da yan yana: **backend · model · effort** (ör. "agy · gemini-4-hydrogen-high · high").
- `engineSelect` seçenekleri: OpenCode, Claude, Codex, Antigravity (agy) + deneysel web seçenekleri.

## 4. Tema rengi sayfa göstergesinden senkron

- `extension/content.js` `__agy_working_host` mavi paleti (rgba(147,197,253) / #2563eb) referans alınır; panelde aktif çalışan işlemin rengi sayfa göstergesiyle aynı kaynaktan türetilir. Değişim CSS değişkeni üzerinden tek noktadan.

## 5. Deneysel web sohbet modu (Gemini + ChatGPT)

Amaç: `agy` kotası düşük; kullanıcının kendi tarayıcı oturumu (Gemini hesabı açık) web üzerinden kullanılsın.

- Kalıcılık: her panel sohbetine karşılık **kalıcı sekme** (uzun system prompt her mesajda tekrarlanmaz).
- MCP web sohbetlerinde çalışmaz (ChatGPT connector'ları ücretli resmi kurulum ister, Gemini chat'te yok) → çözüm **DOM otomasyonu**.
- Yöntem: `background.js`'te her web sohbeti için `gemini.google.com` / `chatgpt.com` sekmesi açılır/saklanır; panele giden mesaj o sekmeye `type` ile yazılır, yanıt DOM'dan okunur. Bekleme koşul bazlı (`wait_for`), sabit bekleme yok.
- Alternatif yol (kullanıcının fikri): web moduna gerekirse **eklentinin kendi ajan katmanı** (agent tab group + computer/type aksiyonları, `background.js` ~1500-2100) Gemini sohbetini açıp kullansın; agy'nin tarayıcı araçları da bunu yapabilir. İki yol da aynı arayüzden seçilebilir yedek olarak dursun.
- Riskler: DOM değişimi, anti-bot. Azaltım: seçim seçicilerini merkezi tutmak, retry, hata panelde net gösterilir. Bu mod "deneysel" etiketiyle varsayılan kapalı gelir.

## 6. Sohbet geçmişi

- Kural: mesaj gönderilmediyse (boş taslak) geçmişe kaydedilmez; aktif boş taslak yalnızca bellekte.
- Düzeltme `panel.js save()` içinde uygulanmış → adım 0'da commit'lenecek.

## 7. Dal ve commit sırası

1. `main`: geçmiş düzeltmesi commit.
2. `feat/agy-backend`: agy adaptörü + mock test.
3. `feat/codex-backend`: codex adaptörü + mock test + auth hatası aktarımı.
4. `feat/model-effort-picker`: step drawer, label'lar, kullanılabilir-model filtreleri, engineSelect genişletme.
5. `feat/theme-sync`: gösterge rengi senkronu.
6. `feat/experimental-web-chat`: web sekme otomasyonu + panele deneysel seçenekler.

Her dalda: `node --check` + ilgili testler yeşil olmadan commit yok. Panel değişikliğinden sonra chrome://extensions'da yeniden yükleme gerekir (canlı smoke test).

## 8. Test stratejisi

- Mevcut desen: `test/handlers.test.mjs` + `test/_extract.mjs`.
- agy/codex: JSONL fixture'ları ile parse/notify/cancel testleri (yeni test dosyaları).
- Canlı: agy canlı uçtan uca; codex mock-only (auth 401).
- Web modu: Gemini hesabı açıkken canlı smoke test (tek mesaj gönder-al), ChatGPT'de oturum yoksa mock.