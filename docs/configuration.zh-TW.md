# 設定

`roon-cli` 從 `roon-cli.json` 這個檔案讀取設定。照[安裝步驟](../README.zh-TW.md#自己安裝)執行 `roon-cli core discover --save` 就會建立這個檔案，要改其他設定或自己寫的時候才需要看這一頁。

- [設定檔的位置](#設定檔的位置)
- [所有設定](#所有設定)：[profile](#profile)、[路徑對應](#路徑對應)、[優先的資料夾](#優先的資料夾)、[等待時間](#等待時間)
- [資料目錄](#資料目錄)
- [多台 Core](#多台-core)
- [環境變數](#環境變數)

檔案的格式是 JSON：文字用雙引號包起來，項目之間用逗號分隔，最後一項後面不加逗號。路徑請用 `/`，要用反斜線的話，每一個都要寫成 `\\`。在 Windows 用這行打開檔案：

```powershell
notepad "$env:APPDATA\roon-cli\roon-cli.json"
```

下面是最精簡的檔案。這一頁的其他範例也都是完整的檔案，可以看到每個設定要放在哪裡。

```json
{
  "schemaVersion": 1,
  "core": {
    "host": "192.0.2.10",
    "brokerId": "00112233445566778899aabbccddeeff"
  }
}
```

## 設定檔的位置

依下面的順序找，用找到的第一個：

1. 用 `--config` 指定的檔案
2. 環境變數 `ROON_CLI_CONFIG` 指定的檔案
3. 目前資料夾裡的 `roon-cli.json`
4. Windows 是 `%APPDATA%\roon-cli\roon-cli.json`，其他系統是 `~/.config/roon-cli/roon-cli.json`

一般放在最後一個位置，這樣在任何資料夾都能使用。目前資料夾裡的檔案會優先採用，適合需要不同設定的專案。

## 所有設定

[roon-cli.example.json](../roon-cli.example.json) 是一份完整的範例。必填的只有 `schemaVersion`、`core.host` 和 `core.brokerId`。

| 設定 | 意思 |
|---|---|
| `schemaVersion` | 檔案格式的版本，固定是 `1` |
| `core.host` | Core 的位址，可以是 IP 位址或主機名稱 |
| `core.brokerId` | Core 的 ID，用 `core discover` 查 |
| `core.profileId` | 最愛、新的播放清單和播放所用的 [profile](#profile) |
| `core.requestTimeoutMs` | 等待回應的時間，見[等待時間](#等待時間) |
| `dataDir` | 存放紀錄檔的資料夾，見[資料目錄](#資料目錄) |
| `pathMappings` | Core 的資料夾在這台電腦上的位置，見[路徑對應](#路徑對應) |
| `versions.preferFolders`、`versions.avoidFolders` | `audit duplicates` 要保留哪一份專輯，見[優先的資料夾](#優先的資料夾) |

### Profile

Core 上有兩個以上的 profile 時才需要。這時和 profile 有關的指令（例如設定最愛）會停下來，並列出所有 profile 的 ID。用這個指令就能看到：

```bash
roon-cli album list --favorite
```

把你的 profile 的 ID 加在 `brokerId` 下面，也就是 `core` 裡面：

```json
{
  "schemaVersion": 1,
  "core": {
    "host": "192.0.2.10",
    "brokerId": "00112233445566778899aabbccddeeff",
    "profileId": "0a0b0c"
  }
}
```

### 路徑對應

Core 回報的是它自己看到的路徑，例如 NAS 上的路徑。設定對應之後，`album show` 和 `album find-in-folder` 會多列一行 `local folder`，也就是你電腦上的路徑。假設 Core 把資料夾叫做 `/music`，而你在電腦上用 `M:\Music` 開啟同一個資料夾，就寫：

```json
{
  "schemaVersion": 1,
  "core": {
    "host": "192.0.2.10",
    "brokerId": "00112233445566778899aabbccddeeff"
  },
  "pathMappings": [{ "corePrefix": "/music", "localRoot": "M:/Music" }]
}
```

Core 用的路徑可以從 `album show` 輸出的 `folder` 那一行看到。比對時以完整的資料夾名稱為準，有多個符合時用最長的。

### 優先的資料夾

曲庫裡同一張專輯有兩份完整的本機檔案時，`audit duplicates` 不知道你要看到哪一份，會列為 `review` 讓你決定。可以在這裡寫出要優先保留的資料夾，以及寧可隱藏的資料夾：

```json
{
  "schemaVersion": 1,
  "core": {
    "host": "192.0.2.10",
    "brokerId": "00112233445566778899aabbccddeeff"
  },
  "versions": { "preferFolders": ["Rips"], "avoidFolders": ["Downloads"] }
}
```

這裡寫的是路徑中任一層資料夾的名稱，所以 `Rips` 符合 `/music/Rips/Paper Lanterns`。如果另一個資料夾裡的那份音質比較好，還是會列為 `review`。

### 等待時間

`core.requestTimeoutMs` 的單位是毫秒，預設 15000，也就是 15 秒。Core 比較慢或曲庫很大，常常等不到回應時，可以調高。改動和匯出不受這個設定限制，至少會等三分鐘。

## 資料目錄

`roon-cli` 每次改動都會寫一份[紀錄檔](data-formats.md#run-log)（英文）。`log list`、`log undo` 和 `log export` 都要讀這些檔案，所以請留著。它們放在設定檔旁邊的 `roon-cli-data` 資料夾；只用環境變數、沒有設定檔時，放在目前的資料夾。要換位置，可以在設定檔寫 `dataDir`（相對於設定檔的位置），或用 `--data-dir` 選項。

紀錄檔裡有你曲庫的標題，不要上傳到公開的地方，例如公開的 GitHub 專案。

## 多台 Core

每台 Core 各寫一份設定檔，執行指令時指定：

```bash
roon-cli album list --config living-room.json
```

## 環境變數

`ROON_HOST` 和 `ROON_SERVER_BROKER_ID` 可以取代 `core.host` 和 `core.brokerId`。兩個都設定時就不需要設定檔，適合用在容器和排程工作。
