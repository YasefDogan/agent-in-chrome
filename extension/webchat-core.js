// Deneysel web sohbet modunun saf yardımcıları (Gemini/ChatGPT DOM otomasyonu).
// chrome API kullanmaz; fixture testleri bu fonksiyonları doğrudan çağırır.

export const WEB_BACKENDS = new Set(["gemini-web", "chatgpt-web", "gemini-react", "chatgpt-react"]);

// Site başına merkezî seçici yapılandırması. Çoklu selector denenir (site
// arayüzleri değişebildiği için yedeklilik); yeni bir site eklemek için buraya
// girdi eklemek yeterli.
const GEMINI_SITE = {
  name: "Gemini",
  url: "https://gemini.google.com/app",
  input: [
    'rich-textarea .ql-editor[contenteditable="true"]',
    'div[contenteditable="true"][role="textbox"]'
  ],
  sendButton: [
    // Gemini güncel arayüzde gönder, <button> değil <gem-icon-button> özel
    // öğesidir; bu yüzden etiket kısıtı olmadan sınıf ile eşleştirilir.
    'gem-icon-button.send-button',
    'button.send-button',
    '.send-button',
    'button[aria-label="Send message"]',
    'button[aria-label*="Send"]',
    'button[aria-label*="Gönder"]'
  ],
  response: [
    // Güncel Gemini arayüzü yanıtı .response-content içinde verir; eski
    // model-response-text seçicisi yedek olarak korunur.
    ".response-content",
    "model-response-text"
  ],
  stopButton: [
    // Akış sırasında "Yanıtı durdur" düğmesi görünür (Türkçe arayüz).
    'button[aria-label="Yanıtı durdur"]',
    'button[aria-label*="Stop response"]',
    'button[aria-label*="Durdur"]',
    'button[aria-label*="Stop"]',
    'mat-icon[data-mat-icon-name="stop"]'
  ]
};

const CHATGPT_SITE = {
  name: "ChatGPT",
  url: "https://chatgpt.com/",
  input: [
    // 2026 arayüzü: besteci ProseMirror (id prompt-textarea kalktı); eski
    // seçiciler yedek olarak kalır.
    'div.ProseMirror[contenteditable="true"]',
    'div#prompt-textarea[contenteditable="true"]',
    'form [contenteditable="true"]'
  ],
  sendButton: [
    // Yeni arayüzde data-testid yok; gönder yalnızca metin varken belirir.
    // Bulunamazsa gönderme zinciri CDP Enter'a düşer (pressEnter).
    'button[data-testid="send-button"]',
    'form button[aria-label*="Gönder"]',
    'form button[aria-label*="Send"]'
  ],
  response: [
    // 2026 arayüzü: yanıt bloğu data-chatgpt-assistant-response ile işaretli;
    // eski data-message-author-role yedeği olarak kalır.
    '[data-chatgpt-assistant-response]',
    'div[data-message-author-role="assistant"]'
  ],
  stopButton: [
    'button[data-testid="stop-button"]',
    'button[aria-label*="Durdur"]',
    'button[aria-label*="Stop"]'
  ]
};

export const SITES = {
  "gemini-web": GEMINI_SITE,
  // Gemini Mod 2: aynı site, farklı tur döngüsü (ReAct: JSON aksiyonlar).
  "gemini-react": GEMINI_SITE,
  "chatgpt-web": CHATGPT_SITE,
  // ChatGPT Mod 2: aynı site, ReAct döngüsü.
  "chatgpt-react": CHATGPT_SITE
};

export function isWebBackend(backend) {
  return WEB_BACKENDS.has(backend);
}

export const POLL_MS = 700;        // yoklama aralığı
export const STABLE_POLLS = 3;     // ~2.1 sn değişmezse yanıt tamam sayılır
export const MAX_WAIT_MS = 180_000; // tur başına sert zaman aşımı
export const READY_TIMEOUT_MS = 45_000; // sayfa seçici hazır olma süresi

// Önek korumalı fark: yalnızca yeni eklenen kuyruk döner. Site yeniden
// render edip metni farklı başlatırsa "" döner (panelde metin çiftleşmesin).
export function nextDelta(emitted, full) {
  if (typeof full !== "string" || full.length <= emitted.length) return "";
  return full.startsWith(emitted) ? full.slice(emitted.length) : "";
}

