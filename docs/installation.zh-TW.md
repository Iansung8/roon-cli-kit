# 安裝說明

安裝的步驟在 [README](../README.zh-TW.md#自己安裝)。這一頁說明安裝之前要準備什麼，以及裝好之後的事。

- [準備你的系統](#準備你的系統)
- [不用 Git 下載](#不用-git-下載)
- [尋找 Core](#尋找-core)
- [在多台電腦上使用](#在多台電腦上使用)
- [更新](#更新)
- [移除](#移除)

## 準備你的系統

`roon-cli` 在終端機裡使用，也就是用打字下指令的視窗，每輸入一行就按 Enter。它需要 Node.js 和 Git 這兩個程式。先照你的系統那一段安裝，再[確認兩個程式](#確認兩個程式)。

### Windows

按 Windows 鍵，輸入 `PowerShell`，按 Enter。用下面兩行安裝：

```powershell
winget install OpenJS.NodeJS.LTS
winget install Git.Git
```

也可以從 [nodejs.org](https://nodejs.org/en/download) 和 [git-scm.com](https://git-scm.com/downloads/win) 下載安裝程式，安裝時保留預設的選項。

之後執行 `npm` 或 `roon-cli` 時，如果出現「因為這個系統上已停用指令碼執行，所以無法載入……」，再執行一次下面這行，允許你的使用者帳號執行指令碼，詢問時輸入 `Y`：

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

### macOS

從「應用程式 > 工具程式」開啟「終端機」。Node.js 從 [nodejs.org](https://nodejs.org/en/download) 下載。電腦上沒有 Git 時，執行 `git --version` 就會問你要不要安裝。有用 Homebrew 的話，`brew install node git` 可以一次裝好。

### Linux

用發行版的套件管理工具安裝 `git`。發行版附的 Node.js 常常比 22 舊，[nodejs.org](https://nodejs.org/en/download) 有安裝新版的方法。

如果 `npm install --global` 出現 `EACCES`，代表 npm 要寫入系統資料夾。改用家目錄裡的資料夾，再執行一次安裝的最後一行：

```bash
npm config set prefix ~/.local
npm install --global ./packages/cli
```

之後如果 shell 找不到 `roon-cli`，把 `~/.local/bin` 加進 `PATH`。

### 確認兩個程式

關掉終端機，再開一個新的，因為原本開著的視窗還不知道有新程式。然後輸入：

```bash
node --version
git --version
```

兩行都會回答版本號，Node.js 的要是 `v22` 以上。接著回到[安裝的步驟 1](../README.zh-TW.md#1-安裝指令)。

## 不用 Git 下載

在[專案頁面](https://github.com/Iansung8/roon-cli-kit)選 Code > Download ZIP，解壓縮。在解壓縮出來、裡面有 `package.json` 的那個資料夾開啟終端機；在 Windows，對著資料夾的空白處按右鍵，選「在終端機中開啟」。步驟 1 的前兩行不用執行，從 `npm ci` 開始。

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

開啟終端機，切換到程式的資料夾；如果當初沒有另外選位置，輸入 `cd roon-cli-kit` 就到了。然後執行：

```bash
git pull
npm ci
npm run build
```

`roon-cli` 指令會直接使用新版本，用 `roon-cli --version` 可以確認。

如果當初是下載 ZIP，就下載新的 ZIP、解壓縮，在新的資料夾開啟終端機，執行步驟 1 的最後三行：

```bash
npm ci
npm run build
npm install --global ./packages/cli
```

完成後就可以刪除舊的資料夾。

## 移除

```bash
npm uninstall --global roon-cli-kit
```

然後刪除程式的資料夾。設定檔和紀錄檔會留在電腦上，Windows 在 `%APPDATA%\roon-cli`，其他系統在 `~/.config/roon-cli`，不再需要的話也可以刪除這個資料夾。刪掉紀錄檔之後，`log undo` 就不能復原之前的改動。
