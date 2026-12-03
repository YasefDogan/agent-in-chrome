# Changelog

## 1.0.1 — 2026-12-03

- Agent in Chrome markası kod, native host, pipe, ayarlar ve kullanıcı belgelerinde birleştirildi.
- Yeni native host adı: `com.agentin.chrome`; yeni pipe/config yolu `agent-in-chrome`.
- Eski native-host kayıtları kurulum sırasında temizleniyor; yeni sürüm eski pipe/config kimliğini kullanmıyor.
- Chrome içi çoklu motor sohbeti için `chat.md` değerlendirildi; uygulanabilirlik, DeepSeek ilişkisinin sınırı ve kullanıcı talimatı kuralları `docs/IMPLEMENTATION_REVIEW.md` içine kaydedildi.
- Küçük modeller/token kullanımı için kısa öneriler eklendi.
- Türkçe, ajan dostu kurulum ve sorun giderme kılavuzu eklendi.
- MCP araç hataları artık `isError: true` ile bildiriliyor; istemciler hatayı başarılı metin yanıtından ayırabiliyor.
- Servis worker açılışındaki sekme-grubu kurtarma yarışı giderildi; eski genel `MCP` grubuna yanlış bağlanma engellendi.
- Mevcut ikon seti yenilendi.

## 1.0.0 — başlangıç sürümü

- MCP ve Chrome Native Messaging tabanlı Agent in Chrome fork'u.
- Beş MCP aracı, sekme gruplama, görünür işlem göstergesi, kayıt ve araç testleri.
