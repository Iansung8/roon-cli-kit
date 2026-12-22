# Configuration

`roon-cli` reads its settings from a file named `roon-cli.json`. `roon-cli core discover --save` creates it, as described in
the [installation](../README.md#install-it-yourself). You only need this page to change other settings, or to write the file
yourself.

- [Where the file is looked up](#where-the-file-is-looked-up)
- [All settings](#all-settings): [profile](#profile), [path mappings](#path-mappings),
  [preferred folders](#preferred-folders), [timeout](#timeout)
- [Data directory](#data-directory)
- [Several Cores](#several-cores)
- [Environment variables](#environment-variables)

The file is JSON. Text stands in double quotes, entries are separated by commas, and there is no comma after the last one.
In paths, write `/`, or `\\` for each backslash. To open the file on Windows:

```powershell
notepad "$env:APPDATA\roon-cli\roon-cli.json"
```

This is the smallest file that works. The other examples on this page show the whole file too, so you can see where a setting
belongs.

```json
{
  "schemaVersion": 1,
  "core": {
    "host": "192.0.2.10",
    "brokerId": "00112233445566778899aabbccddeeff"
  }
}
```

## Where the file is looked up

The first one found is used:

1. The file given with `--config`
2. The file named in the environment variable `ROON_CLI_CONFIG`
3. `roon-cli.json` in the current folder
4. `%APPDATA%\roon-cli\roon-cli.json` on Windows, `~/.config/roon-cli/roon-cli.json` on other systems

The last place is the usual one, because it works from every folder. A file in the current folder takes precedence, which is
useful for a project with its own settings.

## All settings

[roon-cli.example.json](../roon-cli.example.json) shows a complete file. Only `schemaVersion`, `core.host` and
`core.brokerId` are required.

| Setting | Meaning |
|---|---|
| `schemaVersion` | Version of the file format, always `1` |
| `core.host` | Address of the Core: its IP address, or a host name |
| `core.brokerId` | Id of the Core, from `core discover` |
| `core.profileId` | [Profile](#profile) for favorites, new playlists and playback |
| `core.requestTimeoutMs` | How long to wait for an answer, see [timeout](#timeout) |
| `dataDir` | Folder for run logs, see [data directory](#data-directory) |
| `pathMappings` | Where folders of the Core are found on this computer, see [path mappings](#path-mappings) |
| `versions.preferFolders`, `versions.avoidFolders` | Which copy of an album `audit duplicates` keeps visible, see [preferred folders](#preferred-folders) |

### Profile

Only needed when the Core has more than one profile. Commands that depend on it, such as favorites, then stop
and list the ids of all profiles. This command is an easy way to see them:

```bash
roon-cli album list --favorite
```

Put the id of your profile below `brokerId`, inside `core`:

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

### Path mappings

The Core reports paths as it sees them, for example on its NAS. With a mapping, `album show` and
`album find-in-folder` also print the path on your computer, as `local folder`. If the Core calls the folder `/music`, and
you open the same folder as `M:\Music`, write:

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

To find out how the Core calls it, look at the line `folder` in the output of `album show`. A prefix matches whole folder
names, and the longest one wins.

### Preferred folders

When your library has two complete copies of an album in local files, `audit duplicates` cannot know which one you want to
see, and reports them as `review`. Name the folders you prefer, and those you would rather hide:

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

These are names of single folders anywhere in the path, so `Rips` matches `/music/Rips/Paper Lanterns`. If the copy in the
other folder sounds better, the pair still ends up in `review`.

### Timeout

`core.requestTimeoutMs` is in milliseconds, and the default is 15000, which is 15 seconds. Raise it when a slow Core or a
large library leads to timeouts. Changes and exports wait at least three minutes regardless of this setting.

## Data directory

`roon-cli` writes a [run log](data-formats.md#run-log) for every change. `log list`, `log undo` and `log export` read these
files, so keep them. They are in the folder `roon-cli-data` next to the configuration file, or in the current folder when
only environment variables are used. `dataDir` in the configuration, relative to that file, or the option `--data-dir`
choose another folder.

The logs contain titles from your library. Do not upload them to a public place, such as a public GitHub project.

## Several Cores

Write one configuration file for each Core, and name it in the command:

```bash
roon-cli album list --config living-room.json
```

## Environment variables

`ROON_HOST` and `ROON_SERVER_BROKER_ID` replace `core.host` and `core.brokerId`. When both are set, no file is needed, which
is useful in containers and scheduled jobs.
