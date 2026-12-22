# Workflows

Complete tasks from start to finish. All names and ids are made up; replace them with your own. Words that are new to
you are explained in [Terms](concepts.md), and the [command reference](cli.md) has every option.

In the examples, `$` marks a line that you type, without the `$` itself. The lines below it are the output.

- [Join an album that was split](#join-an-album-that-was-split)
- [Identify an album](#identify-an-album)
- [Show one of several versions](#show-one-of-several-versions)
- [Clean up duplicates in the whole library](#clean-up-duplicates-in-the-whole-library)
- [Correct track titles](#correct-track-titles)
- [Build a playlist](#build-a-playlist)
- [Play something](#play-something)
- [Bring new files into the library](#bring-new-files-into-the-library)
- [Undo a change](#undo-a-change)
- [Use it in scripts](#use-it-in-scripts)

## Join an album that was split

Roon sometimes shows one album as several, for example each disc of a box set on its own. Merging puts all tracks into one
album. The files stay where they are.

**1. Find the parts.** Search for the title, and note the ids in the first column:

```console
$ roon-cli album list --query "Harbor Lights"
2 albums
ALBUM ID  SOURCE  ALBUM
1101      local   Harbor Lights - The Example Trio
1102      local   Harbor Lights - The Example Trio
```

If a part is missing in the list, Roon may have taken it for another version of the same album and hidden it. `album show` of the
part you see then lists it under `other versions`, and you can use that id as well.

**2. Look at the numbering** of every part. `album show` lists its tracks. The position `2-01` is track 1 of disc 2:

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

**3. Choose how to merge.** This depends on the numbers you saw:

| Situation | Command |
|---|---|
| The tracks already have the right disc and track numbers, as here | `roon-cli album merge 1101 1102` |
| Every part starts at track 1, and each part is a disc | `roon-cli album merge 1101 1102 --numbering disc-per-album` |
| One album is right, and tracks are missing at its end | `roon-cli album merge 1102 --into 1101 --numbering append` |

- With `disc-per-album`, the order of the ids decides the disc numbers: the first album becomes disc 1, the second disc 2.
- With `--into`, album 1101 keeps its id, its identification and your edits. Without it, a new album is created.

**4. Check the result before merging.** The left position is the current one, and the right one is the position after the
merge:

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

**5. Make a backup.** The line `note` says that `log undo` cannot reverse a merge. If something goes wrong, you restore a backup
in Roon under Settings > Backups, which takes the whole library back to that day. See when the last one was made:

```console
$ roon-cli backup status
Last successful backup: 2026-01-01 10:00
Destination: /backup, every 24 h, keeps 5
```

If that is too long ago, make a new one with `roon-cli backup create`. It takes a few minutes, and Roon is not available
during that time. The backup goes to the destination that is set up in Roon.

**6. Merge:**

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

`result` is the id of the joined album. Track ids stay the same. If Roon does not recognize the joined album, go on with the
next section.

## Identify an album

An identified album gets its titles, credits and artwork from Roon's database. To see which albums Roon could not match:

```bash
roon-cli album list --unidentified
```

**1. See which editions fit.** Roon searches by the title and artist of the album:

```console
$ roon-cli release editions 1202
50201  Paper Lanterns  2/2 files paired, edition has 2 tracks, confidence 100
```

From left to right: the edition id, its title, how many of your files belong to a track of this edition, and how many tracks
the edition has. `confidence` is Roon's own rating of the match. All files paired and the same number of tracks, as here, is
a complete match. If the edition has more
tracks than you have files, it may be another edition of the same album.

**2. Check the pairs.** Every line shows the title of your file on the left and the title in the edition on the right:

```console
$ roon-cli album identify 1202 --edition 50201 --dry-run
[DRY RUN] Identify album 1202 as edition 50201
  Paper Lanterns - Mira Sample
  1-01  Kite String -> Kite String  (position_title)
  1-02  Paper Lanterns -> Paper Lanterns  (position_title)
  note: The album was not fully identified before. Only restoring a Roon backup brings that state back.
```

The word in parentheses says how the two were matched. `position_title` means that both number and title agree.

**3. Apply the edition.** Run the same command without `--dry-run`:

```bash
roon-cli album identify 1202 --edition 50201
```

### If no edition fits

**The title in Roon is wrong**, so the search finds the wrong release. Search for the right title yourself, and compare the
album with the edition id from the first column:

```console
$ roon-cli release search "Paper Lanterns" --artist "Mira Sample"
EDITION ID  RELEASE
50201       Paper Lanterns - Mira Sample
$ roon-cli release editions 1202 --edition 50201
50201  Paper Lanterns  2/2 files paired, edition has 2 tracks, confidence 100
```

**The files have no usable track numbers.** Add `--by-title` to both commands. Files are then paired by title and length:

```bash
roon-cli release editions 1202 --by-title
roon-cli album identify 1202 --edition 50201 --by-title --dry-run
```

Pairs marked `length_only` or `order_length` have different titles, so compare those yourself before you apply the edition.

## Show one of several versions

When the library has the same album twice, for example as FLAC and as MP3, Roon can show one of them and keep the other
behind it. Find both ids with `album list`, and name the one to show first:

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

The hidden album stays in the library and is listed under `other versions`. To show both again:

```bash
roon-cli album unhide 1202
```

## Clean up duplicates in the whole library

This finds split albums and duplicates among all albums. Each step writes a file that the next one reads, so you can look at
the result in between, and nothing changes in Roon until step 6. The files are written to the folder in which the terminal
is, so run all steps in the same folder.

**1. Read the library.** This takes several minutes for thousands of albums. If it is interrupted, the same command goes on
where it stopped.

```bash
roon-cli audit library --out snapshot.jsonl
```

**2. Say which copies you prefer.** This step is optional. When there are two complete copies in local files, the settings `versions.preferFolders`
and `versions.avoidFolders` decide which one stays visible, for example your own rips instead of downloads.
[Preferred folders](configuration.md#preferred-folders) shows how to write them. Without them, such pairs are left for you
to decide.

**3. Compare the albums.**

```console
$ roon-cli audit duplicates --snapshot snapshot.jsonl --out findings.jsonl
6 albums compared, findings in findings.jsonl
merge_safe     1
merge_partial  0
hide_safe      1
review         1
```

| Kind | What was found | What to do |
|---|---|---|
| `merge_safe` | Parts of one album that complete each other | Can go into the plan |
| `merge_partial` | The same, but track numbers are missing | Check whether you have all tracks, then decide |
| `hide_safe` | A copy whose tracks are all in a version that sounds at least as good | Can go into the plan |
| `review` | Albums that look related, but the difference matters | Look at them yourself, see step 7 |

**4. Turn the kinds you agree with into a plan:**

```console
$ roon-cli audit plan --findings findings.jsonl --kinds hide_safe,merge_safe --out plan.json
2 actions in plan.json. See what they do with: roon-cli batch run --input plan.json --dry-run
```

**5. Look at the plan.** The dry run shows every album that would be merged or hidden:

```bash
roon-cli batch run --input plan.json --dry-run
```

If you do not want one of the changes, open `plan.json` in a text editor, for example with `notepad plan.json`. Every change is one
entry in `actions`, from the `{` in front of its `"type"` to the matching `}`. Delete the entry and the comma behind it. The last
entry has no comma behind it; delete the one in front of it instead. Then look at the plan again.

**6. Run it.** Merges can only be undone with a Roon backup, so this makes one first:

```bash
roon-cli backup create && roon-cli batch run --input plan.json
```

The PowerShell that comes with Windows has no `&&`; write `roon-cli backup create; if ($?) { roon-cli batch run --input plan.json }`.

**7. Go through the rest.** This lists the albums under `review` with their ids and the reason, in PowerShell:

```powershell
Get-Content findings.jsonl -Encoding utf8 | ConvertFrom-Json | Where-Object kind -eq review | Format-List title, albumIds, reasonCodes
```

On other systems, with [jq](https://jqlang.org):

```bash
jq 'select(.kind == "review") | {title, albumIds, reasonCodes}' findings.jsonl
```

To see the albums under `merge_partial`, write that word instead of `review`.

Compare the albums with `album show`, and decide for each group. These reasons are common;
[Findings](data-formats.md#findings) explains all of them. What you want to keep as it is needs no command.

| Reason | Meaning | What you can do |
|---|---|---|
| `equal_copies` | Two complete copies, and no setting says which one to prefer | Show the better one with `album set-primary`. If there are many, set the [preferred folders](configuration.md#preferred-folders) and start again at step 3 |
| `tracks_not_in_keeper` | One copy has tracks that the other one lacks | Often a bonus edition. Leave both, or hide the smaller one with `album set-primary` |
| `different_editions` | Roon identified them as different editions | Leave both if you want both editions |
| `different_artists` | Same title, but different artists | Usually two different albums. Nothing to do |
| `hidden_copy_has_better_quality` | The copy that would be hidden has the better sound quality | Compare the line `format` of both, then use `album set-primary` |
| `part_of_split_album` | The copy belongs to an album that is split up itself | Merge that album first |
| `titles_differ` | The lengths fit, but some titles do not | Compare the titles. If it is the same album, use `album set-primary` |
| `different_folders` | Same title, but the parts are in unrelated folders | If they are parts of one album, use `album merge` |
| `missing_or_duplicate_numbering` | Tracks without a number, or two with the same one | Merge with `album merge` and another `--numbering` |

## Correct track titles

The new title is stored in Roon, and your files stay as they are. Get the track id from `album show`:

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

`--original` removes your title and shows the original one again. `track clear-edits 1101` does this for a whole album.

To rename many tracks at once, write their ids and new titles into a file. Type `notepad rename.json` on Windows, or
`nano rename.json` on other systems. This creates the file in the folder the terminal is in. Paste this example:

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

Write one line for every track. All lines but the last one end with a comma, and all quotes stay. Save the file, look at the
result, then run it:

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

Such files can hold other changes as well: [Plan files](data-formats.md#plan-files) lists all of them. Agents and scripts can
pass the same content without a file: `batch run --input -` reads it from stdin. In Windows PowerShell, use a file, because its
pipes [damage](troubleshooting.md#wrong-characters-in-powershell-scripts) letters such as é or 夜.

## Build a playlist

Playlists are made of tracks in your library. `album show` lists the track ids of an album; put them in the order in
which they should play:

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

- `--folder` takes a playlist folder that already exists in Roon. Leave it out to create the playlist at the top level.
- `playlist add` puts tracks at the end. With `--at 1`, they go to the beginning.
- `playlist remove` takes positions instead of track ids, because the same track can be in a playlist several times.

`playlist items` shows the positions:

```console
$ roon-cli playlist items "Evening"
Moods/Evening (3 tracks)
POSITION  TRACK ID  ALBUM ID  SOURCE             TITLE
1         2101      1101      library            Low Tide (Harbor Lights)
2         2202      1201      library            Paper Lanterns (Paper Lanterns)
3         2311      1302      qobuz, in library  Part One (Signals)
```

`qobuz, in library` means that the playlist streams the track although the library has it too, for example because you
bought the album later. This switches such tracks to the library version and keeps their places:

```console
$ roon-cli playlist replace-with-library "Evening" --dry-run
[DRY RUN] Replace streaming tracks in "Moods/Evening"
  3. Part One -> Part One / Signals  (track 2301)
$ roon-cli playlist replace-with-library "Evening"
[DONE] Replace streaming tracks in "Moods/Evening"
  3. Part One -> Part One / Signals  (track 2301)
  run 00000000-0000-4000-8000-000000000002
```

## Play something

**1. Find the output.** Playback commands name the device to play on:

```console
$ roon-cli output list
OUTPUT   STATE    VOLUME             GROUP   NOW PLAYING
Desk     stopped  -20 dB (-80 to 0)  single  -
Kitchen  playing  25 (0 to 100)      single  Kite String
```

The column VOLUME shows the current volume, and in parentheses the lowest and highest possible value. `Desk` uses dB, where 0 is
the loudest. `Kitchen` uses numbers from 0 to 100.

**2. Play.** `playlist list` shows the names of your playlists. Name one, and the output:

```console
$ roon-cli playlist play "Evening" --output "Desk"
[DONE] play Evening
OUTPUT  STATE    VOLUME             GROUP   NOW PLAYING
Desk    playing  -20 dB (-80 to 0)  single  Low Tide
```

You can also set the volume first, and start at another track, here the second one:

```console
$ roon-cli playlist play "Evening" --output "Desk" --from 2 --volume -30
[DONE] volume -30
[DONE] play Evening
OUTPUT  STATE    VOLUME             GROUP   NOW PLAYING
Desk    playing  -30 dB (-80 to 0)  single  Paper Lanterns
```

`album play 1101 --output "Desk"` and `track play 2101 2111 --output "Desk"` work the same way. They replace what is in the
queue of this output.

**3. Control it:**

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

`zone resume`, `zone stop`, `zone next` and `zone previous` are used in the same way.

## Bring new files into the library

Roon finds new files in its watched folders by itself after a while. To continue right away, scan the folders and wait until
the scan is done:

```bash
roon-cli storage rescan --wait
```

Then find the new album by its folder. `--query` limits the search to albums with this title, which is much faster than looking
through the whole library:

```console
$ roon-cli album find-in-folder "Rips/Paper Lanterns" --query "Paper"
ALBUM ID  TRACKS  ALBUM                         FOLDERS
1201      2       Paper Lanterns - Mira Sample  /music/Rips/Paper Lanterns
```

### Keep a folder out of the library

This is useful for unfinished downloads. The pattern is a part of the path, with a slash on both sides so that it only
matches a folder with exactly this name:

```console
$ roon-cli storage ignore add "/Incoming/"
[DONE] Ignore "/Incoming/"
  patterns before: "/."
  note: Files below a matching path leave the library at the next scan.
  run 00000000-0000-4000-8000-000000000001
```

`roon-cli storage ignore remove "/Incoming/"` brings the folder back. If you use Git Bash on Windows instead of PowerShell, put
`MSYS_NO_PATHCONV=1` in front of both commands, because Git Bash changes text that starts with a slash.

## Undo a change

`log list` shows what you changed, newest first. The last column is the number of the run, which `log undo` takes:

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

- `log list` shows the last 20 changes. `--limit 100` shows more.
- If you are not sure which run it was, add `--dry-run` to `log undo`. It then shows what would be restored.

After a batch, this undoes all of its changes. When one of them cannot be undone, or was changed again since, `log undo` says so
and changes nothing. If somebody changes one of them while `log undo` is running, it stops there with exit code 3. What it had
already undone stays undone; the output shows how far it got.

A command also says so right away when its change cannot be taken back: look for the line `note`.

| Change | How to go back |
|---|---|
| `track rename`, `track clear-edits` (titles) | `log undo` |
| `album favorite` | `log undo` |
| `album set-primary`, `album unhide` | `log undo`, unless the albums were hidden behind different ones. Then repeat `album set-primary` for each group |
| `album identify`, when the album was identified before | `log undo` |
| `storage ignore add`, `storage ignore remove` | `log undo` |
| `playlist create`, `playlist add` | `log undo` |
| `playlist remove`, for library tracks that stood next to each other | `log undo` |
| `playlist delete` | `log undo`, when all tracks are in the library and no other playlist in the folder had the same name. The line `note` names the reason otherwise. Otherwise create it in Roon; `before` in the [run log](data-formats.md#run-log) lists its tracks |
| Other uses of `playlist remove`, and `playlist replace-with-library` | Put the tracks back with `playlist add --at`, or in Roon when they are streamed. `before` in the [run log](data-formats.md#run-log) lists them with their positions |
| `album add-to-library` | Remove the album in Roon |
| `album merge`, `track clear-edits --field all`, and `album identify` for an album that was not identified | Restore a Roon backup, in Roon under Settings > Backups. This takes the whole library back to the day of the backup |

The run log is a text file named after the run, in the folder `runs` of the [data directory](configuration.md#data-directory). On
Windows, that is usually `%APPDATA%\roon-cli\roon-cli-data\runs`.

To keep a list of everything you changed, write it to a file that Excel can open:

```bash
roon-cli log export --out changes.csv --bom
```

## Use it in scripts

With `--json`, commands print [data for programs](data-formats.md) instead of text, and the [exit code](cli.md#exit-codes) says
whether the library may have changed.

The following example makes every album of an artist a favorite. It works in three steps: search, keep the albums whose artist is
exactly this one (because `--query` also finds the text in titles), and run a command for each id. When one album fails and nothing
was changed (exit code 1), it goes on with the next one; at any higher exit code it stops. Raise `--limit` when `total` in the output
is higher.

In PowerShell:

```powershell
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$found = roon-cli album list --query "Mira Sample" --limit 500 --json | ConvertFrom-Json
foreach ($album in $found.albums | Where-Object artist -ceq "Mira Sample") {
  roon-cli album favorite $album.albumId --on
  if ($LASTEXITCODE -gt 1) { throw "Stopped at album $($album.albumId) with exit code $LASTEXITCODE" }
}
```

On other systems, with [jq](https://jqlang.org) to read the JSON:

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

For many changes, a [plan file](data-formats.md#plan-files) with `batch run` is faster: it connects once, and checks all
actions before the first change.
