# 操作步驟

從頭到尾完成一件工作的步驟。名稱和 ID 都是虛構的，請換成你自己的。不熟悉的詞見[名詞說明](concepts.zh-TW.md)，每個指令的所有選項見[指令參考](cli.md)（英文）。

範例裡 `$` 開頭的那一行是要輸入的指令，`$` 本身不用輸入，下面幾行是輸出。

- [合併被拆開的專輯](#合併被拆開的專輯)
- [辨識專輯](#辨識專輯)
- [選擇顯示哪個版本](#選擇顯示哪個版本)
- [清理整個曲庫的重複專輯](#清理整個曲庫的重複專輯)
- [修改曲名](#修改曲名)
- [建立播放清單](#建立播放清單)
- [播放音樂](#播放音樂)
- [把新檔案加入曲庫](#把新檔案加入曲庫)
- [復原改動](#復原改動)
- [寫成腳本](#寫成腳本)

## 合併被拆開的專輯

Roon 有時候會把一張專輯顯示成好幾張，例如套裝的每張碟各自成為一張專輯。合併會把所有曲目放進同一張專輯，檔案留在原來的位置。

**1. 找出每個部分。** 搜尋標題，記下第一欄的 ID：

```console
$ roon-cli album list --query "Harbor Lights"
2 albums
ALBUM ID  SOURCE  ALBUM
1101      local   Harbor Lights - The Example Trio
1102      local   Harbor Lights - The Example Trio
```

如果清單裡少了某個部分，可能是 Roon 把它當成同一張專輯的另一個版本，隱藏起來了。對看得到的那一張執行 `album show`，它會列在 `other versions`，那個 ID 一樣可以拿來合併。

**2. 看曲目的編號。** 每個部分都要看。`album show` 會列出它的曲目，位置 `2-01` 代表第 2 張碟的第 1 首：

```console
$ roon-cli album show 1102
Harbor Lights - The Example Trio
album id      1102
source        local
format        FLAC 44.1/16
edition       not identified
favorite      no
folder        /music/Harbor Lights/CD2
local folder  /mnt/music/Harbor Lights/CD2

POSITION  LENGTH  TRACK ID  TITLE
2-01      3:08    2111      Foghorn
2-02      4:23    2112      Night Ferry
```

**3. 選擇合併方式。** 依剛才看到的編號決定：

| 情況 | 指令 |
|---|---|
| 曲目的碟號和曲號本來就正確，像上面這樣 | `roon-cli album merge 1101 1102` |
| 每個部分都從第 1 首開始，而且各是一張碟 | `roon-cli album merge 1101 1102 --numbering disc-per-album` |
| 其中一張是對的，只是後面少了幾首 | `roon-cli album merge 1102 --into 1101 --numbering append` |

- 用 `disc-per-album` 時，碟號照 ID 的順序編：第一張專輯是第 1 張碟，第二張是第 2 張碟。
- 用 `--into` 時，專輯 1101 會保留原本的 ID、辨識結果和你的編輯。不用的話，會建立一張新專輯。

**4. 合併前先看結果。** 箭頭左邊是現在的位置，右邊是合併後的位置：

```console
$ roon-cli album merge 1101 1102 --dry-run
[DRY RUN] Move 4 tracks into a new album
  from  1101  Harbor Lights - The Example Trio  (2 tracks)
  from  1102  Harbor Lights - The Example Trio  (2 tracks)
  1-01 -> 1-01  Low Tide  (track 2101)
  1-02 -> 1-02  Breakwater  (track 2102)
  2-01 -> 2-01  Foghorn  (track 2111)
  2-02 -> 2-02  Night Ferry  (track 2112)
  note: Only restoring a Roon backup brings the previous albums back.
```

**5. 備份。** `note` 那一行說的是，合併不能用 `log undo` 復原。萬一合併錯了，要在 Roon 的 Settings > Backups 還原備份，整個曲庫都會回到備份那天的狀態。先看上次備份是什麼時候：

```console
$ roon-cli backup status
Last successful backup: 2026-01-01 10:00
Destination: /backup, every 24 h, keeps 5
```

如果太久了，用 `roon-cli backup create` 做一份新的。備份要幾分鐘，這段時間 Roon 不能使用。備份會存到你在 Roon 裡設定的位置。

**6. 合併：**

```console
$ roon-cli album merge 1101 1102
[DONE] Move 4 tracks into a new album
  from  1101  Harbor Lights - The Example Trio  (2 tracks)
  from  1102  Harbor Lights - The Example Trio  (2 tracks)
  1-01 -> 1-01  Low Tide  (track 2101)
  1-02 -> 1-02  Breakwater  (track 2102)
  2-01 -> 2-01  Foghorn  (track 2111)
  2-02 -> 2-02  Night Ferry  (track 2112)
  result: album 9003
  note: Only restoring a Roon backup brings the previous albums back.
  run 00000000-0000-4000-8000-000000000001
```

`result` 是合併後的專輯 ID，曲目 ID 不變。如果 Roon 認不出合併後的專輯，接著做下一節。

## 辨識專輯

辨識過的專輯，會從 Roon 的資料庫取得標題、演出者資料和封面。下面列出 Roon 認不出來的專輯：

```bash
roon-cli album list --unidentified
```

**1. 看哪些版次相符。** Roon 會用專輯的標題和演出者搜尋：

```console
$ roon-cli release editions 1202
50201  Paper Lanterns  2/2 files paired, edition has 2 tracks, confidence 100
```

由左到右是：版次 ID、標題、你的檔案有幾個對得上這個版次的曲目、這個版次總共有幾首，最後的 `confidence` 是 Roon 自己評估的符合程度。像這裡一樣全部對得上，而且曲目數相同，就是完全相符。如果版次的曲目比你的檔案多，可能是同一張專輯的另一個版次。

**2. 檢查配對。** 每一行的箭頭左邊是你的檔案的標題，右邊是版次裡的標題：

```console
$ roon-cli album identify 1202 --edition 50201 --dry-run
[DRY RUN] Identify album 1202 as edition 50201
  Paper Lanterns - Mira Sample
  1-01  Kite String -> Kite String  (position_title)
  1-02  Paper Lanterns -> Paper Lanterns  (position_title)
  note: The album was not fully identified before. Only restoring a Roon backup brings that state back.
```

括號裡是配對的依據，`position_title` 代表曲號和標題都相同。

**3. 套用版次。** 同樣的指令，拿掉 `--dry-run`：

```bash
roon-cli album identify 1202 --edition 50201
```

### 沒有相符的版次時

**Roon 裡的標題不對**，所以搜尋到錯的發行版。自己用正確的標題搜尋，再拿第一欄的版次 ID 和專輯比對：

```console
$ roon-cli release search "Paper Lanterns" --artist "Mira Sample"
EDITION ID  RELEASE
50201       Paper Lanterns - Mira Sample
$ roon-cli release editions 1202 --edition 50201
50201  Paper Lanterns  2/2 files paired, edition has 2 tracks, confidence 100
```

**檔案沒有可用的曲號。** 兩個指令都加上 `--by-title`，改用標題和長度來配對：

```bash
roon-cli release editions 1202 --by-title
roon-cli album identify 1202 --edition 50201 --by-title --dry-run
```

標示 `length_only` 或 `order_length` 的配對，兩邊標題不同，套用之前要自己核對。

## 選擇顯示哪個版本

曲庫裡同一張專輯有兩份時，例如一份 FLAC、一份 MP3，可以讓 Roon 只顯示其中一份，把另一份收在後面。用 `album list` 找出兩個 ID，要顯示的寫在前面：

```console
$ roon-cli album set-primary 1201 1202
[DONE] Show album 1201 and hide 1202 behind it
  keep  1201  Paper Lanterns - Mira Sample  (2 tracks, FLAC 44.1/16)
  hide  1202  Paper Lanterns - Mira Sample  (2 tracks, MP3 320kbps)
  run 00000000-0000-4000-8000-000000000001
$ roon-cli album show 1201
Paper Lanterns - Mira Sample
album id        1201
source          local
format          FLAC 44.1/16
edition         50201
favorite        no
folder          /music/Rips/Paper Lanterns
local folder    /mnt/music/Rips/Paper Lanterns
other versions  1202  Paper Lanterns (2 tracks, hidden behind this album)

POSITION  LENGTH  TRACK ID  TITLE
1-01      3:30    2201      Kite String
1-02      3:52    2202      Paper Lanterns
```

隱藏的專輯還在曲庫裡，列在 `other versions`。要讓兩份都顯示：

```bash
roon-cli album unhide 1202
```

## 清理整個曲庫的重複專輯

這套步驟會從所有專輯裡找出被拆開的和重複的。每一步都會寫出一個檔案給下一步用，所以中途可以先看結果。在第 6 步之前，Roon 裡不會有任何改變。檔案會存在終端機目前所在的資料夾，所以每一步都要在同一個資料夾執行。

**1. 讀取曲庫。** 有幾千張專輯時需要幾分鐘。中斷的話，重新執行同樣的指令就會從停下來的地方繼續。

```bash
roon-cli audit library --out snapshot.jsonl
```

**2. 設定優先保留哪一份。** 這一步可以省略。同一張專輯有兩份完整的本機檔案時，由設定裡的 `versions.preferFolders` 和 `versions.avoidFolders` 決定顯示哪一份，例如優先保留自己抓的 CD，而不是下載的檔案。寫法見[優先的資料夾](configuration.zh-TW.md#優先的資料夾)。沒有設定的話，這些專輯會留給你決定。

**3. 比對專輯：**

```console
$ roon-cli audit duplicates --snapshot snapshot.jsonl --out findings.jsonl
6 albums compared, findings in findings.jsonl
merge_safe     1
merge_partial  0
hide_safe      1
review         1
```

| 種類 | 找到什麼 | 怎麼處理 |
|---|---|---|
| `merge_safe` | 同一張專輯的幾個部分，合起來剛好完整 | 可以放進計畫 |
| `merge_partial` | 同上，但缺了某些曲號 | 先確認曲目有沒有齊，再決定 |
| `hide_safe` | 這一份的曲目，在另一份音質相同或更好的版本裡都有 | 可以放進計畫 |
| `review` | 看起來相關，但差異需要判斷 | 自己看過，見第 7 步 |

**4. 把同意處理的種類做成計畫檔：**

```console
$ roon-cli audit plan --findings findings.jsonl --kinds hide_safe,merge_safe --out plan.json
2 actions in plan.json. See what they do with: roon-cli batch run --input plan.json --dry-run
```

**5. 檢查計畫。** 預覽會列出每一張要合併或隱藏的專輯：

```bash
roon-cli batch run --input plan.json --dry-run
```

不想做其中某一項，就用文字編輯器打開 `plan.json`，例如 `notepad plan.json`。`actions` 裡的每一項改動，都是從 `"type"` 前面的 `{` 到對應的 `}`。刪掉整項和它後面的逗號；如果刪的是最後一項，它後面沒有逗號，就改刪前面那一個。改完再預覽一次。

**6. 執行。** 合併只能靠還原 Roon 備份復原，所以這裡先備份：

```bash
roon-cli backup create && roon-cli batch run --input plan.json
```

Windows 內建的 PowerShell 沒有 `&&`，改寫成 `roon-cli backup create; if ($?) { roon-cli batch run --input plan.json }`。

**7. 處理剩下的。** 在 PowerShell 用下面這行，列出 `review` 裡的專輯、ID 和原因：

```powershell
Get-Content findings.jsonl -Encoding utf8 | ConvertFrom-Json | Where-Object kind -eq review | Format-List title, albumIds, reasonCodes
```

其他系統用 [jq](https://jqlang.org)：

```bash
jq 'select(.kind == "review") | {title, albumIds, reasonCodes}' findings.jsonl
```

想看 `merge_partial` 有哪些專輯，把指令裡的 `review` 換成 `merge_partial`。

用 `album show` 比較每一組專輯，再決定怎麼處理。常見的原因如下，全部的原因見 [Findings](data-formats.md#findings)（英文）。想維持原狀的就不用執行任何指令。

| 原因 | 意思 | 可以怎麼做 |
|---|---|---|
| `equal_copies` | 兩份都完整，也沒有設定要優先保留哪一份 | 用 `album set-primary` 選擇顯示比較好的那份。這類很多時，設定[優先的資料夾](configuration.zh-TW.md#優先的資料夾)，再從第 3 步重做 |
| `tracks_not_in_keeper` | 其中一份有另一份沒有的曲目 | 常見於加收曲目的版次。兩份都留著，或用 `album set-primary` 隱藏曲目較少的 |
| `different_editions` | Roon 辨識成不同的版次 | 兩個版次都想要，就都留著 |
| `different_artists` | 標題相同，演出者不同 | 通常是兩張不同的專輯，不用處理 |
| `hidden_copy_has_better_quality` | 會被隱藏的那份音質反而比較好 | 比較兩份的 `format` 那一行，再用 `album set-primary` |
| `part_of_split_album` | 這一份屬於一張本身就被拆開的專輯 | 先合併那張專輯 |
| `titles_differ` | 長度相符，但有些標題不同 | 比較標題，確定是同一張專輯就用 `album set-primary` |
| `different_folders` | 標題相同，但各部分放在不相關的資料夾 | 確定是同一張專輯的各個部分，就用 `album merge` |
| `missing_or_duplicate_numbering` | 有曲目沒有曲號，或兩首曲號相同 | 用 `album merge`，換一種 `--numbering` |

## 修改曲名

新的曲名存在 Roon 裡，檔案不會改變。曲目 ID 從 `album show` 查：

```console
$ roon-cli track rename 2101 "Low Tide (Demo)"
[DONE] Rename 1 track
  Low Tide -> Low Tide (Demo)  (track 2101)
  run 00000000-0000-4000-8000-000000000001
$ roon-cli track rename 2101 --original
[DONE] Rename 1 track
  Low Tide (Demo) -> (original title)  (track 2101)
  run 00000000-0000-4000-8000-000000000002
```

`--original` 會移除你改的曲名，回到原本的。`track clear-edits 1101` 則是一次處理整張專輯。

要一次改很多首，就把 ID 和新曲名寫在檔案裡。在 Windows 輸入 `notepad rename.json`，其他系統輸入 `nano rename.json`，就會在終端機目前所在的資料夾建立檔案。貼上這個範例：

```json
{
  "schemaVersion": 1,
  "actions": [
    {
      "type": "track.rename",
      "items": [
        { "trackId": "2101", "title": "Low Tide (Demo)" },
        { "trackId": "2102", "title": "Breakwater (Demo)" }
      ]
    }
  ]
}
```

每首曲目寫一行，除了最後一行，結尾都要有逗號，引號也都要保留。存檔後先看結果，再執行：

```console
$ roon-cli batch run --input rename.json --dry-run
[DRY RUN] Rename 2 tracks
  Low Tide -> Low Tide (Demo)  (track 2101)
  Breakwater -> Breakwater (Demo)  (track 2102)
$ roon-cli batch run --input rename.json
[DONE] Rename 2 tracks
  Low Tide -> Low Tide (Demo)  (track 2101)
  Breakwater -> Breakwater (Demo)  (track 2102)
  run 00000000-0000-4000-8000-000000000002
```

這種檔案也能寫其他改動，完整清單見 [Plan files](data-formats.md#plan-files)（英文）。Agent 和腳本可以不用檔案，直接把同樣的內容傳給 `batch run --input -`，它會從 stdin 讀取。在 Windows PowerShell 請用檔案，因為它的管線會把中文、日文[變成問號](troubleshooting.zh-TW.md#powershell-腳本裡的中文變成亂碼)。

## 建立播放清單

播放清單由曲庫裡的曲目組成。用 `album show` 查出曲目 ID，照想要的播放順序排列：

```console
$ roon-cli playlist create "Morning" 2201 2202 --folder "Moods"
[DONE] Create playlist "Moods/Morning" with 2 tracks
  1. Kite String  (track 2201)
  2. Paper Lanterns  (track 2202)
  result: playlist aa01
  run 00000000-0000-4000-8000-000000000001
$ roon-cli playlist add "Morning" 2111
[DONE] Add 1 track to "Moods/Morning"
  3. Foghorn  (track 2111)
  run 00000000-0000-4000-8000-000000000002
$ roon-cli playlist remove "Morning" 2
[DONE] Remove 1 track from "Moods/Morning"
  2. Paper Lanterns  (track 2202)
  run 00000000-0000-4000-8000-000000000003
```

- `--folder` 指定 Roon 裡已經有的清單資料夾。不寫的話，清單會建立在最上層。
- `playlist add` 會把曲目加在最後，加上 `--at 1` 就會放到最前面。
- `playlist remove` 用的是位置，不是曲目 ID，因為同一首曲目可以在清單裡出現好幾次。

位置用 `playlist items` 查：

```console
$ roon-cli playlist items "Evening"
Moods/Evening (3 tracks)
POSITION  TRACK ID  ALBUM ID  SOURCE             TITLE
1         2101      1101      library            Low Tide (Harbor Lights)
2         2202      1201      library            Paper Lanterns (Paper Lanterns)
3         2311      1302      qobuz, in library  Part One (Signals)
```

`qobuz, in library` 代表清單播放的是串流，但曲庫裡也有同一首，例如後來買了專輯。下面會把這些曲目換成曲庫的版本，順序不變：

```console
$ roon-cli playlist replace-with-library "Evening" --dry-run
[DRY RUN] Replace streaming tracks in "Moods/Evening"
  3. Part One -> Part One / Signals  (track 2301)
$ roon-cli playlist replace-with-library "Evening"
[DONE] Replace streaming tracks in "Moods/Evening"
  3. Part One -> Part One / Signals  (track 2301)
  run 00000000-0000-4000-8000-000000000002
```

## 播放音樂

**1. 找出輸出裝置。** 播放指令要指定在哪個裝置播放：

```console
$ roon-cli output list
OUTPUT   STATE    VOLUME             GROUP   NOW PLAYING
Desk     stopped  -20 dB (-80 to 0)  single  -
Kitchen  playing  25 (0 to 100)      single  Kite String
```

VOLUME 欄是目前的音量，括號裡是最小值和最大值。`Desk` 用 dB，0 最大聲；`Kitchen` 用 0 到 100 的數字。

**2. 播放。** `playlist list` 會列出清單的名稱。指定清單和輸出裝置：

```console
$ roon-cli playlist play "Evening" --output "Desk"
[DONE] play Evening
OUTPUT  STATE    VOLUME             GROUP   NOW PLAYING
Desk    playing  -20 dB (-80 to 0)  single  Low Tide
```

也可以先設定音量，再從某一首開始，這裡是第 2 首：

```console
$ roon-cli playlist play "Evening" --output "Desk" --from 2 --volume -30
[DONE] volume -30
[DONE] play Evening
OUTPUT  STATE    VOLUME             GROUP   NOW PLAYING
Desk    playing  -30 dB (-80 to 0)  single  Paper Lanterns
```

`album play 1101 --output "Desk"` 和 `track play 2101 2111 --output "Desk"` 的用法一樣。它們會換掉這個輸出裝置原本的播放佇列。

**3. 控制播放：**

```console
$ roon-cli zone pause --output "Kitchen"
[DONE] zone pause
OUTPUT   STATE   VOLUME         GROUP   NOW PLAYING
Kitchen  paused  25 (0 to 100)  single  Kite String
$ roon-cli output volume 20 --output "Kitchen"
[DONE] volume 20
OUTPUT   STATE   VOLUME         GROUP   NOW PLAYING
Kitchen  paused  20 (0 to 100)  single  Kite String
```

`zone resume`（繼續）、`zone stop`（停止）、`zone next`（下一首）和 `zone previous`（上一首）的用法相同。

## 把新檔案加入曲庫

放進監看資料夾的新檔案，Roon 過一段時間會自己找到。想馬上繼續的話，就掃描資料夾並等它完成：

```bash
roon-cli storage rescan --wait
```

接著用資料夾找出新專輯。加上 `--query` 只會找標題相符的專輯，比找整個曲庫快很多：

```console
$ roon-cli album find-in-folder "Rips/Paper Lanterns" --query "Paper"
ALBUM ID  TRACKS  ALBUM                         FOLDERS
1201      2       Paper Lanterns - Mira Sample  /music/Rips/Paper Lanterns
```

### 不讓某個資料夾進曲庫

例如還沒下載完的檔案。規則是路徑中的一段文字，兩邊都加上斜線，才會只符合剛好叫這個名稱的資料夾：

```console
$ roon-cli storage ignore add "/Incoming/"
[DONE] Ignore "/Incoming/"
  patterns before: "/."
  note: Files below a matching path leave the library at the next scan.
  run 00000000-0000-4000-8000-000000000001
```

`roon-cli storage ignore remove "/Incoming/"` 可以取消。如果你在 Windows 用的是 Git Bash 而不是 PowerShell，這兩個指令前面都要加 `MSYS_NO_PATHCONV=1`，因為 Git Bash 會改寫斜線開頭的文字。

## 復原改動

`log list` 列出你做過的改動，最新的在最上面。最後一欄是 run 的編號，交給 `log undo`：

```console
$ roon-cli track rename 2101 "Low Tide (Demo)"
[DONE] Rename 1 track
  Low Tide -> Low Tide (Demo)  (track 2101)
  run 00000000-0000-4000-8000-000000000001
$ roon-cli log list
TIME              RESULT  CHANGE          RUN
2026-01-01 12:00  DONE    Rename 1 track  00000000-0000-4000-8000-000000000001
$ roon-cli log undo 00000000-0000-4000-8000-000000000001
[DONE] Rename 1 track
  Low Tide (Demo) -> (original title)  (track 2101)
  run 00000000-0000-4000-8000-000000000002
```

- `log list` 預設列出最近 20 筆，用 `--limit 100` 可以看更多。
- 不確定是哪一個 run 時，在 `log undo` 後面加上 `--dry-run`，會先列出要復原什麼。

批次執行的改動會全部一起復原。只要其中有一項不能復原，或之後又被改過，`log undo` 就會說明原因，什麼都不改。如果執行到一半，剛好有人改了其中一項，它會停在那裡，exit code 是 3；前面已經復原的不會再改回去，輸出會列出做到哪一步。

不能復原的改動，執行當下的輸出就會說明，看 `note` 那一行。

| 改動 | 復原方法 |
|---|---|
| `track rename`、`track clear-edits`（曲名） | `log undo` |
| `album favorite` | `log undo` |
| `album set-primary`、`album unhide` | `log undo`。但如果這些專輯原本收在不同的專輯後面，就不能用 `log undo`，要對每一組重新執行 `album set-primary` |
| `album identify`，專輯之前已經辨識過 | `log undo` |
| `storage ignore add`、`storage ignore remove` | `log undo` |
| `playlist create`、`playlist add` | `log undo` |
| `playlist remove`，移除的是曲庫曲目，而且原本相鄰 | `log undo` |
| `playlist delete` | 所有曲目都在曲庫裡，而且資料夾裡沒有同名的清單時，用 `log undo`；不能用時，`note` 那一行會寫原因。其他情況在 Roon 裡重新建立，曲目列在[紀錄檔](data-formats.md#run-log)（英文）的 `before` |
| 其他情況的 `playlist remove`，以及 `playlist replace-with-library` | 用 `playlist add --at` 把曲目加回去，串流曲目則在 Roon 裡加。原本的曲目和位置列在[紀錄檔](data-formats.md#run-log)（英文）的 `before` |
| `album add-to-library` | 在 Roon 裡移除專輯 |
| `album merge`、`track clear-edits --field all`，以及第一次辨識專輯的 `album identify` | 還原 Roon 備份，在 Roon 的 Settings > Backups。整個曲庫都會回到備份那天的狀態 |

紀錄檔是以 run 編號命名的文字檔，放在[資料目錄](configuration.zh-TW.md#資料目錄)的 `runs` 資料夾，Windows 通常是 `%APPDATA%\roon-cli\roon-cli-data\runs`。

想保存一份所有改動的清單，可以寫成 Excel 能開的檔案：

```bash
roon-cli log export --out changes.csv --bom
```

## 寫成腳本

加上 `--json`，指令會印出[給程式讀的資料](data-formats.md)（英文），[exit code](cli.md#exit-codes)（英文）則說明曲庫有沒有可能已經改變。

下面的範例把某位演出者的所有專輯設為最愛，分成三步：搜尋、只留下演出者完全相同的專輯（因為 `--query` 也會找到標題裡有這段文字的），再對每個 ID 執行指令。其中一張失敗、但什麼都沒改（exit code 是 1）時，會繼續處理下一張；exit code 大於 1 就停下來。如果輸出裡的 `total` 比 `--limit` 大，就把 `--limit` 調高。

PowerShell：

```powershell
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$found = roon-cli album list --query "Mira Sample" --limit 500 --json | ConvertFrom-Json
foreach ($album in $found.albums | Where-Object artist -ceq "Mira Sample") {
  roon-cli album favorite $album.albumId --on
  if ($LASTEXITCODE -gt 1) { throw "Stopped at album $($album.albumId) with exit code $LASTEXITCODE" }
}
```

其他系統，用 [jq](https://jqlang.org) 讀取 JSON：

```bash
roon-cli album list --query "Mira Sample" --limit 500 --json |
  jq -r '.albums[] | select(.artist == "Mira Sample") | .albumId' |
  while read -r id; do
    roon-cli album favorite "$id" --on
    code=$?
    if [ $code -gt 1 ]; then
      echo "Stopped at album $id with exit code $code" >&2
      exit $code
    fi
  done
```

改動很多時，用[計畫檔](data-formats.md#plan-files)（英文）和 `batch run` 會比較快：只連線一次，並在第一個改動之前先檢查全部。
