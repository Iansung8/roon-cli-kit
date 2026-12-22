# Command reference

This page describes every command. `roon-cli <command> --help` shows the same text in the terminal, and
`roon-cli <group> --help` lists the commands of a group. For complete tasks from start to finish, see
[Workflows](workflows.md). [Terms](concepts.md) explains words such as version, edition, zone and run.

The examples use a small made-up library, and the output shown is what the commands print for it.

## Ids and names

Commands refer to albums and tracks by id, because titles are often not unique. Look the id up with one command and
pass it to the next:

```bash
roon-cli album list --query "Harbor Lights"   # shows album ids
roon-cli album show 1101                      # shows the track ids of an album
roon-cli album play 1101 --output "Desk"
```

| What | How to name it | Where to find it |
|---|---|---|
| Album | id, such as `1101` | `album list`, `album show`, `playlist items` |
| Track | id, such as `2101` | `album show`, `playlist items` |
| Edition of a release | id, such as `50201` | `release editions`, `release search` |
| Playlist | name, folder path (`Moods/Evening`) or id | `playlist list` |
| Track in a playlist | position, starting at 1 | `playlist items` |
| Output | name or id | `output list` |
| Storage location | id | `storage list` |

Names have to match completely, including upper and lower case. Put names with spaces in quotes. Ids stay the same when
Roon restarts. An album gets a new id when it is merged into a new album or added from a streaming service; the
result of the command shows it.

## Changing things

Commands of the kind "changes" act when they are run, and report success after the Core shows the new state.
All of them take `--dry-run`, which prints the same details without changing anything:

```console
$ roon-cli album set-primary 1201 1202 --dry-run
[DRY RUN] Show album 1201 and hide 1202 behind it
  keep  1201  Paper Lanterns - Mira Sample  (2 tracks, FLAC 44.1/16)
  hide  1202  Paper Lanterns - Mira Sample  (2 tracks, MP3 320kbps)
$ roon-cli album set-primary 1201 1202
[DONE] Show album 1201 and hide 1202 behind it
  keep  1201  Paper Lanterns - Mira Sample  (2 tracks, FLAC 44.1/16)
  hide  1202  Paper Lanterns - Mira Sample  (2 tracks, MP3 320kbps)
  run 00000000-0000-4000-8000-000000000002
```

The word in brackets is the result:

| Result | Meaning | Exit code |
|---|---|---|
| `DONE` | The change is in place | `0` |
| `NOTHING TO DO` | The Core already was in the requested state | `0` |
| `QUEUED` | The Core accepted the request and works on it (`storage rescan` without `--wait`) | `0` |
| `DRY RUN` | This is what would change | `0` |
| `FAILED` | Nothing was changed; the line `error:` says why | `1` |
| `INCOMPLETE` | A part of the change is in place | `3` |
| `OUTCOME UNKNOWN` | The request was sent, but the Core did not confirm it | `3` |

`log list` also shows `UNFINISHED` for a change that is still running, or whose command ended before the result was known.
Look at the current state to see whether it went through.

