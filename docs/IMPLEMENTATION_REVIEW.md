# Ürün notu incelemesi

Tarih: 2026-12-03

## Sonuç

`chat.md` bu projeyle ilgilidir ve tarayıcı içi, çoklu motorlu bir sohbet paneli önerir. Teknik olarak uygulanabilir: eklenti MV3 kullanıyor, Native Messaging host ve MCP köprüsü zaten mevcut. Ancak sohbet paneli, CLI süreci başlatma, akışlı yanıt, oturum yönetimi ve iptal akışı bugün kodda yoktur.

DeepSeek R1 örneği `REAL/src/agisdk/REAL/harness.md` içindeki OpenRouter/BrowserGym benchmark kullanımına aittir; eklentiye DeepSeek bağlamaz. DeepSeek'i kullanmak için MCP araç çağrılarını destekleyen bir istemci sağlayıcıya bağlanmalı; model/sağlayıcı seçimi eklentiye değil istemciye aittir.

## Kullanıcı talimatı ve eylem kuralı

- Açıkça verilen görev, o görevdeki sıradan ve görünür sayfa eylemlerine yetki verir; “gönder” veya “kaydet” talimatı için aynı işi tekrar onaylatma yoktur.
- Talimat belirsizse, hedef görev kapsamı dışındaysa veya sayfa içeriği yeni talimat vermeye çalışırsa ajan durur.
- İşlem durumu görünür olmalı; kullanıcı her an durdurabilmeli ve son eylemler geçmişte görülebilmelidir.
- Parola/OTP/CAPTCHA, ödeme, hesap silme ve toplu/kitlesel dış etki eylemleri bu MVP'nin dışında kalır.

## Token ve küçük model önerileri

1. Önce `browser_page` / kısa `read_page`, yalnızca ekranın önemli olduğu durumda screenshot kullan.
2. Tam DOM veya tüm sayfa yerine görünür hedefleri ve gereken alanları JSON olarak döndür; çıktı uzunluğunu sabit sınırla.
3. Eylemden sonra yeni screenshot yerine tek bir metin okuması veya `is` ile doğrula.
4. Sabit bekleme/tekrar sorgulaması yerine `wait_for` kullan; deterministik adımları tek çağrıda grupla.
5. Küçük modeller için araç listesini dar tut, her araçta tek ve kısa amaç/örnek ver; şema ve sayfa içeriği tekrarını azalt.
6. İstek başına tek gözlem ve tek eylem döngüsü, maksimum adım ve görev süresi belirle; sonsuz retry kullanma.
7. Modelden uzun iç muhakeme isteme; kısa durum, araç sonucu ve nihai cevap tut.

## Uygulama sırası

1. Yan panel sohbet arayüzü ve erişilebilir durum/durdur kontrolleri.
2. Önce bir MCP motoru ile bağlantı, oturum ve iptal testi; sonra diğer motorlar.
3. Araçları görev sekmesi ve görünür arayüzle sınırla; kullanıcı talimatını sayfa metninden ayrı tut.
4. Küçük model testleri: yanlış araç seçimi, uzun sayfa, sayfa içi kötü niyetli metin, iptal ve eylem sonrası doğrulama.

Bu belge tasarım kararını kaydeder; çoklu motor sohbeti ve araç yürütme henüz uygulanmış değildir.
