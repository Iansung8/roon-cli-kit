# 名詞說明

指令和輸出裡出現的詞是什麼意思。可以從頭讀一次，也可以只查其中一個。

- [Core 與連線](#core-與連線)：Core、broker ID、profile
- [曲庫](#曲庫)：ID、本機與串流、已辨識的專輯、版本、編輯
- [Core 上的檔案](#core-上的檔案)：監看資料夾、掃描、略過規則、路徑
- [播放清單](#播放清單)
- [播放](#播放)：輸出裝置、zone、群組、佇列、音量
- [改動](#改動)：預覽、run、復原、備份
- [一次處理很多專輯](#一次處理很多專輯)：計畫檔、快照、比對結果

## Core 與連線

**Core。** 管理曲庫、播放音樂的主程式，Roon 也叫它 Roon Server。它在電腦、NAS 或 Nucleus 上執行。手機或電腦上的 Roon 只是它的遙控器，`roon-cli` 也是。

**Broker ID。** 識別一台 Core 的 32 個字元。IP 位址可能會換到別台機器上，broker ID 則可以確認連到的是同一台 Core。查詢方式見[尋找 Core](installation.zh-TW.md#尋找-core)。

**Profile。** Roon 可以替好幾個人分開保存最愛、播放清單和播放紀錄。如果你的 Core 有兩個以上的 profile，要在設定裡用 [`core.profileId`](configuration.zh-TW.md#profile) 指定你的。

## 曲庫

**專輯 ID 與曲目 ID。** Core 用來記錄專輯和曲目的編號，在 Roon 的畫面上看不到。`album list` 列出專輯 ID，`album show` 列出曲目 ID。Roon 重新啟動後編號不變；專輯合併成一張新專輯時，會得到新的 ID。

**來源（source）。** 音樂從哪裡來。`local` 是你資料夾裡的檔案，其他像 `qobuz`、`tidal` 則是串流服務的名稱。加入曲庫的串流專輯也會出現在 `album list`。

**已辨識（identified）。** Roon 認出了這張專輯，並從自己的資料庫取得標題、演出者資料和封面。認不出來的專輯只會顯示檔案標籤裡的內容。`album list --unidentified` 可以找出這些專輯。

**發行版與版次（release、edition）。** 同一張專輯常常發行過好幾次，例如原版 CD、重製版、加收曲目的版本。每一種都是一個版次，有自己的 ID。辨識專輯，就是選出和你的檔案相符的版次。`release editions` 用來比對。

**版本（version）。** 同一張專輯可能在曲庫裡有好幾份，例如一份 FLAC、一份 MP3。Roon 可以只顯示其中一份，也就是主要版本，把其他的收在後面。隱藏的版本還在曲庫裡，檔案也不會動。`album set-primary` 用來選擇顯示哪一份。

**編輯（edit）。** 你在 Roon 或用 `roon-cli` 對標題做的修改。Roon 把它存在自己的資料庫，不會動到檔案和檔案標籤。改過的標題在 `album show` 裡會標上 `(edited)`。

## Core 上的檔案

**監看資料夾，或儲存位置（storage location）。** Core 會在裡面找音樂的資料夾，也就是 Roon 的 Settings > Storage 裡列出的那些。

**掃描（scan）。** Core 檢查監看資料夾裡有沒有新的或改過的檔案。它平常會自己做，`storage rescan` 則是立刻做一次。

**略過規則（ignore pattern）。** 一段文字，路徑裡有這段文字的檔案不會進曲庫。例如 `/Incoming/` 會略過所有名為 `Incoming` 的資料夾。

**路徑（path）。** 路徑一律用 Core 看到的寫法。Core 在 NAS 上執行時，路徑會像 `/music/Harbor Lights` 這樣，和你電腦上看到的不同。[`pathMappings`](configuration.zh-TW.md#路徑對應) 可以轉換。

## 播放清單

**種類（kind）。** 在 Roon 裡建立的清單，種類是 `roon`，可以修改。從 `qobuz` 等串流服務同步過來的清單，只能查看和播放。

**資料夾路徑。** 放在資料夾裡的清單，可以連資料夾一起寫：`Moods/Evening` 是 `Moods` 資料夾裡的 `Evening`。兩個清單同名時，這樣才分得出來。

**位置（position）。** 曲目在清單裡排第幾，從 1 開始。同一首曲目可以在清單裡出現好幾次，所以 `playlist remove` 用的是位置。

## 播放

**輸出裝置（output）。** Roon 可以播放的音訊裝置，名稱和 Roon 的 Settings > Audio 裡一樣。播放用的指令都要用 `--output` 指定一個。

**Zone 與群組（group）。** 在 Roon 裡可以把好幾個輸出裝置編成一組，同步播放同樣的音樂，合起來就是一個 zone。對其中一個下播放指令，整組都會跟著動。

**佇列（queue）。** 接下來要播放的曲目。`album play`、`track play` 和 `playlist play` 會換掉整個佇列。

**音量（volume）。** 每個輸出裝置有自己的刻度。用 dB 的裝置，0 最大聲，越小聲數字越負，例如 `-30`。其他裝置用數字，多半是 0 到 100。`output list` 會列出刻度的上下限。

## 改動

**預覽（dry run）。** 加上 `--dry-run`，指令只會列出要改什麼，不會真的改。

**Run。** 每執行一次會改動東西的指令，就記為一個 run。每個 run 有一個編號，出現在輸出的 `run` 那一行，和 `log list` 的最後一欄。

**紀錄檔（run log）。** `roon-cli` 在你的電腦上記錄每個 run 的檔案，連同改動前的狀態。`log undo` 就是讀這個檔案來[復原改動](workflows.zh-TW.md#復原改動)。

**備份（backup）。** Roon 自己的資料庫備份，也就是 Roon 的 Settings > Backups。備份裡有整個曲庫的資料、編輯和播放清單，沒有音樂檔案。有些改動只能靠還原備份回到原狀，例如合併專輯。

## 一次處理很多專輯

**計畫檔（plan file）。** 把一連串改動寫在一個檔案裡，由 `batch run` 依序執行。`audit plan` 會幫你產生，也可以[自己寫](data-formats.md#plan-files)（英文）。

**快照（snapshot）。** 某個時間點所有專輯的資料，由 `audit library` 寫成一個檔案。`audit duplicates` 比對的就是這個檔案裡的專輯。

**比對結果（findings）。** 上面這個比對的結果檔：被拆開的專輯、重複的版本，以及需要你決定的情況。
