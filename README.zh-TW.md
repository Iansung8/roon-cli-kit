# roon-cli-kit

[English](README.md) | 繁體中文

`roon-cli` 是 [Roon](https://roon.app) 的非官方命令列工具。它以分析 Roon 自身的通訊協定為基礎開發，直接連線到你的 Roon Core，在終端機裡就能編輯曲庫、管理播放清單、控制播放。

Roon 官方提供給開發者的 Extension API 可以瀏覽和播放，但不能編輯曲庫。`roon-cli` 使用的是 Roon 桌面程式和 Core 溝通的同一套協定，所以原本只能在 Roon 畫面上一張一張點選的整理工作，現在可以用指令完成：合併被拆成好幾張的專輯、辨識發行版、選擇要顯示的版本、修改曲名、建立播放清單等等。

**推薦直接交給 AI agent 使用。** 把[一段話](#交給-ai-agent推薦)貼給它就能裝好，之後用平常說話的方式告訴它想做什麼，例如「把被拆成兩張的 Harbor Lights 合併起來」。它會查好 ID，先列出要改的內容，等你同意再執行。

你也可以自己在終端機輸入指令。每個指令只做一件事，都能單獨執行，也能自由組合，用在 shell 腳本或排程裡。輸出預設是方便閱讀的文字，加上 `--json` 就是給程式讀取的格式。

```bash
roon-cli album list --query "Harbor Lights"        # 搜尋曲庫
roon-cli album merge 1101 1102                     # 把拆成兩張的專輯合併成一張
roon-cli track rename 2101 "Low Tide"              # 修改曲名
roon-cli playlist create "Evening" 2101 2102       # 用曲庫裡的曲目建立播放清單
roon-cli playlist play "Evening" --output "Desk"   # 在指定的輸出裝置播放
```

## 功能

**編輯曲庫**

- 合併被 Roon 拆開的專輯，並重新編排碟號與曲號：`album merge`
- 搜尋 Roon 的發行版資料庫、比對各個版次，再套用到專輯：`release search`、`release editions`、`album identify`
- 同一張專輯有多個版本時，選擇顯示哪一個、隱藏其他版本，或把隱藏的版本重新顯示：`album set-primary`、`album unhide`
- 修改曲名，或清除曲目上的編輯：`track rename`、`track clear-edits`
- 設定最愛、把串流專輯加入曲庫：`album favorite`、`album add-to-library`

**管理播放清單**

- 列出清單與內容、建立、刪除：`playlist list`、`playlist items`、`playlist create`、`playlist delete`
- 加入曲目、移除曲目：`playlist add`、`playlist remove`
- 把清單裡的串流曲目換成曲庫裡的同一個錄音，順序不變：`playlist replace-with-library`

**控制播放**

- 播放專輯、曲目或播放清單，可以同時設定音量與隨機播放：`album play`、`track play`、`playlist play`
- 播放、暫停、繼續、停止、上一首、下一首：`zone play`、`zone pause` 等
- 查看輸出裝置、調整音量：`output list`、`output volume`

**查詢與匯出**

- 搜尋專輯，查看曲目、資料夾、版本與編輯過的欄位：`album list`、`album show`、`album find-in-folder`
- 把曲庫匯出成試算表、列出播放紀錄：`library export`、`history list`

**整理整個曲庫**

- 讀取所有專輯，找出被拆開的專輯和重複的版本，產生計畫檔後批次執行：`audit library`、`audit duplicates`、`audit plan`、`batch run`

**紀錄與復原**

- 查看做過的改動、復原其中一次、匯出成 CSV：`log list`、`log undo`、`log export`

**管理 Core**

- 在網路上尋找 Core：`core discover`
- 查看與建立備份：`backup status`、`backup create`
- 重新掃描資料夾、管理要略過的路徑：`storage rescan`、`storage ignore add` 等

所有指令與選項見[指令參考](docs/cli.md)（英文）。

## 使用前須知

- 這是非官方工具，與 Roon Labs 無關，也沒有經過 Roon Labs 認可。
- 它依賴未公開的協定，Roon 更新後可能失效。
- **有些改動不能用 `log undo` 復原。** 合併專輯、清除專輯的所有編輯、第一次辨識專輯，都只能靠還原 Roon 備份回到原狀。執行前先用 `backup create` 備份。
- 連到 Core 的 9332 埠不需要密碼，連得到的人都能修改曲庫，所以不要把這個埠開放到網際網路。

## 相容性

| | |
|---|---|
| Node.js | 22 以上 |
| 測試過的 Core | Roon 2.76（build 1736），Synology DSM 7 |
| 測試過的用戶端系統 | Windows 11；自動測試也在 Linux 跑過 |

所有指令都在這台 Core 上實際執行過。還沒測試的情況列在[協定與 SDK](docs/protocol-and-sdk.md#verification)（英文）。

## 安裝

把 `roon-cli` 裝在你平常用的電腦上，不必裝在執行 Core 的那台機器，但兩台要在同一個網路。Core 要已經開機，並登入 Roon 帳號。

### 交給 AI agent（推薦）

如果你有能在電腦上執行指令的 AI agent，例如 Claude Code 或 Codex，把這段話貼給它：

> 請照 https://github.com/Iansung8/roon-cli-kit 的說明幫我安裝 roon-cli，程式放在我的使用者資料夾。找出我的 Roon Core，寫好設定檔，再把 templates/AGENTS.example.md 的內容加進你的指示檔。完成後列出我曲庫裡的幾張專輯，確認可以使用。

電腦上沒有 Node.js 或 Git 的話，請它一起裝好。看到自己的專輯，就代表可以用了。

指示檔是 agent 開始工作時會讀的檔案，例如 `AGENTS.md` 或 `CLAUDE.md`。[範本](templates/AGENTS.example.md)（英文）裡寫了怎麼查 ID、改動前先給你看會改什麼，以及出錯時怎麼處理。裝好之後開一個新的對話，讓它讀到這些內容，就可以[開始使用](#開始使用)。

### 自己安裝

需要兩個程式：

- [Node.js](https://nodejs.org/en/download) 22 以上，用 `node --version` 可以看目前的版本
- [Git](https://git-scm.com/downloads)

在 Windows、macOS、Linux 上怎麼裝 Node.js 和 Git，不用 Git 要怎麼下載，以及之後怎麼更新、移除，見[安裝說明](docs/installation.zh-TW.md)。

#### 1. 安裝指令

開啟終端機（Windows 用 PowerShell）。程式會下載到終端機目前所在的資料夾，剛開啟時是你的使用者資料夾；想放在別的地方，就先切換過去，例如 `cd D:\Tools`。接著依序執行這幾行：

```bash
git clone https://github.com/Iansung8/roon-cli-kit.git
cd roon-cli-kit
npm ci
npm run build
npm install --global ./packages/cli
```

`npm ci` 下載需要的套件，`npm run build` 編譯程式。過程中的 `npm warn` 和漏洞（vulnerabilities）提示可以不理會，那些是開發用的工具，`roon-cli` 執行時不會用到。最後一行讓 `roon-cli` 在任何資料夾都能使用；它連結到剛下載的資料夾，所以那個資料夾要留著。

確認安裝結果。這類範例裡，`$` 開頭的那一行是要輸入的指令，`$` 本身不用輸入，下面幾行是會看到的結果。看到版本號就代表安裝成功：

```console
$ roon-cli --version
0.1.0
```

#### 2. 找出 Core 的位址和 broker ID

`roon-cli` 需要兩個值才能連線：

- **位址**（`host`）：執行 Core 的那台機器的 IP 位址。
- **Broker ID**：識別這台 Core 的 32 個字元。`roon-cli` 每次連線都會核對，指令不會送到別台 Core。

一個指令就能查到兩個值：

```console
$ roon-cli core discover
name       Music Server
host       192.0.2.10
version    2.76 (build 1736) production
broker id  00112233445566778899aabbccddeeff
```

有多台 Core 時會全部列出，用 `name` 分辨，也就是 Roon 裡顯示的 Core 名稱。

顯示 `No Core answered` 時，通常是 Core 沒開，或在另一個網路，例如要經過 VPN。這時直接指定 Core 的 IP 位址：`roon-cli core discover --host 192.0.2.10`。IP 位址去哪裡查，見[尋找 Core](docs/installation.zh-TW.md#尋找-core)。

#### 3. 建立設定檔

兩個值都寫在名為 `roon-cli.json` 的檔案，放在你的使用者帳號的設定資料夾。

Windows 在 PowerShell 執行下面兩行。記事本問要不要建立新檔案時，選「是」：

```powershell
New-Item -ItemType Directory -Force "$env:APPDATA\roon-cli"
notepad "$env:APPDATA\roon-cli\roon-cli.json"
```

macOS 和 Linux：

```bash
mkdir -p ~/.config/roon-cli
nano ~/.config/roon-cli/roon-cli.json
```

貼上這段內容，把 `host` 和 `brokerId` 後面的值換成你查到的，然後存檔。引號、逗號和大括號都要保留：

```json
{
  "schemaVersion": 1,
  "core": {
    "host": "192.0.2.10",
    "brokerId": "00112233445566778899aabbccddeeff"
  }
}
```

#### 4. 確認連線

```console
$ roon-cli album list --limit 3
6 albums, showing 3
ALBUM ID  SOURCE  ALBUM
1101      local   Harbor Lights - The Example Trio
1102      local   Harbor Lights - The Example Trio
1201      local   Paper Lanterns - Mira Sample
```

看到自己曲庫裡的專輯，就設定完成了。如果出現錯誤訊息，到[疑難排解](docs/troubleshooting.zh-TW.md)查。

## 開始使用

### 跟 agent 說

直接說你想做什麼，例如：

- 「找出曲庫裡重複的專輯，列出來讓我決定」
- 「把被拆成兩張的 Harbor Lights 合併起來」
- 「在書房的喇叭播放 Evening 清單」
- 「復原剛才的改動」

它會先列出要改的內容，等你同意再執行。合併專輯這類不能用指令復原的改動，它會先問你要不要備份。

如果是自己安裝的，先把[範本](templates/AGENTS.example.md)的內容複製到 agent 的指示檔。

### 自己輸入指令

標題常常會重複，所以專輯和曲目用 ID 指定。`album list` 列出專輯 ID，`album show` 列出一張專輯裡的曲目 ID：

```console
$ roon-cli album list --query "Harbor Lights"
2 albums
ALBUM ID  SOURCE  ALBUM
1101      local   Harbor Lights - The Example Trio
1102      local   Harbor Lights - The Example Trio
$ roon-cli album show 1101
Harbor Lights - The Example Trio
album id      1101
source        local
format        FLAC 44.1/16
edition       not identified
favorite      no
folder        /music/Harbor Lights/CD1
local folder  /mnt/music/Harbor Lights/CD1

POSITION  LENGTH  TRACK ID  TITLE
1-01      3:21    2101      Low Tide
1-02      4:05    2102      Breakwater
```

把 ID 交給要用的指令。下面修改曲目 2101 的曲名，再把它改回來：

```console
$ roon-cli track rename 2101 "Low Tide (Demo)" --dry-run
[DRY RUN] Rename 1 track
  Low Tide -> Low Tide (Demo)  (track 2101)
$ roon-cli track rename 2101 "Low Tide (Demo)"
[DONE] Rename 1 track
  Low Tide -> Low Tide (Demo)  (track 2101)
  run 00000000-0000-4000-8000-000000000002
$ roon-cli log undo 00000000-0000-4000-8000-000000000002
[DONE] Rename 1 track
  Low Tide (Demo) -> (original title)  (track 2101)
  run 00000000-0000-4000-8000-000000000003
```

- 加上 `--dry-run` 只會列出要改什麼；不加就會直接改。
- 方括號裡的字是結果。`DONE` 會在 Core 確認改動之後才出現。
- `run` 那一行是這次改動的編號，交給 `log undo` 就能復原。之前改動的編號用 `log list` 查。
- 有空格的文字要用引號包起來。

`roon-cli --help` 列出所有指令，`roon-cli track rename --help` 說明其中一個。[操作步驟](docs/workflows.zh-TW.md)從頭到尾示範完整的工作，例如合併被拆開的專輯、清理重複。

## 更多文件

使用時看：

- [安裝說明](docs/installation.zh-TW.md)：各系統的準備、尋找 Core、更新、移除
- [名詞說明](docs/concepts.zh-TW.md)：ID、版次、版本、輸出裝置、run、計畫檔是什麼
- [操作步驟](docs/workflows.zh-TW.md)：完整工作的每一步，從合併專輯到復原改動
- [設定](docs/configuration.zh-TW.md)：所有設定與範例
- [疑難排解](docs/troubleshooting.zh-TW.md)：錯誤訊息和處理方式

查詢用（英文）：

- [指令參考](docs/cli.md)：每個指令的參數、範例與輸出
- [資料格式](docs/data-formats.md)：JSON 輸出、計畫檔、紀錄檔、錯誤代碼
- [協定與 SDK](docs/protocol-and-sdk.md)：測試過的範圍、Core 的行為與程式架構

## 寫成腳本

指令可以用 shell 串接。下面先備份，成功後再執行[計畫檔](docs/data-formats.md#plan-files)（英文）裡的所有改動：

```bash
roon-cli backup create && roon-cli batch run --input plan.json
```

Windows 內建的 PowerShell 沒有 `&&`，改用 `roon-cli backup create; if ($?) { roon-cli batch run --input plan.json }`。

腳本可以從 exit code 知道指令的結果：

| Exit code | 意思 |
|---|---|
| `0` | 完成，或不需要改動 |
| `1` | 失敗，曲庫沒有改變 |
| `2` | 參數、設定或輸入檔有誤 |
| `3` | 曲庫可能已經改變，先查看目前狀態再繼續 |

加上 `--json`，指令會印出資料而不是文字。完整的範例見[操作步驟](docs/workflows.zh-TW.md#寫成腳本)。

## 開發

要修改程式本身時才會用到：

```bash
npm run lint && npm run typecheck && npm test
npm run build && npm run smoke
npm run codegen   # 重新產生 SDK 客戶端
npm run docs      # 重新產生指令參考
```

## 致謝

協定分析與客戶端以 Arthur Soares 和貢獻者的 [roon-api-reverse-engineering](https://github.com/arthursoares/roon-api-reverse-engineering)（MIT）為基礎，這個專案再補上合併、辨識、選擇版本等曲庫編輯。差異列在 [UPSTREAM_DIFF.md](packages/sdk/UPSTREAM_DIFF.md)。

## 授權

[MIT](LICENSE)。Roon 是 Roon Labs LLC 的商標。
