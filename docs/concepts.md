# Terms

What the words in the commands and in their output mean. Read it from top to bottom once, or look up a single term.

- [Core and connection](#core-and-connection): Core, broker id, profile
- [Library](#library): ids, local and streamed, identified albums, versions, edits
- [Files on the Core](#files-on-the-core): watched folders, scans, ignore patterns, paths
- [Playlists](#playlists)
- [Playback](#playback): output, zone, group, queue, volume
- [Changes](#changes): dry run, run, undo, backup
- [Working on many albums](#working-on-many-albums): plan file, snapshot, findings

## Core and connection

**Core.** The program that manages your library and plays music. Roon also calls it Roon Server. It runs on a computer, a NAS
or a Nucleus. The Roon app on your phone or computer is only a remote control for it, and so is `roon-cli`.

**Broker id.** 32 characters that identify a Core. An IP address can move to another machine; the broker id shows that it is
still the same Core. [Finding the Core](installation.md#finding-the-core) explains how to look it up.

**Profile.** Roon can keep favorites, playlists and play history separately for several people. If your Core has more than
one profile, name yours as [`core.profileId`](configuration.md#profile).

## Library

**Album id and track id.** Numbers under which the Core stores an album or a track. They are not visible in the Roon app.
`album list` shows album ids, `album show` shows track ids. They stay the same when Roon restarts. An album gets a new
one when it is merged into a new album.

**Source.** Where the music comes from: `local` stands for files in your folders, other values such as `qobuz` or `tidal`
name the streaming service. Streaming albums that you added to the library appear in `album list` too.

**Identified.** Roon has recognized the album and gets its titles, credits and artwork from its database. An album that Roon
does not recognize only shows what is in the file tags. `album list --unidentified` finds these.

**Release and edition.** An album has often been published several times, for example as a CD, as a remaster and with bonus
tracks. Each of these is an edition with its own id. To identify an album means to choose the edition that fits your files.
`release editions` compares them.

**Version.** The same album can be in your library more than once, for example as FLAC and as MP3. Roon can show one of them,
the primary version, and keep the others behind it. Hidden versions stay in the library, and their files are not touched.
`album set-primary` chooses the visible one.

**Edit.** A change you make to a title in Roon or with `roon-cli`. Roon stores it in its own database and leaves your files
and their tags as they are. `album show` marks edited titles with `(edited)`.

## Files on the Core

**Watched folder** or **storage location.** A folder that the Core searches for music, as in Roon under Settings > Storage.

**Scan.** The Core looks through the watched folders for new and changed files. It does this by itself; `storage rescan`
starts one now.

**Ignore pattern.** A piece of text. Files whose path contains it are left out of the library. `/Incoming/` leaves out every
folder named `Incoming`.

**Path.** Paths are written the way the Core sees them. If it runs on a NAS, they look like `/music/Harbor Lights` and differ
from the ones on your computer. [`pathMappings`](configuration.md#path-mappings) translates them.

## Playlists

**Kind.** Playlists created in Roon have the kind `roon` and can be changed. Playlists that are synced from a streaming
service, such as `qobuz`, can be read and played.

**Folder path.** A playlist in a folder can be named with it: `Moods/Evening` is the playlist `Evening` in the folder `Moods`.
This helps when two playlists have the same name.

**Position.** The place of a track in the playlist, starting at 1. `playlist remove` takes positions, because the same track
can be in a playlist several times.

## Playback

**Output.** An audio device that Roon can play to, with the name it has in Roon under Settings > Audio. Every playback command
names one with `--output`.

**Zone and group.** Several outputs can be grouped in Roon and then play the same music. Together they are one zone. A playback
command to one of them applies to the whole group.

**Queue.** The list of what plays next. `album play`, `track play` and `playlist play` replace it.

**Volume.** Every output has its own scale. On a dB scale, 0 is the loudest value and quieter ones are negative, such as `-30`.
Others use numbers, mostly from 0 to 100. `output list` shows the scale with its limits.

## Changes

**Dry run.** With `--dry-run`, a command shows what it would change and leaves everything as it is.

**Run.** Each time you use a command that changes something, that is one run. It gets a number, which stands in the line `run`
of the output and in the last column of `log list`.

**Run log.** A file on your computer in which `roon-cli` records every run, together with the state before it. `log undo` reads
it to [take a change back](workflows.md#undo-a-change).

**Backup.** Roon's own backup of its database, as in Roon under Settings > Backups. It contains the library with all edits
and playlists, but not your music files. Restoring one is the only way back after some changes, such as merging albums.

## Working on many albums

**Plan file.** A list of changes in a file, which `batch run` carries out one after the other. `audit plan` creates one for
you, and you can also [write it yourself](data-formats.md#plan-files).

**Snapshot.** A file with the data of all albums at one point in time, created by `audit library`. `audit duplicates`
compares the albums in this file.

**Findings.** The file with the result of this comparison: split albums, copies, and cases that you have to decide.
