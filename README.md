<p align="center">
  <img src="extension/icons/icon128.png" width="96" alt="Agent in Chrome">
</p>

<h1 align="center">Agent in Chrome</h1>

<p align="center">
  <em>Provider-neutral browser automation over the Model Context Protocol (MCP), including for local LLM clients.<br/>
  <strong>Drive your real Chrome browser with full logins, no domain blocks, and 100% Claude-coexistence.</strong></em>
  <br/>
  <sub>Clean-room open-source MCP browser extension. Standard Model Context Protocol (MCP) support.</sub>
</p>

<p align="center">
  <a href="#key-features">Key Features</a> ·
  <a href="#how-it-coexists-with-claude-in-chrome">Claude Coexistence</a> ·
  <a href="#kurulum">Kurulum</a> ·
  <a href="#mcp-yapılandırması">MCP Yapılandırması</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#tools-reference">Tools Reference</a>
</p>

---

> [!NOTE]
> **Attribution & Origin:** This project builds on [**noemica-io/open-claude-in-chrome**](https://github.com/noemica-io/open-claude-in-chrome), with a provider-neutral MCP interface for compatible clients and local models.

## Overview

**Agent in Chrome** connects an MCP-compatible client to Chromium via the **Model Context Protocol (MCP)** and **Chrome Native Messaging**. It does not call a hosted LLM API; model choice and inference are configured by the client.

Unlike standard sandboxed headless browsers, Agent in Chrome gives your AI agent access to your active browser context — including existing logins, authenticated sessions, cookies, and extensions — while giving you full visual transparency over what the agent does.

## In-browser chat status

The extension currently exposes MCP tools; an in-browser side-panel chat is proposed in [`chat.md`](chat.md), not implemented yet. The DeepSeek R1 sample is a separate OpenRouter benchmark, not a built-in model connection.

---

## Key Features

- **User-controlled access**: Chrome permissions and the active browser session determine which pages are available; no hidden access to credentials or browser storage is provided.
- **Coexists with Claude in Chrome**: Uses its own native-host identifier, pipe, and `Agent` tab group.
- **Dedicated `Agent` Tab Groups**: Automated tabs are grouped under a distinct blue **`Agent`** tab badge in Chrome. Agent never touches, mixes, or accidentally closes your personal or Claude tabs.
- **Dual Execution Engine**:
  - **CDP Mouse & Keyboard (`computer`)**: Real mouse clicks (`mousePressed`, `mouseReleased`), moves, scroll gestures, and typing.
  - **Programmatic DOM (`javascript_tool`, `find`)**: Natural-language DOM selector search and instant in-page JavaScript evaluation.
- **Full Chromium Compatibility**: Runs on Google Chrome, Brave, Arc, Microsoft Edge, and Opera.
- **Token Efficiency**: Decomposes pages into structured refs and accessibility trees instead of burning context window tokens on continuous screenshot loops.
- **Local-model friendly**: Advertises five focused MCP tools; page snapshots list only visible interactive controls, use compact numbered indexes, and stay under 800 tokens.
- **Compact vision**: Screenshots are resized to at most 1024px wide and encoded as JPEG at 70% quality, with optional Set-of-Mark labels.
- **Automatic video progression**: `auto_advance` watches page mutations and video `ended` events in the browser, and pauses on dialogs or confirmations.

---

## How It Coexists with Claude in Chrome

You can run official Claude (Claude Desktop / Claude Code) and Agent in Chrome **at the same time**:

| Parameter | Official Claude in Chrome | Agent in Chrome |
| :--- | :--- | :--- |
| **Extension Name** | Claude in Chrome | **Agent in Chrome** |
| **Extension ID** | `fcoeoabgfenejglbffodgkkbkcdhcgfn` | Unique unpacked ID (e.g. `enecij...`) |
| **Native Host Identifier** | `com.anthropic.claude_browser_extension` | **`com.agentin.chrome`** |
| **Windows Registry Key** | `HKCU\...\NativeMessagingHosts\com.anthropic.*` | **`HKCU\...\NativeMessagingHosts\com.agentin.chrome`** |
| **IPC Channel (Named Pipe)** | `\\.\pipe\claude-in-chrome-*` | **`\\.\pipe\agent-in-chrome-<user>`** |
| **Tab Group Title** | `Claude` / `MCP` | **`Agent`** (Blue badge) |
| **Config & Logs Path** | `~/.config/open-claude-in-chrome/` | **`~/.config/agent-in-chrome/`** |

---

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│ MCP-compatible client (OpenCode, Claude Code, local host)  │
│                                                             │
│ MCP client configuration (location varies by client)       │
└──────────────────────────────┬──────────────────────────────┘
                               │ Stdio MCP Protocol
                               ▼
┌─────────────────────────────────────────────────────────────┐
│ Agent MCP Server (host/mcp-server.js)                         │
│   • 5 focused MCP tools                                     │
└──────────────────────────────┬──────────────────────────────┘
                               │ IPC (Windows Named Pipe / Unix Socket)
                               │ \\.\pipe\agent-in-chrome-<username>
                               ▼
┌─────────────────────────────────────────────────────────────┐
│ Native Messaging Host (host/native-host.js via .bat wrapper)│
│   • Registered in HKCU\...\NativeMessagingHosts             │
└──────────────────────────────┬──────────────────────────────┘
                               │ Chrome Native Messaging (stdin/stdout)
                               ▼
┌─────────────────────────────────────────────────────────────┐
│ Chrome Browser Extension (extension/background.js)          │
│   • Manages "Agent" Tab Group                                 │
│   • CDP (Chrome DevTools Protocol) Driver                   │
│   • Real Mouse / Keyboard / DOM / Screenshot dispatch       │
└─────────────────────────────────────────────────────────────┘
```

---

## Kurulum

Tam Windows/Brave ve MCP istemcisi adımları: [`docs/INSTALL_GUIDE_TR.md`](docs/INSTALL_GUIDE_TR.md).

### Gereksinimler
- Node.js (v18 veya üstü)
- Google Chrome (veya Brave, Edge, Arc gibi Chromium tabanlı bir tarayıcı)
- MCP destekli herhangi bir ajan/istemci (yerel veya bulut modeli)

### 1. Depoyu klonla
```bash
git clone https://github.com/YasefDogan/agent-in-chrome.git
cd agent-in-chrome
```

### 2. Bağımlılıkları kur
```bash
cd host
npm install
cd ..
```

### 3. Eklentiyi Chrome'a yükle
1. Chrome'u aç ve `chrome://extensions/` adresine git.
2. Sağ üstten **Geliştirici modu**nu aç.
3. **Paketlenmemiş öğe yükle** (Load unpacked) düğmesine bas.
4. Bu depodaki `extension/` klasörünü seç.
5. Oluşan **Extension ID**'yi kopyala (örn. `enecijfblfmdfocicipbjdeepchdnlco`).

> Eklentiyi her güncelledikten sonra `chrome://extensions/` üzerinden **Yenile** düğmesine basman gerekir; aksi hâlde eski kod çalışmaya devam eder.

### 4. Native Messaging Host'u kaydet

#### Windows (PowerShell):
Yönetici izni gerektirmeyen otomatik kayıt betiğini çalıştır:
```powershell
powershell -ExecutionPolicy Bypass -File .\register-host.ps1 -ExtensionId "<EXTENSION_ID>"
```

#### macOS / Linux (Bash):
```bash
chmod +x ./install.sh
./install.sh <EXTENSION_ID>
```

### 5. Chrome'u yeniden başlat
Chrome'u tamamen kapat (arka plan süreçlerinin de kapandığından emin ol) ve yeniden aç.

Kurulumu doğrulamak için MCP sunucusunu elle çalıştırabilirsin:
```bash
node host/mcp-server.js
```

---

## MCP Yapılandırması

Ajanı, başka bir MCP istemcisini ya da yerel model sunucusunu bağlamak için MCP yapılandırmasına sunucuyu ekle. Ajan CLI/IDE örneği:

**Konum:** `~/.gemini/config/mcp_config.json` (Windows'ta `C:\Users\<Kullanıcı>\.gemini\config\mcp_config.json`):

```json
{
  "mcpServers": {
    "agent-in-chrome": {
      "command": "node",
      "args": [
        "C:\\agent-in-chrome\\host\\mcp-server.js"
      ]
    }
  }
}
```

Yolu kendi klonladığın klasörle değiştir. Kaydettikten sonra ajanı yeniden başlat — tarayıcı araçları doğrudan kullanılabilir olur.

OpenCode kullanıyorsan aynı giriş `~/.config/opencode/opencode.json` içindeki `mcp` bölümüne yazılır:

```json
"mcp": {
  "servers": {
    "agent-in-chrome": {
      "type": "local",
      "command": ["node", "C:\\agent-in-chrome\\host\\mcp-server.js"],
      "disabled": false
    }
  }
}
```

---

## Tools Reference

Agent in Chrome exposes five focused tools through MCP:

| Tool | Purpose |
| :--- | :--- |
| `browser_tabs` | List/create/close tabs, navigate, switch browsers, resize, or focus. |
| `browser_page` | Read concise visible controls, find controls (optionally by `role`/`name`), extract page text, `wait_for` a condition, or check one control's state with `is`. |
| `browser_interact` | Click/type/scroll, capture screenshots, set fields, or upload files. A click on a disabled, hidden or covered control returns an error and does nothing. |
| `auto_advance` | Start/stop/status for bounded, in-page next-video progression; stops on dialogs or confirmations. |
| `browser_manage` | Advanced diagnostics, settings, shortcuts, page JavaScript, and recording utilities. |

Each MCP call includes a small bounded timing jitter. Page snapshots use numbered element indexes; pass an index to `browser_interact` rather than translating it to a ref or coordinate.
Screenshots are capped at 1024px wide and served as JPEG quality 70; `som: true` labels visible element indexes.
The `auto_advance` call stays open up to 310 seconds while the page advances itself.

### Running with small or local models

The server advertises five tools instead of thirty, and its MCP `instructions` tell the model to read text before pixels, so a 7B-class model can still finish a task:

| Read | Cost | Use when |
| :--- | :--- | :--- |
| `javascript_tool` (one expression returning compact JSON) | tens of tokens | you know which fields you need |
| `read_page` (compact, ≤700 bytes) | ~200 tokens | you need to discover what is clickable |
| screenshot | ~1k+ vision tokens | pixels matter (canvas, layout, "what do you see") |

Back-to-back calls carry no artificial delay (`AGENT_CALL_JITTER_MS` re-enables it), and after a click a single text read confirms the result instead of a second screenshot.
`wait_for` polls inside the page (150 ms, default 5 s, max 15 s) and returns the moment the selector/text/URL matches; `is` returns `visible/enabled/checked/pressed` for one ref in a single line.
The tab group title shows `Agent ⏳` while a tool runs and `Agent ✅` when the burst finishes.
While a call runs, the page itself gets a blue edge glow and an “Agent is working on this page” pill (blue, not the Claude orange), so activity is visible without watching the tab strip. It stays lit through the gaps where the model is thinking and only clears when the host sees no tool call for 60 s (`AGENT_TURN_IDLE_MS`), because MCP has no end-of-answer signal.

---

## Project Structure

```
 agent-in-chrome/
├── extension/                  # Manifest V3 Chrome Extension
│   ├── manifest.json           # Extension manifest (Agent in Chrome)
│   ├── background.js           # Service worker, CDP bridge, tab group management
│   ├── content.js              # In-page accessibility tree & DOM ref resolver
│   ├── audit/                  # Audit trail logger (rrweb-based)
│   ├── humanize/               # Natural mouse movement & typing humanizer
│   ├── recorder/               # Demonstration recording & options UI
│   └── icons/                  # Extension icons
├── host/                       # Node.js Native Host & MCP Server
│   ├── mcp-server.js           # Stdio MCP entrypoint for MCP clients
│   ├── native-host.js          # Native Messaging host spawned by Chrome
│   ├── endpoint.js             # Named pipe / socket management
│   ├── tool-runtime.js         # Core tool dispatcher & bridge client
│   ├── tool-definitions.js     # Tool schemas & Zod definitions
│   └── parent-watch.js         # Watchdog process for clean shutdown
├── register-host.ps1           # Windows PowerShell 1-click registration script
├── install.sh                  # macOS / Linux registration script
├── LICENSE                     # MIT License
└── README.md                   # Project documentation
```

---

## License

This project is licensed under the [MIT License](LICENSE).
Portions derived from `noemica-io/open-claude-in-chrome`. See [CHANGELOG.md](CHANGELOG.md) for fork history.