`run` is the name of the [run log](data-formats.md#run-log), which keeps the previous state.
`log undo` takes it to [undo the change](workflows.md#undo-a-change).

## Exit codes

| Code | Meaning | What to do |
|---|---|---|
| `0` | Done, or nothing to do | Go on |
| `1` | Failed, and nothing was changed | Read the message, fix the cause, run it again |
| `2` | Wrong arguments, configuration or input file | Fix the call |
| `3` | The Core may have changed | Look at the current state, for example with `album show`, before you run anything again |

## Global options

| Option | Meaning |
|---|---|
| `--json` | Print JSON on stdout; messages go to stderr. See [Data formats](data-formats.md) |
| `--config <file>` | Configuration file. See [Configuration](configuration.md) for the default places |
| `--data-dir <folder>` | Where run logs and locks are kept |
| `--help` | Show help for a command or group |
| `--version` | Show the version |

<!-- commands:start -->

## All commands

| Command | What it does | Kind |
|---|---|---|
| [`core discover`](#core-discover) | Find Roon Cores on the network | reads |
| [`album list`](#album-list) | Search albums in the library | reads |
| [`album show`](#album-show) | Show everything about one album | reads |
| [`album find-in-folder`](#album-find-in-folder) | Find the albums that have files in a folder | reads |
| [`album merge`](#album-merge) | Join albums that Roon split up into one | changes |
| [`album identify`](#album-identify) | Match an album with a release in Roon's database | changes |
| [`album set-primary`](#album-set-primary) | Choose which version of an album is shown | changes |
| [`album unhide`](#album-unhide) | Show hidden versions as albums of their own again | changes |
| [`album favorite`](#album-favorite) | Add an album to the favorites, or remove it | changes |
| [`album add-to-library`](#album-add-to-library) | Add a streaming album to the library | changes |
| [`album play`](#album-play) | Play an album | playback |
| [`track rename`](#track-rename) | Change the title of a track | changes |
| [`track clear-edits`](#track-clear-edits) | Remove your edits from all tracks of an album | changes |
| [`track play`](#track-play) | Play one or more tracks | playback |
| [`release search`](#release-search) | Search Roon's release database | reads |
| [`release editions`](#release-editions) | Compare an album with the editions of a release | reads |
| [`playlist list`](#playlist-list) | List all playlists | reads |
| [`playlist items`](#playlist-items) | List the tracks of a playlist | reads |
| [`playlist create`](#playlist-create) | Create a playlist | changes |
| [`playlist add`](#playlist-add) | Add tracks to a playlist | changes |
| [`playlist remove`](#playlist-remove) | Remove tracks from a playlist | changes |
| [`playlist delete`](#playlist-delete) | Delete a playlist | changes |
| [`playlist replace-with-library`](#playlist-replace-with-library) | Swap streaming tracks for the same recordings in your library | changes |
| [`playlist play`](#playlist-play) | Play a playlist | playback |
| [`output list`](#output-list) | List audio outputs with their volume and what they play | reads |
| [`output volume`](#output-volume) | Set the volume of an output | playback |
| [`zone play`](#zone-play) | Play what is in the queue | playback |
| [`zone pause`](#zone-pause) | Pause playback | playback |
| [`zone resume`](#zone-resume) | Continue after a pause | playback |
| [`zone stop`](#zone-stop) | Stop playback | playback |
| [`zone next`](#zone-next) | Skip to the next track | playback |
| [`zone previous`](#zone-previous) | Go back to the previous track | playback |
| [`storage list`](#storage-list) | List watched folders with their last scan and ignore patterns | reads |
| [`storage rescan`](#storage-rescan) | Scan the watched folders for new and changed files | changes |
| [`storage ignore list`](#storage-ignore-list) | List the ignore patterns of a watched folder | reads |
| [`storage ignore add`](#storage-ignore-add) | Ignore files whose path contains a text | changes |
| [`storage ignore remove`](#storage-ignore-remove) | Stop ignoring a path | changes |
| [`backup status`](#backup-status) | Show when the last backup was made and where backups go | reads |
| [`backup create`](#backup-create) | Make a Roon backup now and wait until it is done | changes |
| [`library export`](#library-export) | Save a spreadsheet of the whole library | reads |
| [`history list`](#history-list) | List recently played tracks, newest first | reads |
| [`audit library`](#audit-library) | Read every album into a snapshot file | reads |
| [`audit duplicates`](#audit-duplicates) | Find split albums and duplicate copies in a snapshot | local files |
| [`audit plan`](#audit-plan) | Turn findings into a plan for "batch run" | local files |
| [`batch run`](#batch-run) | Run many changes from a plan file | changes |
| [`log list`](#log-list) | List the changes made with roon-cli, newest first | local files |
| [`log undo`](#log-undo) | Undo the changes of a run | changes |
| [`log export`](#log-export) | Write the changes made with roon-cli to a CSV file | local files |

## Core

Find your Roon Core.

### core discover

Find Roon Cores on the network.

```text
roon-cli core discover [options]
```

Prints the address and the broker id that the configuration needs. Works without a configuration file. Exits with 1 when no Core answers.

With `--save`, they are written to the configuration file: the one in use, or a new one in the configuration folder of your user account. Other settings in the file stay. When several Cores answer, nothing is saved; choose one with `--host`.

| Argument or option | Meaning |
|---|---|
| `--host <address>` | Ask this machine only, for example across a VPN or another subnet |
| `--wait <time>` | How long to collect answers, for example 10s (default 3s) |
| `--save` | Write the Core that was found to the configuration file |

```bash
# Ask all networks this machine is connected to
roon-cli core discover
# Set up roon-cli for the Core that is found
roon-cli core discover --save
# Ask one machine
roon-cli core discover --host 192.0.2.10
```

```console
$ roon-cli core discover
name       Music Server
host       192.0.2.10
version    2.76 (build 1736) production
broker id  00112233445566778899aabbccddeeff
```

With `--json`: `{ cores: [{ name, host, port, version, brokerId }], savedTo }`; `savedTo` is the path of the configuration file, or `null` when nothing was saved.

## Album

Find albums, join and identify them, choose versions, and play them. An album id comes from [`album list`](#album-list).

### album list

Search albums in the library.

```text
roon-cli album list [options]
```

This is where album ids come from. The source is "local" for files in your watched folders, or the name of a streaming service. All filters can be combined.

| Argument or option | Meaning |
|---|---|
| `--query <text>` | Text in the album title, artist or a track title, like the filter in Roon |
| `--unidentified` | Only albums that Roon has not identified |
| `--favorite` | Only favorites |
| `--limit <n>` | Number of albums to show (default 50). The first line tells how many there are in total |

```bash
# Find an album and its id
roon-cli album list --query "Harbor Lights"
# Albums that need identifying
roon-cli album list --unidentified --limit 500
```

```console
$ roon-cli album list --query "Harbor Lights"
2 albums
ALBUM ID  SOURCE  ALBUM
1101      local   Harbor Lights - The Example Trio
1102      local   Harbor Lights - The Example Trio
```

With `--json`: `{ total, albums: [{ albumId, title, artist, source, libraryAlbumId }] }`.

### album show

Show everything about one album.

```text
roon-cli album show <albumId>
```

Lists the format, the folders, other versions of the album, and every track with its position, length and track id. This is where track ids come from.

The position 2-01 is track 1 of disc 2. "(edited)" behind a title means that it was changed in Roon or with roon-cli.

| Argument or option | Meaning |
|---|---|
| `<albumId>` | Album id from [`album list`](#album-list) |

```bash
# Tracks, folders and versions of album 1101
roon-cli album show 1101
```

```console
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

With `--json`: an [album](data-formats.md#album).

### album find-in-folder

Find the albums that have files in a folder.

```text
roon-cli album find-in-folder <folder> [options]
```

Compares the text with the file paths as the Core sees them. Looking through the whole library takes minutes for thousands of albums; `--query` limits it to albums that match a search.

| Argument or option | Meaning |
|---|---|
| `<folder>` | Part of the folder path |
| `--query <text>` | Only look at albums that this search finds, as in [`album list`](#album-list) |

```bash
# Search the whole library
roon-cli album find-in-folder "Incoming/Harbor Lights"
# Only look at albums that match "Harbor"
roon-cli album find-in-folder "Incoming" --query "Harbor"
```

```console
$ roon-cli album find-in-folder "Harbor Lights"
ALBUM ID  TRACKS  ALBUM                             FOLDERS
1101      2       Harbor Lights - The Example Trio  /music/Harbor Lights/CD1
1102      2       Harbor Lights - The Example Trio  /music/Harbor Lights/CD2
```

With `--json`: `{ albums }`, a list of [albums](data-formats.md#album).

### album merge

Join albums that Roon split up into one.

```text
roon-cli album merge <albumId...> [options]
```

Moves the tracks of all given albums into a new album. With `--into` they move into an existing album instead, which keeps its id, its edits and the positions of its own tracks. Files on disk stay where they are.

`--numbering` decides the new positions. `keep` uses the current disc and track numbers and fails when two tracks would share a position. `append` continues after the last track of the `--into` album. `disc-per-album` turns every given album into a disc of its own, in the order given.

Only albums of local files can be merged. Going back needs a Roon backup.

| Argument or option | Meaning |
|---|---|
| `<albumId>` | Albums to join: at least two, or at least one with `--into` |
| `--into <albumId>` | Existing album that receives the tracks |
| `--numbering <keep\|append\|disc-per-album>` | How the tracks are numbered (default keep) |
| `--dry-run` | Show what would change without changing it |

```bash
# See the new track order first
roon-cli album merge 1101 1102 --dry-run
# Two discs that both start at track 1
roon-cli album merge 1101 1102 --numbering disc-per-album
# Add the tracks of 1102 at the end of 1101
roon-cli album merge 1102 --into 1101 --numbering append
```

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

With `--json`: an [execution record](data-formats.md#execution-record).

### album identify

Match an album with a release in Roon's database.

```text
roon-cli album identify <albumId> [options]
```

The album gets the titles, credits and artwork of the release. Every file has to be paired with a track of the edition; otherwise nothing is changed.

Without `--edition`, the command searches by title and artist, compares up to 8 releases and goes ahead when exactly one edition fits all tracks. Otherwise it fails and lists the candidates, so you can choose one with `--edition`.

Going back to an earlier edition works with the same command. An album that was never identified only returns to that state by restoring a Roon backup.

| Argument or option | Meaning |
|---|---|
| `<albumId>` | Album id from [`album list`](#album-list) |
| `--edition <editionId>` | Edition to use, from [`release editions`](#release-editions) or [`release search`](#release-search) |
| `--by-title` | Pair files with release tracks by title and length. The default is by disc and track number |
| `--dry-run` | Show what would change without changing it |

```bash
# See how the files are paired with the release
roon-cli album identify 1202 --edition 50201 --dry-run
# Apply this edition
roon-cli album identify 1202 --edition 50201
```

```console
$ roon-cli album identify 1202 --edition 50201 --dry-run
[DRY RUN] Identify album 1202 as edition 50201
  Paper Lanterns - Mira Sample
  1-01  Kite String -> Kite String  (position_title)
  1-02  Paper Lanterns -> Paper Lanterns  (position_title)
  note: The album was not fully identified before. Only restoring a Roon backup brings that state back.
```

With `--json`: an [execution record](data-formats.md#execution-record).

### album set-primary

Choose which version of an album is shown.

```text
roon-cli album set-primary <keepId> <otherId...> [options]
```

Roon shows the first album and hides the others behind it. They stay in the library and appear under "Versions" of the album. [`album unhide`](#album-unhide) shows them as albums again.

| Argument or option | Meaning |
|---|---|
| `<keepId>` | Album that stays visible |
| `<otherId>` | Albums to hide behind it |
| `--dry-run` | Show what would change without changing it |

```bash
# Show 1201 and hide 1202 behind it
roon-cli album set-primary 1201 1202
```

```console
$ roon-cli album set-primary 1201 1202
[DONE] Show album 1201 and hide 1202 behind it
  keep  1201  Paper Lanterns - Mira Sample  (2 tracks, FLAC 44.1/16)
  hide  1202  Paper Lanterns - Mira Sample  (2 tracks, MP3 320kbps)
  run 00000000-0000-4000-8000-000000000001
```

With `--json`: an [execution record](data-formats.md#execution-record).

### album unhide

Show hidden versions as albums of their own again.

```text
roon-cli album unhide <albumId...> [options]
```

[`album show`](#album-show) of the visible album lists its hidden versions with their ids.

| Argument or option | Meaning |
|---|---|
| `<albumId>` | Hidden albums to show |
| `--dry-run` | Show what would change without changing it |

```bash
# Undo "album set-primary 1201 1202"
roon-cli album unhide 1202
```

```console
$ roon-cli album set-primary 1201 1202
[DONE] Show album 1201 and hide 1202 behind it
  keep  1201  Paper Lanterns - Mira Sample  (2 tracks, FLAC 44.1/16)
  hide  1202  Paper Lanterns - Mira Sample  (2 tracks, MP3 320kbps)
  run 00000000-0000-4000-8000-000000000001
$ roon-cli album unhide 1202
[DONE] Show 1 hidden version again
  1202  Paper Lanterns - Mira Sample  (hidden behind 1201)
  run 00000000-0000-4000-8000-000000000002
```

With `--json`: an [execution record](data-formats.md#execution-record).

### album favorite

Add an album to the favorites, or remove it.

```text
roon-cli album favorite <albumId> (--on | --off) [--dry-run]
```

Favorites belong to a profile. On a Core with several profiles, set core.profileId in the configuration.

| Argument or option | Meaning |
|---|---|
| `<albumId>` | Album id from [`album list`](#album-list) |
| `--on` | Make it a favorite |
| `--off` | Remove it from the favorites |
| `--dry-run` | Show what would change without changing it |

```bash
# Make album 1101 a favorite
roon-cli album favorite 1101 --on
```

```console
$ roon-cli album favorite 1101 --on
[DONE] Add album 1101 to the favorites
  Harbor Lights
  run 00000000-0000-4000-8000-000000000001
```

With `--json`: an [execution record](data-formats.md#execution-record).

### album add-to-library

Add a streaming album to the library.

```text
roon-cli album add-to-library <albumId> [options]
```

The album gets a new id when it is added; the result shows it as libraryAlbumId. Removing it again is done in Roon.

| Argument or option | Meaning |
|---|---|
| `<albumId>` | Id of the streaming album, for example from [`playlist items`](#playlist-items) |
| `--dry-run` | Show what would change without changing it |

```bash
# Add album 3001
roon-cli album add-to-library 3001
```

```console
$ roon-cli album add-to-library 3001
[DONE] Add album 3001 to the library
  Glass Harbor - Mira Sample
  result: album 9003
  note: To remove the album from the library again, use Roon.
  run 00000000-0000-4000-8000-000000000001
```

With `--json`: an [execution record](data-formats.md#execution-record).

### album play

Play an album.

```text
roon-cli album play <albumId> --output <name> [options]
```

Replaces the current queue. When the output is grouped, the whole group plays, and `--volume` changes the named output. If the volume cannot be confirmed, nothing is played.

| Argument or option | Meaning |
|---|---|
| `<albumId>` | Library album from [`album list`](#album-list) |
| `--output <name>` | Output name or id from [`output list`](#output-list) (required) |
| `--volume <level>` | Set the volume of the output first |
| `--shuffle` | Play in random order |

```bash
# From the first track
roon-cli album play 1101 --output "Desk"
```

```console
$ roon-cli album play 1101 --output "Desk"
[DONE] play Harbor Lights
OUTPUT  STATE    VOLUME             GROUP   NOW PLAYING
Desk    playing  -20 dB (-80 to 0)  single  Low Tide
```

With `--json`: a [playback result](data-formats.md#playback-result).

## Track

Change titles and play single tracks. A track id comes from [`album show`](#album-show).

### track rename

Change the title of a track.

```text
roon-cli track rename <trackId> (<title> | --original) [--dry-run]
```

The new title is an edit in Roon; the file and its tags stay as they are. `--original` removes the edit. To change many titles at once, put them into a plan file and use [`batch run`](#batch-run).

| Argument or option | Meaning |
|---|---|
| `<trackId>` | Track id from [`album show`](#album-show) |
| `<title>` | New title. Leave it out with `--original` |
| `--original` | Remove your edit and show the original title again |
| `--dry-run` | Show what would change without changing it |

```bash
# Set a title
roon-cli track rename 2101 "Low Tide"
# Go back to the original title
roon-cli track rename 2101 --original
```

```console
$ roon-cli track rename 2101 "Low Tide (Demo)"
[DONE] Rename 1 track
  Low Tide -> Low Tide (Demo)  (track 2101)
  run 00000000-0000-4000-8000-000000000001
```

With `--json`: an [execution record](data-formats.md#execution-record).

### track clear-edits

Remove your edits from all tracks of an album.

```text
roon-cli track clear-edits <albumId> [options]
```

`--field title` removes title edits. `--field all` removes every metadata edit, such as credits, and can only be undone by restoring a Roon backup. The identification of the album and the positions set by a merge are kept.

| Argument or option | Meaning |
|---|---|
| `<albumId>` | Album id from [`album list`](#album-list) |
| `--field <title\|all>` | What to remove (default title) |
| `--dry-run` | Show what would change without changing it |

```bash
# Show the original titles of album 1101 again
roon-cli track clear-edits 1101
```

```console
$ roon-cli track rename 2101 "Low Tide (Demo)"
[DONE] Rename 1 track
  Low Tide -> Low Tide (Demo)  (track 2101)
  run 00000000-0000-4000-8000-000000000001
$ roon-cli track clear-edits 1101
[DONE] Remove title edits from album 1101
  Harbor Lights
  Low Tide (Demo)  (track 2101, edited: Title)
  run 00000000-0000-4000-8000-000000000002
```

With `--json`: an [execution record](data-formats.md#execution-record).

### track play

Play one or more tracks.

```text
roon-cli track play <trackId...> --output <name> [options]
```

Replaces the current queue. When the output is grouped, the whole group plays, and `--volume` changes the named output. If the volume cannot be confirmed, nothing is played.

| Argument or option | Meaning |
|---|---|
| `<trackId>` | Library tracks from [`album show`](#album-show), in playing order |
| `--output <name>` | Output name or id from [`output list`](#output-list) (required) |
| `--volume <level>` | Set the volume of the output first |
| `--shuffle` | Play in random order |

```bash
# Two tracks, one after the other
roon-cli track play 2101 2111 --output "Desk"
```

```console
$ roon-cli track play 2101 2111 --output "Desk"
[DONE] play Low Tide and 1 more
OUTPUT  STATE    VOLUME             GROUP   NOW PLAYING
Desk    playing  -20 dB (-80 to 0)  single  Low Tide
```

With `--json`: a [playback result](data-formats.md#playback-result).

## Release

Look up releases in Roon's own database, to identify albums with them.

### release search

Search Roon's release database.

```text
roon-cli release search <title> [options]
```

Finds releases whether or not you own them. Use the id with [`release editions`](#release-editions) or [`album identify`](#album-identify) when an album has the wrong title and the automatic search misses.

| Argument or option | Meaning |
|---|---|
| `<title>` | Album title |
| `--artist <name>` | Only releases by this artist |

```bash
# Find the edition id of a release
roon-cli release search "Paper Lanterns" --artist "Mira Sample"
```

```console
$ roon-cli release search "Paper Lanterns" --artist "Mira Sample"
EDITION ID  RELEASE
50201       Paper Lanterns - Mira Sample
```

With `--json`: `{ releases: [{ editionId, title, artist }] }`.

### release editions

Compare an album with the editions of a release.

```text
roon-cli release editions <albumId> [options]
```

Searches by the title and artist of the album, and shows for every edition how many of your files it can pair and which ones it cannot. The best match comes first. Looking up a release takes the Core about a second, so this can take several.

An edition fits completely when all files are paired and the edition has as many tracks as you have files. The confidence is Roon's own rating of the match.

| Argument or option | Meaning |
|---|---|
| `<albumId>` | Album id from [`album list`](#album-list) |
| `--edition <editionId>` | Start from this release, for example from [`release search`](#release-search) |
| `--by-title` | Pair files with release tracks by title and length. The default is by disc and track number |

```bash
# Which edition fits album 1202?
roon-cli release editions 1202
# Compare with a release you looked up yourself
roon-cli release editions 1202 --edition 50201
```

```console
$ roon-cli release editions 1202
50201  Paper Lanterns  2/2 files paired, edition has 2 tracks, confidence 100
```

With `--json`: `{ albumId, editions: [{ editionId, title, confidence, trackCount, matched, complete, pairs: [{ trackId, title, metadataTrackId, releaseTitle, basis, reason }] }] }`. `complete` is `true` when all your files were paired; the edition can still have more tracks, see `trackCount`. A pair has `basis` when the file was paired and `reason` when not.

## Playlist

Create, change and play playlists. A playlist is named by its name, its folder path or its id.

### playlist list

List all playlists.

```text
roon-cli playlist list
```

Shows the id, kind, number of tracks and folder path. Playlists of the kind "roon" were created in Roon and can be changed. Those synced from a streaming service can only be read and played.

```bash
# Playlists in all folders
roon-cli playlist list
```

```console
$ roon-cli playlist list
PLAYLIST ID                           KIND  TRACKS  PLAYLIST
28010000000000000000000000000000000a  roon  3       Moods/Evening
```

With `--json`: `{ playlists }`, a list of [playlists](data-formats.md#playlist).

### playlist items

List the tracks of a playlist.

```text
roon-cli playlist items <playlist>
```

The columns are position, track id, album id, source and title. "library" as the source means that the track is in your library; a service name means that it is streamed. "qobuz, in library" is streamed although your library has the same recording.

| Argument or option | Meaning |
|---|---|
| `<playlist>` | Name, folder path such as "Moods/Evening", or id |

```bash
# By name
roon-cli playlist items "Evening"
# By folder path, when two playlists have the same name
roon-cli playlist items "Moods/Evening"
```

```console
$ roon-cli playlist items "Evening"
Moods/Evening (3 tracks)
POSITION  TRACK ID  ALBUM ID  SOURCE             TITLE
1         2101      1101      library            Low Tide (Harbor Lights)
2         2202      1201      library            Paper Lanterns (Paper Lanterns)
3         2311      1302      qobuz, in library  Part One (Signals)
```

With `--json`: `{ playlist, items }`: the [playlist](data-formats.md#playlist) and its [entries](data-formats.md#playlist-entry).

### playlist create

Create a playlist.

```text
roon-cli playlist create <name> [<trackId...>] [options]
```

Takes library tracks, in the order given; the same track may appear several times. Without tracks the playlist is empty. Fails when the folder already has a playlist of that name.

| Argument or option | Meaning |
|---|---|
| `<name>` | Name of the new playlist |
| `<trackId>` | Tracks, by id from [`album show`](#album-show) |
| `--folder <path>` | Existing playlist folder, for example "Moods" or "Moods/Late". New folders are created in Roon |
| `--description <text>` | Description shown in Roon |
| `--dry-run` | Show what would change without changing it |

```bash
# A playlist with three tracks
roon-cli playlist create "Evening" 2101 2102 2111
# An empty playlist in a folder
roon-cli playlist create "Evening" --folder "Moods"
```

```console
$ roon-cli playlist create "Evening" 2101 2102 2111
[DONE] Create playlist "Evening" with 3 tracks
  1. Low Tide  (track 2101)
  2. Breakwater  (track 2102)
  3. Foghorn  (track 2111)
  result: playlist aa01
  run 00000000-0000-4000-8000-000000000001
```

With `--json`: an [execution record](data-formats.md#execution-record).

### playlist add

Add tracks to a playlist.

```text
roon-cli playlist add <playlist> <trackId...> [options]
```

The tracks go to the end, or to the position given by `--at`. Later tracks move down.

| Argument or option | Meaning |
|---|---|
| `<playlist>` | Name, folder path such as "Moods/Evening", or id |
| `<trackId>` | Library tracks, by id from [`album show`](#album-show) |
| `--at <position>` | Position of the first new track, starting at 1 |
| `--dry-run` | Show what would change without changing it |

```bash
# Add a track at the end
roon-cli playlist add "Evening" 2112
# Add it as the first track
roon-cli playlist add "Evening" 2112 --at 1
```

```console
$ roon-cli playlist add "Evening" 2112
[DONE] Add 1 track to "Moods/Evening"
  4. Night Ferry  (track 2112)
  run 00000000-0000-4000-8000-000000000001
```

With `--json`: an [execution record](data-formats.md#execution-record).

### playlist remove

Remove tracks from a playlist.

```text
roon-cli playlist remove <playlist> <position...> [options]
```

Takes positions, because the same track can appear several times. All positions refer to the playlist as [`playlist items`](#playlist-items) shows it now, so several can be removed in one call.

| Argument or option | Meaning |
|---|---|
| `<playlist>` | Name, folder path such as "Moods/Evening", or id |
| `<position>` | Positions from [`playlist items`](#playlist-items), starting at 1 |
| `--dry-run` | Show what would change without changing it |

```bash
# Remove the third track
roon-cli playlist remove "Evening" 3
# See which three tracks these are
roon-cli playlist remove "Evening" 1 4 5 --dry-run
```

```console
$ roon-cli playlist remove "Evening" 1 3 --dry-run
[DRY RUN] Remove 2 tracks from "Moods/Evening"
  1. Low Tide  (track 2101)
  3. Part One  (track 2311)
```

With `--json`: an [execution record](data-formats.md#execution-record).

### playlist delete

Delete a playlist.

```text
roon-cli playlist delete <playlist> [options]
```

[`log undo`](#log-undo) creates it again when all its tracks are in the library. The run log keeps the complete list in any case.

| Argument or option | Meaning |
|---|---|
| `<playlist>` | Name, folder path such as "Moods/Evening", or id |
| `--dry-run` | Show what would change without changing it |

```bash
# Delete the playlist; its tracks stay in the library
roon-cli playlist delete "Evening"
```

```console
$ roon-cli playlist delete "Evening"
[DONE] Delete "Moods/Evening"
  1. Low Tide  (track 2101)
  2. Paper Lanterns  (track 2202)
  3. Part One  (track 2311)
  note: The playlist has entries that roon-cli cannot add again. The run log keeps the complete list.
  run 00000000-0000-4000-8000-000000000001
```

With `--json`: an [execution record](data-formats.md#execution-record).

### playlist replace-with-library

Swap streaming tracks for the same recordings in your library.

```text
roon-cli playlist replace-with-library <playlist> [options]
```

Useful after you bought albums that a playlist streams. Finds the matching tracks itself, keeps the order, and leaves entries alone that the library does not have. An old entry is removed once its replacement is in place.

| Argument or option | Meaning |
|---|---|
| `<playlist>` | Name, folder path such as "Moods/Evening", or id |
| `--dry-run` | Show what would change without changing it |

```bash
# See which entries would be swapped
roon-cli playlist replace-with-library "Evening" --dry-run
# Swap them
roon-cli playlist replace-with-library "Evening"
```

```console
$ roon-cli playlist replace-with-library "Evening" --dry-run
[DRY RUN] Replace streaming tracks in "Moods/Evening"
  3. Part One -> Part One / Signals  (track 2301)
```

With `--json`: an [execution record](data-formats.md#execution-record).

### playlist play

Play a playlist.

```text
roon-cli playlist play <playlist> --output <name> [options]
```

Replaces the current queue. When the output is grouped, the whole group plays, and `--volume` changes the named output. If the volume cannot be confirmed, nothing is played.

| Argument or option | Meaning |
|---|---|
| `<playlist>` | Name, folder path such as "Moods/Evening", or id |
| `--output <name>` | Output name or id from [`output list`](#output-list) (required) |
| `--volume <level>` | Set the volume of the output first |
| `--shuffle` | Play in random order |
| `--from <n\|title>` | Start at this position, or at the track with this title |

```bash
# From the first track
roon-cli playlist play "Evening" --output "Desk"
# Set the volume to -30 dB, then start at track 5
roon-cli playlist play "Evening" --output "Desk" --from 5 --volume -30
```

```console
$ roon-cli playlist play "Evening" --output "Desk" --from 2 --volume -30
[DONE] volume -30
[DONE] play Evening
OUTPUT  STATE    VOLUME             GROUP   NOW PLAYING
Desk    playing  -30 dB (-80 to 0)  single  Paper Lanterns
```

With `--json`: a [playback result](data-formats.md#playback-result).

## Output

List audio outputs and set their volume. Every playback command names its output with `--output`.

### output list

List audio outputs with their volume and what they play.

```text
roon-cli output list
```

An output is one audio device in Roon. Outputs that are grouped in Roon share one zone and play together; the group column then shows how many others there are.

```bash
# Shows the names that --output takes
roon-cli output list
```

```console
$ roon-cli output list
OUTPUT   STATE    VOLUME             GROUP   NOW PLAYING
Desk     stopped  -20 dB (-80 to 0)  single  -
Kitchen  playing  25 (0 to 100)      single  Kite String
```

With `--json`: `{ outputs }`, a list of [outputs](data-formats.md#output).

### output volume

Set the volume of an output.

```text
roon-cli output volume <level> --output <name>
```

Every output has its own scale, which [`output list`](#output-list) shows with its limits: dB, where 0 is loudest, or plain numbers such as 0 to 100.

| Argument or option | Meaning |
|---|---|
| `<level>` | New volume on the scale of the output |
| `--output <name>` | Output name or id from [`output list`](#output-list) (required) |

```bash
# An output that uses dB
roon-cli output volume -30 --output "Desk"
# An output that uses 0 to 100
roon-cli output volume 25 --output "Kitchen"
```

```console
$ roon-cli output volume -30 --output "Desk"
[DONE] volume -30
OUTPUT  STATE    VOLUME             GROUP   NOW PLAYING
Desk    stopped  -30 dB (-80 to 0)  single  -
```

With `--json`: a [playback result](data-formats.md#playback-result).

## Zone

Control what is playing. The command goes to the zone of the output, so grouped outputs follow together.

### zone play

Play what is in the queue.

```text
roon-cli zone play --output <name>
```

| Argument or option | Meaning |
|---|---|
| `--output <name>` | Output name or id from [`output list`](#output-list) (required) |

```bash
# Play what is in the queue
roon-cli zone play --output "Desk"
```

With `--json`: a [playback result](data-formats.md#playback-result).

### zone pause

Pause playback.

```text
roon-cli zone pause --output <name>
```

| Argument or option | Meaning |
|---|---|
| `--output <name>` | Output name or id from [`output list`](#output-list) (required) |

```bash
# Pause playback
roon-cli zone pause --output "Desk"
```

```console
$ roon-cli zone pause --output "Kitchen"
[DONE] zone pause
OUTPUT   STATE   VOLUME         GROUP   NOW PLAYING
Kitchen  paused  25 (0 to 100)  single  Kite String
```

With `--json`: a [playback result](data-formats.md#playback-result).

### zone resume

Continue after a pause.

```text
roon-cli zone resume --output <name>
```

| Argument or option | Meaning |
|---|---|
| `--output <name>` | Output name or id from [`output list`](#output-list) (required) |

```bash
# Continue after a pause
roon-cli zone resume --output "Desk"
```

With `--json`: a [playback result](data-formats.md#playback-result).

### zone stop

Stop playback.

```text
roon-cli zone stop --output <name>
```

| Argument or option | Meaning |
|---|---|
| `--output <name>` | Output name or id from [`output list`](#output-list) (required) |

```bash
# Stop playback
roon-cli zone stop --output "Desk"
```

With `--json`: a [playback result](data-formats.md#playback-result).

### zone next

Skip to the next track.

```text
roon-cli zone next --output <name>
```

| Argument or option | Meaning |
|---|---|
| `--output <name>` | Output name or id from [`output list`](#output-list) (required) |

```bash
# Skip to the next track
roon-cli zone next --output "Desk"
```

With `--json`: a [playback result](data-formats.md#playback-result).

### zone previous

Go back to the previous track.

```text
roon-cli zone previous --output <name>
```

Roon may restart the current track instead. The command then exits with 3, because the track did not change.

| Argument or option | Meaning |
|---|---|
| `--output <name>` | Output name or id from [`output list`](#output-list) (required) |

```bash
# Go back to the previous track
roon-cli zone previous --output "Desk"
```

With `--json`: a [playback result](data-formats.md#playback-result).

## Storage

Watched folders of the Core: scan them and choose what to ignore.

### storage list

List watched folders with their last scan and ignore patterns.

```text
roon-cli storage list
```

```bash
# Shows the location ids that --location takes
roon-cli storage list
```

```console
$ roon-cli storage list
ffeeddccbbaa99887766554433221100  music  online
    last scan 2026-01-01 00:00, 10 music files
    ignores "/."
```

With `--json`: `{ locations: [{ locationId, name, enabled, online, lastScanAt, musicFiles, ignorePatterns }] }`.

### storage rescan

Scan the watched folders for new and changed files.

```text
roon-cli storage rescan [options]
```

Starts the scan and returns. With `--wait` the command ends when every folder has finished, so the new files are in the library.

| Argument or option | Meaning |
|---|---|
| `--wait` | Wait until the scan is done |
| `--timeout <time>` | With `--wait`, stop waiting after this time (default 30m) |
| `--dry-run` | Show what would change without changing it |

```bash
# Scan, and continue when new files are in the library
roon-cli storage rescan --wait
```

```console
$ roon-cli storage rescan --wait
[DONE] Scan 1 storage location
  music
  run 00000000-0000-4000-8000-000000000001
```

With `--json`: an [execution record](data-formats.md#execution-record).

### storage ignore list

List the ignore patterns of a watched folder.

```text
roon-cli storage ignore list [options]
```

| Argument or option | Meaning |
|---|---|
| `--location <id>` | Storage location from [`storage list`](#storage-list). Only needed when several are enabled |

```bash
# One pattern per line
roon-cli storage ignore list
```

```console
$ roon-cli storage ignore list
/.
```

With `--json`: `{ locationId, ignorePatterns: [text] }`.

### storage ignore add

Ignore files whose path contains a text.

```text
roon-cli storage ignore add <pattern> [options]
```

Roon looks for the pattern anywhere in the path, as plain text. "/Incoming/" matches every folder with that name, and "/." matches every file and folder whose name starts with a dot.

Files that match leave the library at the next scan. The files themselves stay on disk.

| Argument or option | Meaning |
|---|---|
| `<pattern>` | Part of a path as the Core sees it |
| `--location <id>` | Storage location from [`storage list`](#storage-list). Only needed when several are enabled |
| `--dry-run` | Show what would change without changing it |

```bash
# Leave out every folder named Incoming
roon-cli storage ignore add "/Incoming/"
```

```console
$ roon-cli storage ignore add "/Incoming/"
[DONE] Ignore "/Incoming/"
  patterns before: "/."
  note: Files below a matching path leave the library at the next scan.
  run 00000000-0000-4000-8000-000000000001
```

With `--json`: an [execution record](data-formats.md#execution-record).

### storage ignore remove

Stop ignoring a path.

```text
roon-cli storage ignore remove <pattern> [options]
```

The pattern has to be written exactly as [`storage ignore list`](#storage-ignore-list) shows it.

The files come back into the library at the next scan.

| Argument or option | Meaning |
|---|---|
| `<pattern>` | Part of a path as the Core sees it |
| `--location <id>` | Storage location from [`storage list`](#storage-list). Only needed when several are enabled |
| `--dry-run` | Show what would change without changing it |

```bash
# Scan the folders named Incoming again
roon-cli storage ignore remove "/Incoming/"
```

```console
$ roon-cli storage ignore add "/Incoming/"
[DONE] Ignore "/Incoming/"
  patterns before: "/."
  note: Files below a matching path leave the library at the next scan.
  run 00000000-0000-4000-8000-000000000001
$ roon-cli storage ignore remove "/Incoming/"
[DONE] Stop ignoring "/Incoming/"
  patterns before: "/." "/Incoming/"
  run 00000000-0000-4000-8000-000000000002
```

With `--json`: an [execution record](data-formats.md#execution-record).

## Backup

Roon's own backups.

### backup status

Show when the last backup was made and where backups go.

```text
roon-cli backup status
```

```bash
# Last successful backup, last failure, and destinations
roon-cli backup status
```

```console
$ roon-cli backup status
Last successful backup: 2026-01-01 10:00
Destination: /backup, every 24 h, keeps 5
```

With `--json`: `{ lastSuccessAt, lastFailureAt, running: { stage, percent }, destinations: [{ path, intervalHours, kept }] }`; `running` is `null` when no backup is running.

### backup create

Make a Roon backup now and wait until it is done.

```text
roon-cli backup create [options]
```

The backup goes to the first scheduled backup destination in Roon, so one has to be set up under Settings > Backups.

It takes several minutes. Roon disconnects all its clients, including the app on your phone, until the backup is done.

Exit code 0 means that the backup succeeded, so "backup create && ..." runs the next command only then.

| Argument or option | Meaning |
|---|---|
| `--timeout <time>` | Stop waiting after this time (default 15m). The backup itself goes on |
| `--dry-run` | Show what would change without changing it |

```bash
# Back up and wait
roon-cli backup create
```

```console
$ roon-cli backup create
[DONE] Create a backup
  run 00000000-0000-4000-8000-000000000001
```

With `--json`: an [execution record](data-formats.md#execution-record).

## Library

Export the library.

### library export

Save a spreadsheet of the whole library.

```text
roon-cli library export --out <file.xlsx>
```

This is the Excel file that Roon's own export creates. An existing file is replaced.

| Argument or option | Meaning |
|---|---|
| `--out <file.xlsx>` | File to write (required) |

```bash
# Write library.xlsx to the current folder
roon-cli library export --out library.xlsx
```

With `--json`: `{ file, bytes, format }`.

## History

What was played.

### history list

List recently played tracks, newest first.

```text
roon-cli history list [options]
```

The second column is how much of the track was played.

| Argument or option | Meaning |
|---|---|
| `--limit <n>` | Number of plays (default 50) |

```bash
# The last 200 plays
roon-cli history list --limit 200
```

```console
$ roon-cli history list --limit 200
PLAYED            HEARD  TRACK
2026-01-01 11:00  100%   Low Tide - The Example Trio
```

With `--json`: one line per play: `{ playedAt, title, artist, album, completionPercent, trackId }`.

## Audit

Find split albums and duplicates in the whole library. Each step reads the file of the one before: snapshot, findings, plan.

### audit library

Read every album into a snapshot file.

```text
roon-cli audit library --out <file.jsonl> [options]
```

The snapshot holds tracks, folders, formats and versions of all albums, one JSON document per line. [`audit duplicates`](#audit-duplicates) works on this file.

It takes several minutes for thousands of albums. After an interruption, the same command continues where it stopped. Albums that were already read are not read again, so use a new file when the library has changed.

| Argument or option | Meaning |
|---|---|
| `--out <file.jsonl>` | File to write (required) |
| `--limit <n>` | Read at most this many albums now |

```bash
# Read the whole library, or continue an interrupted snapshot
roon-cli audit library --out snapshot.jsonl
```

```console
$ roon-cli audit library --out new.jsonl
6 albums in new.jsonl.
```

With `--json`: `{ file, albums, errors, complete, resumed }`.

### audit duplicates

Find split albums and duplicate copies in a snapshot.

```text
roon-cli audit duplicates --snapshot <file.jsonl> --out <file.jsonl>
```

Sorts what it finds into four kinds. `merge_safe`: parts of one album whose track numbers complete each other. `merge_partial`: the same, with gaps in the numbering. `hide_safe`: a copy whose tracks are all in another version that sounds at least as good. `review`: looks related, but needs a decision; `reasonCodes` says why.

`versions.preferFolders` and `versions.avoidFolders` in the configuration decide which copy stays.

| Argument or option | Meaning |
|---|---|
| `--snapshot <file.jsonl>` | File from [`audit library`](#audit-library) (required) |
| `--out <file.jsonl>` | File to write (required) |

```bash
# Compare all albums of the snapshot
roon-cli audit duplicates --snapshot snapshot.jsonl --out findings.jsonl
```

```console
$ roon-cli audit duplicates --snapshot snapshot.jsonl --out findings.jsonl
6 albums compared, findings in findings.jsonl
merge_safe     1
merge_partial  0
hide_safe      1
review         1
```

With `--json`: `{ file, albums, counts: { merge_safe, merge_partial, hide_safe, review } }`. The file has one [finding](data-formats.md#findings) per line.

### audit plan

Turn findings into a plan for "batch run".

```text
roon-cli audit plan --findings <file.jsonl> --kinds <kind,...> --out <plan.json>
```

Merges become album.merge actions, copies become album.setPrimary actions. Edit the plan before running it if you want to leave something out.

| Argument or option | Meaning |
|---|---|
| `--findings <file.jsonl>` | File from [`audit duplicates`](#audit-duplicates) (required) |
| `--kinds <kind,...>` | What to put into the plan, separated by commas: hide_safe, merge_safe, merge_partial (required) |
| `--out <plan.json>` | File to write (required) |

```bash
# Hide the copies, leave split albums alone
roon-cli audit plan --findings findings.jsonl --kinds hide_safe --out plan.json
```

```console
$ roon-cli audit duplicates --snapshot snapshot.jsonl --out findings.jsonl
6 albums compared, findings in findings.jsonl
merge_safe     1
merge_partial  0
hide_safe      1
review         1
$ roon-cli audit plan --findings findings.jsonl --kinds hide_safe --out plan.json
1 action in plan.json. See what they do with: roon-cli batch run --input plan.json --dry-run
```

With `--json`: `{ file, planId, actions }`.

## Batch

Run many changes from one file.

### batch run

Run many changes from a plan file.

```text
roon-cli batch run --input <file|-> [options]
```

Checks all actions of the plan first. If one of them cannot run, nothing is changed. Then the actions run in order, and the first one that fails or whose outcome is unknown stops the rest.

[`audit plan`](#audit-plan) writes such files, and you can write them yourself: see [plan files](data-formats.md#plan-files). A plan is JSON, for example:

`{"schemaVersion":1,"actions":[{"type":"track.rename","items":[{"trackId":"2101","title":"Renamed"}]}]}`

To get the action for another change to the library or a playlist, run its command with `--dry-run `--json`` and copy `action` from the output into `actions`.

| Argument or option | Meaning |
|---|---|
| `--input <file\|->` | Plan file, or - to read it from stdin (required) |
| `--dry-run` | Show what would change without changing it |

```bash
# See what every action would change
roon-cli batch run --input plan.json --dry-run
# Run them
roon-cli batch run --input plan.json
```

```console
$ roon-cli batch run --input rename.json --dry-run
[DRY RUN] Rename 2 tracks
  Low Tide -> Low Tide (Demo)  (track 2101)
  Breakwater -> Breakwater (Demo)  (track 2102)
```

With `--json`: one [execution record](data-formats.md#execution-record) per line, for every action that was reached.

## Log

See, export and undo what roon-cli has changed.

### log list

List the changes made with roon-cli, newest first.

```text
roon-cli log list [options]
```

Reads the run logs in the data directory of this machine. Each line has the time, the result, what was changed, and the run that [`log undo`](#log-undo) takes.

| Argument or option | Meaning |
|---|---|
| `--limit <n>` | Number of changes (default 20) |

```bash
# The last 20 changes
roon-cli log list
```

```console
$ roon-cli track rename 2101 "Low Tide (Demo)"
[DONE] Rename 1 track
  Low Tide -> Low Tide (Demo)  (track 2101)
  run 00000000-0000-4000-8000-000000000001
$ roon-cli log list
TIME              RESULT  CHANGE          RUN
2026-01-01 12:00  DONE    Rename 1 track  00000000-0000-4000-8000-000000000001
```

With `--json`: one [execution record](data-formats.md#execution-record) per line.

### log undo

Undo the changes of a run.

```text
roon-cli log undo <run> [options]
```

Restores the state that the run log recorded before the change. If the run contains a change that cannot be undone, the command changes nothing and names it. [Undo a change](workflows.md#undo-a-change) lists what can be undone, and what to do about the rest.

What was changed again since the run is left alone: the command then stops with `state_changed` before it changes anything. If something else changes a target while a run with several changes is being undone, it stops there with exit code 3, and the steps before stay undone.

| Argument or option | Meaning |
|---|---|
| `<run>` | Run from [`log list`](#log-list), or from the output of the command that made the change |
| `--dry-run` | Show what would change without changing it |

```bash
# See what would be restored
roon-cli log undo 00000000-0000-4000-8000-000000000001 --dry-run
# Restore it
roon-cli log undo 00000000-0000-4000-8000-000000000001
```

```console
$ roon-cli track rename 2101 "Low Tide (Demo)"
[DONE] Rename 1 track
  Low Tide -> Low Tide (Demo)  (track 2101)
  run 00000000-0000-4000-8000-000000000001
$ roon-cli log undo 00000000-0000-4000-8000-000000000001
[DONE] Rename 1 track
  Low Tide (Demo) -> (original title)  (track 2101)
  run 00000000-0000-4000-8000-000000000002
```

With `--json`: one [execution record](data-formats.md#execution-record) per line.

### log export

Write the changes made with roon-cli to a CSV file.

```text
roon-cli log export --out <file.csv> [options]
```

One row per change, with its time, target and result. Reads the run logs in the data directory of this machine.

| Argument or option | Meaning |
|---|---|
| `--out <file.csv>` | File to write (required) |
| `--bom` | Write a byte order mark, which Excel needs to detect UTF-8 |

```bash
# A file that Excel opens with the right characters
roon-cli log export --out changes.csv --bom
```

```console
$ roon-cli track rename 2101 "Low Tide (Demo)"
[DONE] Rename 1 track
  Low Tide -> Low Tide (Demo)  (track 2101)
  run 00000000-0000-4000-8000-000000000001
$ roon-cli log export --out changes.csv --bom
1 change written to changes.csv.
```

With `--json`: `{ file, records, problems }`.

<!-- commands:end -->
