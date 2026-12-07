// Tek tema kaynağı: sayfa göstergesi (__agy_working_host) ve panel aynı
// değerleri buradan alır. Klasik betik olarak yüklenir (content script + panel).
(function () {
  const theme = {
    accent: "#2563eb", // 37, 99, 235 — ana mavi
    accentDeep: "#1d4ed8", // 29, 78, 216 — hover/koyu ton
    accentSoft: "#3b82f6", // 59, 130, 246 — yumuşak parlama
    sky: "#60a5fa", // 96, 165, 250 — köşe ışıkları
    indigo: "#6366f1", // degrade sonu
    ringRGB: "147, 197, 253", // çalışan çerçeve halkası
    glowRGB: "96, 165, 250", // köşe degrade RGB
    pulseRGB: "37, 99, 235", // iç parlama
    pulseSoftRGB: "59, 130, 246", // tepe parlama
    paleRGB: "219, 234, 254", // açık kenar çizgisi
    burstRGB: "191, 219, 254", // tamamlanma parlaması
    pillGradient: "linear-gradient(135deg, #1d4ed8 0%, #2563eb 45%, #6366f1 100%)"
  };
  // content script ve panel ikisi de window/global kullanır.
  if (typeof self !== "undefined") self.AGENT_THEME = theme;
  if (typeof globalThis !== "undefined") globalThis.AGENT_THEME = theme;
})();