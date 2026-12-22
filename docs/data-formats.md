# Data formats

What commands print with `--json`, and the files they read and write.

- [JSON output](#json-output)
- [Objects](#objects): [album](#album), [playlist](#playlist), [playlist entry](#playlist-entry), [output](#output),
  [playback result](#playback-result)
- [Execution record](#execution-record) and [run log](#run-log)
- [Plan files](#plan-files)
- [Snapshot](#snapshot) and [findings](#findings)
- [Error codes](#error-codes)

## JSON output

With `--json`, a command prints one JSON document on one line. `batch run`, `log undo`, `log list` and `history list`
print one document per line, because they report several results. Progress and notes go to stderr.

```console
$ roon-cli release search "Paper Lanterns" --json
{"releases":[{"editionId":"50201","title":"Paper Lanterns","artist":"Mira Sample"}]}
```

- Ids are strings.
- Times are UTC, for example `2026-01-01T12:00:00.000Z`.
- `null` means that the Core has no value or did not report one.

When a command fails, `error.code` and `error.message` say why, and the exit code of the process says whether the library
may have changed. `code` is one of the [error codes](#error-codes). There are three forms:

- A command that could not start, or that only reads, prints an error document:

  ```console
  $ roon-cli album show 9999 --json
  {"error":{"code":"album_not_found","message":"Album 9999 is not in the library."},"exitCode":1}
  ```

- A command that had started to work on a change prints its [execution record](#execution-record). `status` is then
  `failed`, `partial` or `outcome_unknown`, and `error` has the same members. There is no `error` when the Core accepted the
  request but reading back showed something else; `verification` is `mismatch` then.
- A playback command prints its [playback result](#playback-result). `status` and `message` of its `steps` say what went wrong.

## Objects

### Album

Printed by `album show`; `album find-in-folder` prints a list of them.

| Member | Meaning |
|---|---|
| `albumId`, `title`, `artist` | |
| `source` | `local`, `tidal`, `qobuz`, `kkbox`, `nugs` or `other` |
| `identified`, `editionId` | Whether Roon matched the album with a release, and which edition |
| `favorite` | `null` when the Core has several profiles and the configuration names none |
| `duplicateOfAlbumId` | The album this one is hidden behind, or `null` |
| `format` | `description`, `sampleRate`, `bitDepth`, `channels` |
| `versions` | Other versions of the album: `albumId`, `title`, `trackCount`, `duplicateOfAlbumId` |
| `folders` | Folders of the files, as the Core sees them |
| `localFolders` | The same folders on this machine, when `pathMappings` is configured |
| `tracks` | `trackId`, `title`, `disc`, `trackNumber`, `seconds`, `path`, and the members below |

| Member of a track | Meaning |
|---|---|
| `metadataTrackId` | Track of the release that the file is identified as |
| `titleEdit` | Your title edit, or `null` |
| `editedFields` | Names of all fields you edited |
| `editDigest` | Fingerprint of your edits other than title and position |

### Playlist

| Member | Meaning |
|---|---|
| `playlistId`, `name`, `description`, `trackCount` | |
| `folderPath` | Folders from the top, for example `["Moods"]` |
| `kind` | `roon` for playlists created in Roon, which can be changed; `smart`, `file`, `tidal`, `qobuz`, `kkbox`, `editorial` or `other` |
| `deletable` | Whether Roon allows deleting it |
| `profileId` | Profile that owns it |

### Playlist entry

Entries are listed in playing order.

| Member | Meaning |
|---|---|
| `itemId` | Id of this entry. The same track can appear in several entries |
| `trackId`, `title`, `albumId`, `albumTitle`, `source` | The track |
| `libraryTrackId` | The library track behind the entry: equal to `trackId` for library tracks, another id when a streaming track is also in the library, otherwise `null` |

### Output

| Member | Meaning |
|---|---|
| `outputId`, `name`, `device`, `available` | |
| `state` | `playing`, `loading`, `paused`, `stopped`, or `null` without a zone |
| `groupSize` | Number of outputs that play together; `1` for a single output |
| `nowPlaying` | `title`, `trackId` and `queueItemId`, or `null`. Every turn of a track in the queue has its own `queueItemId` |
| `volume` | `scale` (`db`, `number` or `none`), `value`, `min`, `max`, `step` |

### Playback result

Printed by the commands of the kind "playback".

| Member | Meaning |
|---|---|
| `schemaVersion` | Version of this format, `1` |
| `output` | Name of the output |
| `steps` | What was requested, in order: `step` (`volume`, `play` or `zone`), `requested`, `status`, and `message` if there is something to say |
| `before`, `after` | The [output](#output) before and after; `after` is `null` when it could not be read |

`status` is `verified` when the output reached the requested state, `unverified` when the request was sent but the new
state was not seen, and `failed` when nothing happened.

## Execution record

Every change is described by an execution record. Commands that change something print it with `--json`; `batch run` and
`log undo` print one per action.

| Member | Meaning |
|---|---|
| `schemaVersion` | Version of this format, `1` |
| `status` | The result, see below |
| `action` | What was requested, in the form of a [plan action](#plan-files) |
| `before`, `after` | The state before and after the change |
| `inverse` | The action that restores the previous state, or `null` when no single action does |
| `inverseState` | The state right after the change, which `log undo` compares before it goes back |
| `warnings` | Things to know about this change |
| `error` | `code` and `message`, when something went wrong |
| `dryRun` | `true` with `--dry-run` |
| `verification` | Result of reading back: `verified`, `queued`, `mismatch`, `unverified`, or `not_run` |
| `rpcStatus` | Answer of the Core: `ok`, `error`, `timeout`, or `not_sent` |
| `runId`, `planId` | Which run and plan this belongs to |
| `actionIndex`, `actionCount` | Which action this is, counted from 0, and how many the run has |
| `seq` | Number of this version of the record; the highest is the current one |
| `command`, `coreId`, `coreBuild`, `startedAt`, `finishedAt` | |

| `status` | Meaning | Text output |
|---|---|---|
| `verified` | Done, and read back from the Core | `DONE` |
| `unchanged` | Everything already was as requested | `NOTHING TO DO` |
| `queued` | Accepted; the Core works on it | `QUEUED` |
| `planned` | Dry run. In a run log: still running, or the program ended before the result was known | `DRY RUN`, `UNFINISHED` |
| `failed` | Nothing was changed | `FAILED` |
| `partial` | A part of the change is in place | `INCOMPLETE` |
| `outcome_unknown` | Sent, but not confirmed | `OUTCOME UNKNOWN` |

## Run log

Changes are written to `runs/<runId>.jsonl` in the [data directory](configuration.md#data-directory), one execution
record per line. The first record of an action is written before the request is sent, so the previous state is on disk
even if the connection breaks. An action whose last record is `planned` was interrupted; look at the current state to see
whether it went through.

`log list` shows the changes, `log undo` reverses a run, and `log export` turns all run logs into one CSV file.

## Plan files

A plan lists changes that `batch run` carries out in order. `audit plan` writes plans, and you can write them yourself:

```json
{
  "schemaVersion": 1,
  "actions": [
    { "type": "album.favorite", "albumId": "1101", "value": true },
    { "type": "track.rename", "items": [{ "trackId": "2101", "title": "Low Tide (Demo)" }] }
  ]
}
```

| Member | Meaning |
|---|---|
| `schemaVersion` | `1` (required) |
| `actions` | At least one action (required) |
| `coreId` | Broker id of the Core that the ids belong to. The plan is then refused on any other Core |
| `planId`, `createdAt`, `sourceSnapshotId` | Where the plan comes from; `planId` appears in the run log |

| Action | Same as | Members |
|---|---|---|
| `album.merge` | `album merge` | `targetAlbumId` (`null` for a new album), `assignments`: `trackId`, `disc`, `trackNumber` |
| `album.identify` | `album identify` | `albumId`, `editionId`, `trackMappings`: `trackId`, `metadataTrackId`, `basis`, optional `releaseTitle` |
| `album.setPrimary` | `album set-primary` | `primaryAlbumId`, `otherAlbumIds` |
| `album.unhide` | `album unhide` | `albumIds` |
| `album.favorite` | `album favorite` | `albumId`, `value`, optional `profileId` |
| `album.addToLibrary` | `album add-to-library` | `albumId` |
| `track.rename` | `track rename` | `items`: `trackId`, `title` (`null` for the original title) |
| `track.clearEdits` | `track clear-edits` | `albumId`, `field` (`title` or `all`) |
| `playlist.create` | `playlist create` | `name`, `trackIds`, optional `description`, `folderPath`, `profileId` |
| `playlist.addTracks` | `playlist add` | `playlistId`, `trackIds`, optional `position` |
| `playlist.removeEntries` | `playlist remove` | `playlistId`, `itemIds` |
| `playlist.delete` | `playlist delete` | `playlistId` |
| `playlist.replaceWithLibrary` | `playlist replace-with-library` | `playlistId` |
| `storage.ignore` | `storage ignore add`, `storage ignore remove` | `locationId`, `op` (`add` or `remove`), `pattern` |

[examples/plan.json](examples/plan.json) contains one action of every type. You can also let one of these commands write
the action for you: with `--dry-run --json` it prints a record whose `action` belongs into `actions`. With [jq](https://jqlang.org):

```bash
roon-cli track rename 2101 "Low Tide (Demo)" --dry-run --json | jq '{schemaVersion: 1, actions: [.action]}' > plan.json
```

`basis` says how a file was paired with a release track: `position_title`, `position_length`, `title_length`, `length_only`
or `order_length`.

All actions are checked against the state before the plan starts. An action that builds on the result of an earlier one,
such as renaming a track twice, is therefore refused with `depends_on_earlier_action`. Put it into a second plan.

## Snapshot

`audit library` writes one JSON document per line. `kind` says what a line is:

| `kind` | Content |
|---|---|
| `snapshot_header` | First line: `schemaVersion`, `snapshotId`, `coreId`, `coreBuild`, `createdAt` |
| `album` | An [album](#album) |
| `album_error` | An album that could not be read: `albumId`, `message`. The next run tries it again |
| `album_removed` | An album that was gone when the snapshot was continued: `albumId` |
| `snapshot_end` | Last line of a complete snapshot: `albums`, `errors`, `finishedAt` |

## Findings

`audit duplicates` writes a `findings_header` and then one finding per line. All findings have `kind`, `title` and
`reasonCodes`.

| `kind` | Meaning | Other members |
|---|---|---|
| `merge_safe` | Parts of one album that complete each other | `albumIds`, `assignments` |
| `merge_partial` | The same, but track numbers are missing | `albumIds`, `assignments` |
| `hide_safe` | Copies whose tracks are all in a version that sounds at least as good | `keepAlbumId`, `hideAlbumIds`, `trackMatches` |
| `review` | Needs a decision | `albumIds`, `unmatchedTrackIds` |

| Reason for merging or hiding | Meaning |
|---|---|
| `same_folder`, `disc_folders` | The parts are in one folder, or in disc folders next to each other |
| `contiguous_numbering`, `numbering_gaps` | Together the track numbers are complete, or some are missing |
| `same_edition` | The copy is identified as the same edition |
| `streaming_copy` | The copy comes from a streaming service |
| `unidentified_copy` | The copy is not identified |

| Reason for a review | Meaning |
|---|---|
| `different_folders` | Same title, but the parts are in unrelated folders |
| `different_editions` | Identified as different editions |
| `different_artists` | Same title, different artists |
| `missing_or_duplicate_numbering` | Tracks without a number, or two with the same one |
| `tracks_not_in_keeper` | The copy has tracks that the better version lacks; `unmatchedTrackIds` lists them |
| `titles_differ` | The lengths fit, but some titles do not |
| `equal_copies` | Two complete copies, and nothing says which one to prefer. Set `versions.preferFolders` |
| `hidden_copy_has_better_quality`, `quality_unknown` | The copy to hide sounds better, or the formats cannot be compared |
| `part_of_split_album` | The copy belongs to an album that is split itself. Merge that first |
| `folder_belongs_to_other_album` | The folder of the copy also has files of another album |
| `same_folder_similar_titles` | Several albums in one folder with similar titles |
| `folder_name_title` | An album named after its folder that looks like another album |
| `same_edition_different_titles` | Identified as the same edition, but with different titles |
| `versions_disagree` | The snapshot contradicts itself about hidden versions. Take a new one |
| `no_tracks` | An album without tracks |

## Error codes

| Code | Meaning | What to do |
|---|---|---|
| `usage` | Wrong command, option or argument | See the message and `--help` |
| `no_config` | No Core is configured | Run `core discover --save` |
| `several_cores` | Several Cores answered, so none was saved | Choose one with `--host` |
| `config_exists` | The configuration file is for another Core | Name a new file with `--config`, or delete the old one |
| `invalid_input` | A file does not have the expected format | The message names the place in the file |
| `unreadable_file`, `write_failed` | A file cannot be read or written | Check the path and the permissions |
| `output_exists`, `output_is_input` | The output file is already in use | Choose another file |
| `empty_plan` | The findings contain nothing of the chosen kinds | Choose other `--kinds` |
| `path_rewritten` | Git Bash changed an argument that starts with `/` | Set `MSYS_NO_PATHCONV=1`, or use PowerShell |
| `connection_failed`, `not_connected` | The Core cannot be reached | See [Connecting](troubleshooting.md#connecting) |
| `core_mismatch` | Another Core answered, or the file belongs to another Core | Check `core.brokerId` with `core discover` |
| `core_rejected` | The Core refused the request | The message contains its answer |
| `incomplete_response` | The Core did not send everything in time | Try again |
| `locked` | Another `roon-cli` is changing this Core | Wait for it |
| `album_not_found`, `track_not_found`, `track_not_in_album` | The id is unknown, or the track is on another album | Look the id up again |
| `not_a_library_id` | The id belongs to a release, not to a library album | Use the id in the message if it is the album you mean |
| `not_local` | Only albums of local files can be merged | |
| `position_conflict`, `missing_track_number` | The tracks cannot keep their numbers | Use another `--numbering` |
| `versions_left_behind` | An album to hide has versions of its own | Add the ids in the message to the command |
| `edition_required` | None or several editions fit, or the search found more than the 8 releases that are compared | Choose one of the candidates with `--edition` |
| `edition_not_found` | The Core returned no such edition for this album | Look the id up with `release editions` |
| `incomplete_mapping` | Some files do not fit the edition | Try `--by-title`, or another edition |
| `no_files` | The album has no local files to identify | |
| `edits_unreadable` | The Core did not send what was edited | Try again |
| `playlist_not_found`, `folder_not_found` | No playlist or folder of this name, or several playlists | The message lists what there is |
| `playlist_exists` | The folder already has a playlist of this name | Choose another name or folder |
| `playlist_read_only`, `playlist_not_deletable` | The playlist is managed by a streaming service or by Roon | |
| `playlist_empty` | There is nothing to play | |
| `entry_not_found` | The playlist has no such position or entry | Look at `playlist items` again |
| `profile_required`, `profile_not_found` | The Core has several profiles | Set `core.profileId` in the configuration |
| `output_not_found`, `no_zone` | No output of this name, or it is switched off | Look at `output list` |
| `volume_out_of_range`, `volume_step`, `volume_not_adjustable` | The output does not accept this volume | `output list` shows the scale and limits |
| `volume_changed` | Something else changed the volume before playback started | Try again |
| `location_required`, `location_not_found` | Several storage locations are enabled, or none fits | Pass `--location` with an id from `storage list` |
| `patterns_unreadable` | The Core did not send the ignore patterns | Try again |
| `no_backup_destination` | Roon has no backup destination | Add one in Roon under Settings > Backups |
| `backup_timeout` | The backup was still running when `--timeout` was over | Check with `backup status` |
| `depends_on_earlier_action` | An action needs the result of an earlier one in the same plan | Put it into a second plan |
| `state_changed` | Something else changed the target while the command was running, or since the run to undo | Look at the current state, then decide |
| `run_not_found`, `nothing_to_undo` | The run is not in the logs of this machine, or it changed nothing | Look at `log list` |
| `cannot_undo` | A change of the run cannot be reversed, or it did not finish | See [Undo a change](workflows.md#undo-a-change) |
| `not_started` | An earlier action of the plan stopped the run | Fix that one first |
| `stale_reference`, `unexpected` | An error in `roon-cli` | Please report it |
