# 安裝說明

安裝的步驟在 [README](../README.zh-TW.md#自己安裝)。這一頁說明安裝之前要準備什麼，以及裝好之後的事。

- [準備你的系統](#準備你的系統)
- [尋找 Core](#尋找-core)
- [在多台電腦上使用](#在多台電腦上使用)
- [更新](#更新)
- [移除](#移除)

## 準備你的系統

`roon-cli` 在終端機裡使用，也就是用打字下指令的視窗，每輸入一行就按 Enter。它需要 Node.js。先照你的系統那一段安裝，再[確認 Node.js](#確認-nodejs)。

### Windows

按 Windows 鍵，輸入 `PowerShell`，按 Enter。用下面這行安裝 Node.js：

```powershell
winget install OpenJS.NodeJS.LTS
```

也可以從 [nodejs.org](https://nodejs.org/en/download) 下載安裝程式，安裝時保留預設的選項。

之後執行 `npm` 或 `roon-cli` 時，如果出現「因為這個系統上已停用指令碼執行，所以無法載入……」，再執行一次下面這行，允許你的使用者帳號執行指令碼，詢問時輸入 `Y`：

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

### macOS

從「應用程式 > 工具程式」開啟「終端機」。Node.js 從 [nodejs.org](https://nodejs.org/en/download) 下載；有用 Homebrew 的話，也可以執行 `brew install node`。

### Linux

發行版附的 Node.js 常常比 22 舊，[nodejs.org](https://nodejs.org/en/download) 有安裝新版的方法。

如果 `npm install --global` 出現 `EACCES`，代表 npm 要寫入系統資料夾。改用家目錄裡的資料夾，再執行一次安裝：

```bash
npm config set prefix ~/.local
npm install --global https://github.com/Iansung8/roon-cli-kit/releases/latest/download/roon-cli-kit.tgz
```

之後如果 shell 找不到 `roon-cli`，把 `~/.local/bin` 加進 `PATH`。

### 確認 Node.js

關掉終端機，再開一個新的，因為原本開著的視窗還不知道有新程式。然後輸入：

```bash
node --version
```

它會回答版本號，要是 `v22` 以上。接著回到[安裝的步驟 1](../README.zh-TW.md#1-安裝指令)。

## 尋找 Core

`core discover` 會搜尋這台電腦連接的所有網路，列出找到的每一台 Core。加上 `--save` 還會把 Core 寫進設定檔。

| 欄位 | 意思 | 在 `roon-cli.json` 裡的名稱 |
|---|---|---|
| `name` | Core 的名稱，和 Roon 裡的一樣 | |
| `host` | Core 的 IP 位址 | `core.host` |
| `version` | Core 的 Roon 版本 | |
| `broker id` | 識別這台 Core | `core.brokerId` |

同一台 Core 可以從好幾個網路連到時，例如家裡的網路和 VPN，列出的是最先回應的位址。想用別的位址，直接寫進 `host` 就好，broker ID 是一樣的。

### 沒有 Core 回應時

1. 確認 Core 正在執行：手機或電腦上的 Roon 要能連得到它。
2. 再試一次，並等久一點，例如 `roon-cli core discover --wait 10s`。
3. 直接指定 Core 的 IP 位址。Core 在另一個網路時一定要這樣做，例如從外面用 VPN 連回家，因為搜尋傳不到那裡：

   ```bash
   roon-cli core discover --host 192.0.2.10 --save
   ```

4. 還是沒有回應的話，多半是被防火牆擋住。先檢查執行 Core 的那台機器，例如 NAS 的防火牆設定。要放行兩個埠：搜尋用的 UDP 9003，和其他指令用的 TCP 9332。

### IP 位址去哪裡查

- 路由器的管理頁面，裡面會列出所有連線的裝置
- Core 在 NAS 上：NAS 的網路設定
- Core 在 Windows 電腦上：在那台電腦執行 `ipconfig`，看「IPv4 位址」
- Core 在 Mac 上：「系統設定 > 網路」

### 位址改變時

很多路由器會不定時換發新的 IP 位址，這時 `roon-cli` 會說連不上 Core。重新執行 `roon-cli core discover --save`，它會更新設定檔裡的位址。想避免這種情況，可以在路由器設定讓 Core 一直用同一個位址，這個功能通常叫「DHCP 保留」或「固定 IP 分配」。

## 在多台電腦上使用

每台電腦都照步驟安裝一次。設定檔的內容都一樣，可以直接複製。[紀錄檔](configuration.zh-TW.md#資料目錄)留在執行改動的那台電腦上，所以 `log undo` 也要在那台執行。

## 更新

再執行一次安裝的那一行，它每次都會下載最新版：

```bash
npm install --global https://github.com/Iansung8/roon-cli-kit/releases/latest/download/roon-cli-kit.tgz
```

用 `roon-cli --version` 可以確認目前的版本。設定檔和紀錄檔都會保留。

## 移除

```bash
npm uninstall --global roon-cli-kit
```

設定檔和紀錄檔會留在電腦上，Windows 在 `%APPDATA%\roon-cli`，其他系統在 `~/.config/roon-cli`，不再需要的話也可以刪除這個資料夾。刪掉紀錄檔之後，`log undo` 就不能復原之前的改動。