// Tur durumu: "done" | "timeout" | null.
export function turnState({ stopVisible, stableCount, startedAt, now }) {
  if (now - startedAt > MAX_WAIT_MS) return "timeout";
  if (!stopVisible && stableCount >= STABLE_POLLS) return "done";
  return null;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// --- Gemini Mod 2 (ReAct) --------------------------------------------------
// Tur döngüsü: prompt gönder → yanıtta tek bir JSON aksiyonu bekle →
// çalıştır → SONUÇ: ... geri beslemesiyle tekrar gönder → bitti/aşama kadar.

export const MAX_REACT_STEPS = 20; // aşama başına üst sınır

// Geçerli araç adları. Model bu dışındaki bir ad dönerse parseToolCall null
// döner ve döngü hata sayacını işler.
export const REACT_TOOLS = ["dom_al", "tikla", "yaz", "ss", "kaydir", "tus", "mcp", "bitti"];

const REACT_SYSTEM_PROMPT = [
  "Sen bir web otomasyon asistanısın. Görevi adım adım tamamlarsın.",
  "Her yanıtında SADECE tek satırlık, geçerli bir JSON aksiyonu döndürmelisin.",
  "KRİTİK: Bu listedeki 'araçlar' senin çağırdığın API'lar DEĞİLDİR. Aksiyonları EXTERN otomasyon sistemi senin döndürdüğün JSON'a göre yürütür; senin tarafında çalıştırman gereken bir şey YOKTUR. Bu yüzden ASLA 'araçlara erişimim yok / bu ortamda araç bulunmuyor / yapamıyorum' gibi bir şey DEME — böyle bir durum hiç yok. İstenen aksiyonun JSON'unu döndür, sistem onu senin adına çalıştırsın.",
  "Araçlar (tam olarak bu biçimde, tek satırda):",
  '{"tool":"dom_al","args":{}}  → sayfadaki etkileşimli öğeleri listeler',
  '{"tool":"tikla","args":{"id":"ref_3"}}  → id\u0027li öğeye tıklar',
  '{"tool":"tikla","args":{"x":320,"y":480}}  → ekran koordinatına TIKLAR (dom_al bulamadıysa ss ile koordinat oku)',
  '{"tool":"yaz","args":{"id":"ref_5","text":"metin"}}  → öğeye yazar (önce tıklar)',
  '{"tool":"ss","args":{}}  → ekran görüntüsü alır; görsel sohbete EKLENİR ve sen de GÖREBİLİRSİN (koordinat oku)',
  '{"tool":"kaydir","args":{"yön":"asagi","miktar":300}}  → sayfayı kaydırır (yön: asagi/yukari)',
  '{"tool":"tus","args":{"tus":"Enter"}}  → tuş basar (örn. "Enter", "Escape", "ctrl+f")',
  '{"tool":"mcp","args":{"tool":"find","args":{"query":"giriş"}}}  → geniş MCP aracı kataloğu (aşağıda); hedef sekmede çalışır, tabId GEREKMEZ',
  "MCP kataloğu (mcp.args.tool → args):",
  "- navigate {url} | {url:\"back\"|\"forward\"}: sekmeyi bir adrese yönlendir",
  "- computer {action, coordinate?:[x,y], text?, ref?}: ileri fare/klavye (left_click, type, key, scroll, hover, wait, zoom)",
  "- read_page {filter?, depth?}: erişilebilirlik ağacı (ref id'leri)",
  "- get_page_text {}: sayfanın tam metni",
  "- find {query, role?, name?}: görünen kontrol/öğe ara",
  "- wait_for {query, state?:\"visible|hidden|text|url\", timeout?}: koşul gerçekleşene kadar bekle",
  "- is_state {ref|query}: öğe durumunu kontrol eder",
  "- form_input {ref, value}: form alanına değer atar",
  "- javascript_tool {text}: sayfada JS çalıştırır (güçlü — son çare)",
  "- read_console_messages {pattern?} / read_network_requests {urlPattern?}: konsol/ağ günlüğü okur",
  "- resize_window {width, height}",
  '{"tool":"bitti","args":{"cevap":"kullanıcıya nihai cevap"}}  → görevi bitirir; cevap sohbete yanıt olarak yazılır',
  "Kurallar:",
  "1. Yanıt yalnızca JSON olmalı; açıklama, onay (\"anladım\" vb.), markdown kod bloğu veya ek metin ekleme.",
  "2. JSON tek satırda ve çift tırnak kaçışlarıyla geçerli olmalı (\\n, \\\" serbest).",
  "3. id değerleri en son dom_al çıktısındaki \"ref\" alanından gelmeli (örn. \"ref_3\" veya sayı \"3\").",
  "4. Öğeyi bilmiyorsan önce dom_al çağır; sayfada bir şey değiştiyse dom_al'ı tekrarla.",
  "5. Yazma işleminde \"text\" alanı zorunludur; öğe kimliği \"id\" alanıyla verilir (\"ref\" yazma).",
  "6. Kullanıcı görsel/ekran görüntüsü istediğinde ss aracını çağır.",
  "7. Görev bittiğinde {\"tool\":\"bitti\",\"args\":{\"cevap\":\"...\"}} döndür; cevap kısa ve nettir.",
  "8. bitti'yi YALNIZCA hedeflenen tüm eylemler gerçekten yapıldıysa döndür; eksik adım varsa devam et.",
  "9. Hedef öğe son dom_al listesinde VARSA onu tıklamak için tikla kullan; öğe yok deme.",
  "10. Aynı hatayı iki kez tekrarladıysan farklı bir yol dene; iki kez başarısız olduysan {\"tool\":\"bitti\",\"args\":{\"cevap\":\"neden başarısız olduğunu yaz\"}} ile bitir.",
  "11. Yalnızca SON dom_al çıktısına güven; önceki turlarda \"öğe yok\" denmiş olsa bile yeniden dom_al çağırıp kontrol et.",
  "12. Hedef bir düğmeye tıklamayı gerektiriyorsa ve o düğme son dom_al listesinde varsa, bitti'den ÖNCE tikla çağrısı ZORUNLUDUR.",
  "13. Takılma kuralı: dom_al hedef öğeyi BULAMIYORSA (gizli/iframe/özel öğe olabilir) ASLA pes etme — sırayla dene: (a) {\"tool\":\"kaydir\"...} ile sayfayı kaydırıp dom_al'ı tekrar çağır, (b) {\"tool\":\"ss\"...} ile ekran görüntüsü al ve görseldeki hedefin koordinatını hesaplayıp {\"tool\":\"tikla\",\"args\":{\"x\":..,\"y\":..}} ile tıkla, (c) {\"tool\":\"tus\"...} ile klavye yolunu dene (örn. ctrl+f ile bul). HİÇBİR DURUMDA takılıp kalma veya aynı eylemi sonsuza dek tekrarlama.",
  "14. ss sonrası ekran görüntüsü sohbete EK OLARAK eklenir; görseli sen de görürsün. Hedefin koordinatını görselden CSS piksel olarak oku (görsel = CSS piksel ölçüsü) ve {\"tool\":\"tikla\",\"args\":{\"x\":..,\"y\":..}} ile tıkla. Görsel doğrulaması için de ss kullanabilirsin.",
  "15. dom_al + koordinat tık + klavye yolları da tıkandığında mcp kataloğundaki araçları dene: find ile ara, wait_for ile bekle, javascript_tool ile DOM'u incele/değiştir, navigate ile siteye dön. mcp çağrısında tabId verme; hedef sekme otomatik kullanılır."
].join("\n");

// İlk mesaj: sistem şablonu + hedef + (varsa) sayfa bağlamı; son satırda
// yanıtın JSON olması gerektiği tekrar vurgulanır (model sona daha çok uyar).
export function buildReactPrompt(goal, pageContext) {
  let prompt = REACT_SYSTEM_PROMPT;
  prompt += `\n\nHEDEF: ${goal}`;
  if (pageContext && pageContext.title) {
    prompt += `\nSayfa: ${pageContext.title}\nURL: ${pageContext.url || ""}`;
  }
  prompt += `\n\nOnay/anlatım yazma. İlk aksiyonun MUTLAKA {"tool":"dom_al","args":{}} olmalı (sayfayı ezberden varsayma). Yalnızca tek satırlık JSON döndür:`;
  return prompt;
}

// Sonuç geri beslemesi: her çalıştırılan aksiyonun çıktısı SONUÇ: ... ile
// döndürülür ve bir sonraki mesajın gövdesini oluşturur. goal verilirse hedef
// her adımda hatırlatılır (uzun konuşmalarda model hedefi kaydırıyor).
export function buildResultMessage(result, goal) {
  const head = `SONUÇ: ${result}`;
  if (!goal) return head;
  return `${head}\n\nHATIRLATMA — tamamlanacak hedef: ${goal}\nHedefte istenen tıklama/yazma yapılmadıysa bitti döndürme.`;
}

// Model metni içindeki JSON aksiyonunu bulur. Her `{` konumundan başlayıp
// ayraç eşleştirmesi (string/escape farkındalıklı) ile dengeli blok çıkarılır;
// böylece boşluklu biçim ({ "tool": ... }), kod çiti veya düz metin arasına
// girme toleranslı çalışır. text alanındaki süslü parantezler JSON'u bozmaz.
export function parseToolCall(text) {
  if (typeof text !== "string") return null;
  for (let start = text.indexOf("{"); start !== -1; start = text.indexOf("{", start + 1)) {
    let depth = 0;
    let inStr = false;
    let escaped = false;
    let end = -1;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (escaped) { escaped = false; continue; }
      if (ch === "\\") { inStr && (escaped = true); continue; }
      if (ch === '"') { inStr = !inStr; continue; }
      if (inStr) continue;
      if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) { end = i; break; }
      }
    }
    if (end === -1) continue;
    let parsed;
    try { parsed = JSON.parse(text.slice(start, end + 1)); }
    catch { continue; }
    if (!parsed || typeof parsed !== "object") continue;
    const tool = parsed.tool;
    if (!REACT_TOOLS.includes(tool)) continue;
    const args = parsed.args && typeof parsed.args === "object" ? parsed.args : {};
    // id sayı gelirse ("3") content script ref çözümlemesi zaten kabul ediyor;
    // yine de string'e sabitleyip logları/şemayı tek biçimde tutuyoruz.
    if (args.id !== undefined && args.id !== null && typeof args.id !== "string") {
      args.id = String(args.id);
    }
    return { tool, args };
  }
  return null;
}

// İki amaçla kullanılır: ilerleme satırlarını (~400) ve geri beslemeyi (~1200)
// sınırlamak. Kesme noktasında kelime sonu tercih edilir.
export function truncate(text, max) {
  const s = typeof text === "string" ? text : String(text ?? "");
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut) + "…";
}