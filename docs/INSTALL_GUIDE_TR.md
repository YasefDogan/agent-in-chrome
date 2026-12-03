# Agent in Chrome — kurulum ve doğrulama

Bu kılavuz Windows, Chrome/Brave ve MCP uyumlu istemciler içindir. Eklenti model içermez; seçtiğin istemci modeli MCP araçlarına bağlar.

## 1. Gereksinimler

- Node.js 18 veya üstü
- Chrome ya da Brave
- MCP destekli bir istemci (OpenCode, Gemini CLI vb.)

Depo kökünden host bağımlılıklarını kur:

```powershell
cd host
npm ci
cd ..
```

## 2. Uzantıyı yükle

1. Tarayıcıda `brave://extensions/` veya `chrome://extensions/` aç.
2. **Geliştirici modu**nu aç, **Paketlenmemiş öğe yükle** seç.
3. Depodaki `extension/` klasörünü seç ve uzantı kimliğini kopyala.

Kod güncellendikten sonra uzantının **Yenile** düğmesini kullan. Native host kaydı değiştiyse tarayıcıyı tamamen kapatıp yeniden aç.

## 3. Native host'u kaydet

Depo kökünden, ilgili tarayıcıdaki uzantı kimliğiyle çalıştır:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\register-host.ps1 -ExtensionId "<UZANTI_KIMLIGI>"
```

Betik `com.agentin.chrome` kaydını kurar ve eski `com.antigravity.agy_in_chrome` kayıtlarını temizler. Yeni kayıt `HKCU` altındadır; yönetici yetkisi gerekmez.

## 4. MCP istemcisini yapılandır

`<DEPO_KOKU>` yerine bu deponun gerçek yolunu koy. Boşluk veya Türkçe karakter içeren yolları JSON'da çift ters eğik çizgiyle yaz.

### OpenCode

`opencode.json` içindeki `mcp.servers` bölümüne:

```json
{
  "agent-in-chrome": {
    "type": "local",
    "command": ["node", "<DEPO_KOKU>\\host\\mcp-server.js"],
    "disabled": false
  }
}
```

### Gemini CLI

`mcp_config.json` içindeki `mcpServers` bölümüne:

```json
{
  "agent-in-chrome": {
    "command": "node",
    "args": ["<DEPO_KOKU>\\host\\mcp-server.js"],
    "disabled": false
  }
}
```

İstemci yapılandırmasında eski `D:\\agy-in-chrome\\host\\mcp-server.js` yolu veya `agy-in-chrome` sunucu anahtarı kalmamalı. Değişiklikten sonra MCP istemcisini yeniden başlat.

## 5. Kurulumu test et

Host testleri:

```powershell
cd host
npm test
```

İstemci açıldığında MCP araç listesinde şu beş araç görünmeli:

- `browser_tabs`
- `browser_page`
- `browser_interact`
- `auto_advance`
- `browser_manage`

İlk çağrıda `browser_tabs` için `operation: "context"` kullan. Agent grubu bulunamazsa `operation: "create"` ile yeni grup/sekme oluştur. Model veya sohbet istemcisi değişince eklenti açık Agent grubunu yeniden bulur; eski genel `MCP` grubunu sahiplenmez.

## Sorun giderme

- **Eski ajan/host açılıyor:** MCP yapılandırmasındaki sunucu komutu yolunu ve anahtarını kontrol et; `D:\\agy-in-chrome` yolunu yeni depo yoluyla değiştir. İstemciyi tamamen yeniden başlat.
- **Native host bağlantısı yok:** Uzantı kimliğinin doğru tarayıcıya ait olduğunu doğrula; `register-host.ps1`'i yeniden çalıştır ve tarayıcıyı tamamen yeniden başlat.
- **Sekme bağlamı boş:** Önce `browser_tabs/context`, ardından gerekirse `browser_tabs/create` çağır. Uzantının Agent sekme grubunun açık olduğundan emin ol.
- **Hata yanıtı:** MCP sunucusu araç hatalarını `isError: true` ile bildirir; istemci günlüklerinde hata içeriğini kontrol et.

Tarayıcı içi sohbet paneli henüz uygulanmadı. DeepSeek, yerleşik bir bağlantı değil; MCP araç çağrısını destekleyen istemci/sağlayıcı üzerinden kullanılabilir. Açıkça “gönder/kaydet” denilen sıradan görevler tekrar tekrar onaylatılmaz; hassas ve geri alınamaz işlemler kapsam dışıdır.
