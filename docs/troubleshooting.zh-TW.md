# 疑難排解

用你看到的錯誤訊息來找。這一頁的 `...` 代表每個人不一樣的部分。

- [安裝](#安裝)
- [設定檔](#設定檔)
- [連線](#連線)
- [找不到專輯、曲目或名稱](#找不到專輯曲目或名稱)
- [改動](#改動)
- [終端機與腳本](#終端機與腳本)
- [回報問題](#回報問題)

加上 `--json` 時，每個錯誤還會附一個代碼，全部列在[錯誤代碼](data-formats.md#error-codes)（英文）。

## 安裝

### npm 或 roon-cli「因為這個系統上已停用指令碼執行，所以無法載入」

這台電腦的 PowerShell 不允許執行指令碼。允許你的使用者帳號執行，再重新輸入指令：

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

### 「無法辨識」或 command not found

- `node`、`npm`、`git` 找不到：程式沒有安裝，或終端機是在安裝之前開的。開一個新視窗再試；還是不行就看[準備你的系統](installation.zh-TW.md#準備你的系統)。
- `roon-cli` 找不到：在程式的資料夾再執行一次 `npm install --global ./packages/cli`，看有沒有錯誤。在 macOS 和 Linux，`npm config get prefix` 顯示的資料夾底下的 `bin`，要在 `PATH` 裡面。

### EACCES

npm 要寫入系統資料夾。照 [Linux](installation.zh-TW.md#linux) 那一段改用自己的資料夾，macOS 也適用。

### EEXIST

已經有別的套件提供叫 `roon-cli` 的指令，先移除那一個。

### EBADENGINE，或 `npm run build` 出現錯誤

通常是 Node.js 太舊。`node --version` 要是 22 以上。

## 設定檔

### No Core configured

找不到設定檔。這個指令會找出你的 Core 並建立設定檔：

```bash
roon-cli core discover --save
```

如果設定檔是自己寫的，就檢查檔名和[位置](configuration.zh-TW.md#設定檔的位置)。Windows 檔案總管會隱藏副檔名，看起來是 `roon-cli.json` 的檔案，實際上可能是 `roon-cli.json.txt`。下面這行會列出完整檔名：

```powershell
Get-ChildItem "$env:APPDATA\roon-cli"
```

如果列出的是 `roon-cli.json.txt`，用這行改成正確的檔名：

```powershell
Rename-Item "$env:APPDATA\roon-cli\roon-cli.json.txt" roon-cli.json
```

### ... is not valid JSON

重新打開檔案，和[範例](configuration.zh-TW.md)比對。Windows 用這行打開：

```powershell
notepad "$env:APPDATA\roon-cli\roon-cli.json"
```

訊息裡有出錯的行與欄，也要看前一行的結尾：少了逗號時，會到下一行才發現不對。其他常見的原因是最後一項後面多了逗號、少了引號，或路徑裡用了單一個 `\`。

### ... expected 32 hex characters

`brokerId` 沒有複製完整。它有 32 個字元，由 `0` 到 `9` 和 `a` 到 `f` 組成。

## 連線

### No Core answered

`core discover` 沒有找到 Core。可能的原因和做法見[沒有 Core 回應時](installation.zh-TW.md#沒有-core-回應時)。

### Cannot connect to the Core at ...

這個訊息可能要等一分鐘才會出現。依序檢查：

1. Core 有沒有在執行？Roon 連得上嗎？
2. 位址還正確嗎？`roon-cli core discover --save` 會重新尋找 Core，並更新位址。
3. 是不是正在備份？備份完成之前，Core 會中斷所有連線。
4. 防火牆有沒有擋住 Core 的 TCP 9332 埠？

### ... does not have the configured broker id

現在用這個位址的是另一台 Core，或 `brokerId` 填成別台的了。`roon-cli core discover` 會列出每台 Core 的位址和 ID。如果只是你的 Core 換了位址，用 `roon-cli core discover --host <位址> --save` 更新。

### ... is for another Core

`--save` 不會把一台 Core 的設定換成另一台的。不需要原本的設定時，刪除訊息裡寫的那個檔案再執行一次；兩台都要用的話，用 `roon-cli core discover --save --config second.json` 寫成新的檔案，用法見[多台 Core](configuration.zh-TW.md#多台-core)。

### The Core did not send ...，或 ... did not arrive

Core 太忙，沒有在時間內送完資料，例如正在掃描。再試一次；如果常常發生，把 [`requestTimeoutMs`](configuration.zh-TW.md#等待時間) 調高。

## 找不到專輯、曲目或名稱

### `album list` 裡少了某張專輯

- 預設只列出 50 張。第一行會寫總共有幾張，用 `--limit 500` 可以列出更多。
- `--query` 會在專輯標題、演出者和曲名裡找這段文字。試試只輸入標題的一小段。
- 隱藏的版本要在顯示的那張專輯的 `album show` 裡看。
- 新加入的檔案要掃描之後才會出現：`roon-cli storage rescan --wait`。

### Album ... is not in the library，或 Track ... is not in the library

這個 ID 不存在，或已經不存在了。合併成新專輯之後，ID 會不一樣。用 `album list` 或 `album show` 重新查。專輯 ID 和曲目 ID 是不同的編號，也確認一下有沒有弄混。

### There is no playlist ...，或 There is no output ...

名稱要完整，大小寫也要一樣，有空格時要用引號包起來。直接從 `playlist list` 或 `output list` 複製最準確。

### ... playlists fit ..., use the id

有好幾個清單叫這個名稱。連資料夾一起寫，例如 `"Moods/Evening"`，或使用 `playlist list` 列出的 ID。

## 改動

### FAILED

什麼都沒有改。原因寫在 `error:` 那一行，排除之後再執行一次。

### INCOMPLETE 或 OUTCOME UNKNOWN

只改了一部分，或 Core 沒有確認。先用 `album show`、`playlist items` 或直接在 Roon 裡看專輯或清單的狀態，確定沒有改到，再重新執行。

### The Core has no backup destination

`backup create` 會備份到你在 Roon 裡設定的位置。到 Roon 的 Settings > Backups 新增一個排程備份，再執行一次。

### Another write to this Core is running

會改動同一台 Core 的指令要一個一個執行。等訊息裡寫的那個程序結束；如果它已經不在執行（例如電腦中途關機），就刪除訊息裡寫的那個檔案。

### The Core has several profiles

在[設定](configuration.zh-TW.md#profile)裡選擇你的 profile。

### `album identify` 找不到相符的版次

標題不對，或檔案沒有曲號時的做法，見[辨識專輯](workflows.zh-TW.md#辨識專輯)。

### `log undo` 不執行

- 改動之後又被改過。`log undo` 不會動它，以免蓋掉後來的修改。
- 這種改動不能用指令復原。各種改動的復原方法見[復原改動](workflows.zh-TW.md#復原改動)。
- 改動是在別台電腦上做的，紀錄檔在那台電腦上。

## 終端機與腳本

### The shell changed the path

Git Bash 會改寫 `/` 開頭的文字。在指令前面加上 `MSYS_NO_PATHCONV=1`，或改用 PowerShell：

```bash
MSYS_NO_PATHCONV=1 roon-cli storage ignore add "/Incoming/"
```

### 「'&&' 語彙基元不是有效的陳述式分隔符號」

Windows 內建的 PowerShell 不認得 `&&`，改寫成 `; if ($?) { ... }`：

```powershell
roon-cli backup create; if ($?) { roon-cli batch run --input plan.json }
```

### PowerShell 腳本裡的中文變成亂碼

腳本讀取 `roon-cli` 的輸出時，Windows PowerShell 可能會用舊的字元編碼，中文、日文和有重音符號的標題就會變成亂碼。在腳本開頭設定成 UTF-8：

```powershell
[Console]::OutputEncoding = [Text.Encoding]::UTF8
```

反方向也有同樣的問題：用管線把文字傳給 `batch run --input -`，這些字會變成 `?`。所以在 Windows 上，從 stdin 傳來的計畫如果有 `?`，又完全沒有這類文字，`roon-cli` 會拒絕執行。把計畫存成 UTF-8 檔案，用 `--input plan.json` 讀取，或先設定管線的編碼：

```powershell
$OutputEncoding = [Text.Encoding]::UTF8
```

### Excel 開啟 CSV 檔出現亂碼

匯出時加上 `--bom`，例如 `roon-cli log export --out changes.csv --bom`。

## 回報問題

到 GitHub 的[問題回報頁](https://github.com/Iansung8/roon-cli-kit/issues)新增一則，寫上執行的指令、完整的輸出、`roon-cli` 的版本（`roon-cli --version`）和 Core 的版本（`roon-cli core discover`）。回報的內容是公開的，貼上之前先刪掉你的 broker ID，以及不想公開的標題和路徑。
