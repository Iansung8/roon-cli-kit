# roon-cli-kit

English | [繁體中文](README.zh-TW.md)

`roon-cli` is an unofficial command line tool for [Roon](https://roon.app). It is built on an analysis of Roon's own
communication protocol and connects directly to your Roon Core, so you can edit the library, manage playlists and
control playback from a terminal.

The Extension API that Roon offers to developers can browse and play music, but it cannot edit the library.
`roon-cli` speaks the protocol that the Roon desktop app uses to talk to the Core. Work that otherwise means clicking
through one album after another in Roon becomes a command: merging albums that were split up, identifying releases,
choosing which version to show, renaming tracks, creating playlists, and more.

**The recommended way to use it is through an AI agent.** Paste [a short text](#let-an-ai-agent-do-it-recommended) to have
it installed. Then tell the agent in your own words what you want, such as "join the two halves of Harbor Lights". It looks up
the ids, shows you what would change, and goes ahead when you agree.

You can also type the commands yourself. Every command does one thing. Run it on its own, or combine it with others in
shell scripts and scheduled jobs. Output is text for reading, or JSON for programs with `--json`.

```bash
roon-cli album list --query "Harbor Lights"        # search the library
roon-cli album merge 1101 1102                     # join an album that was split in two
roon-cli track rename 2101 "Low Tide"              # change a track title
roon-cli playlist create "Evening" 2101 2102       # make a playlist from library tracks
roon-cli playlist play "Evening" --output "Desk"   # play it on an output
```

## Features

**Edit the library**

- Merge albums that Roon split up, and renumber their discs and tracks: `album merge`
- Search Roon's release database, compare editions, and apply one to an album: `release search`, `release editions`,
  `album identify`
- Choose which version of an album is shown, hide the others, or show hidden ones again: `album set-primary`,
  `album unhide`
- Change track titles, or clear edits from tracks: `track rename`, `track clear-edits`
- Set favorites, and add streaming albums to the library: `album favorite`, `album add-to-library`

**Manage playlists**

- List playlists and their tracks, create and delete them: `playlist list`, `playlist items`, `playlist create`,
  `playlist delete`
- Add and remove tracks: `playlist add`, `playlist remove`
- Swap streaming tracks for the same recordings in your library, in the same order: `playlist replace-with-library`

**Control playback**

- Play an album, tracks or a playlist, and set the volume or shuffle: `album play`, `track play`, `playlist play`
- Play, pause, resume, stop, next, previous: `zone play`, `zone pause` and so on
- List outputs and set their volume: `output list`, `output volume`

**Search and export**

- Find albums, and see their tracks, folders, versions and edited fields: `album list`, `album show`,
  `album find-in-folder`
- Export the library as a spreadsheet, and list the play history: `library export`, `history list`

**Clean up a whole library**

- Read every album, find split albums and duplicate versions, write a plan and run it: `audit library`,
  `audit duplicates`, `audit plan`, `batch run`

**Look back and undo**

- List the changes you made, undo them, and export them as CSV: `log list`, `log undo`, `log export`

**Manage the Core**

- Find Cores on the network: `core discover`
- Check and create backups: `backup status`, `backup create`
- Rescan folders and edit the paths to ignore: `storage rescan`, `storage ignore add` and so on

The [command reference](docs/cli.md) lists every command and option.

## Before you start

- This is an unofficial tool. It is not affiliated with or endorsed by Roon Labs.
- It depends on an undocumented protocol. A Roon update can break it.
- **`log undo` does not cover everything.** Merging albums, clearing all edits of an album, and identifying an album for
  the first time can only be reversed by restoring a Roon backup. Run `backup create` before you do this.
- The Core accepts connections on port 9332 without a password. Anyone who can reach this port can change the library, so
  never open it to the internet.

## Compatibility

| | |
|---|---|
| Node.js | 22 or later |
| Tested Core | Roon 2.76 (build 1736) on Synology DSM 7 |
| Tested client systems | Windows 11; the automated tests also run on Linux |

All commands were run on this Core. [Protocol and SDK](docs/protocol-and-sdk.md#verification) lists what has not been
tested yet.

## Install

Install `roon-cli` on the computer you work on. It does not have to be the machine that runs the Core, but both have to
be on the same network. The Core has to be running and logged in to your Roon account.

### Let an AI agent do it (recommended)

If you have an AI agent that can run commands on your computer, such as Claude Code or Codex, paste this:

> Install roon-cli for me as described at https://github.com/Iansung8/roon-cli-kit, and put the program into my user folder.
> Find my Roon Core, write the configuration file, and add the content of templates/AGENTS.example.md to your instructions.
> Then list a few albums from my library to check that it works.

If Node.js or Git is missing on your computer, ask it to install them too. When you see your own albums, it is ready.

The instructions are a file that the agent reads when it starts to work, such as `AGENTS.md` or `CLAUDE.md`. The
[template](templates/AGENTS.example.md) tells it how to look up ids, to show you what would change before changing anything, and
what to do about errors. Start a new conversation afterwards, so that it reads them, and go on with
[Getting started](#getting-started).

### Install it yourself

You need two programs:

- [Node.js](https://nodejs.org/en/download) 22 or later; `node --version` shows what you have
- [Git](https://git-scm.com/downloads)

[Installation help](docs/installation.md) shows how to get Node.js and Git on Windows, macOS and Linux, how to install
without Git, and how to update or remove `roon-cli`.

#### 1. Install the command

Open a terminal (PowerShell on Windows). The program is downloaded to the folder the terminal is in, which is your user folder
at first. To put it somewhere else, go there first, for example with `cd D:\Tools`. Then run these lines one after the other:

```bash
git clone https://github.com/Iansung8/roon-cli-kit.git
cd roon-cli-kit
npm ci
npm run build
npm install --global ./packages/cli
```

`npm ci` downloads the packages it needs, and `npm run build` compiles the program. You can ignore `npm warn` and the
note about vulnerabilities: they are about development tools, which `roon-cli` does not use when it runs. The last line makes `roon-cli` available
in every folder. It links to the folder you just downloaded, so keep that folder.

Check the installation. In examples like this one, `$` marks the line that you type, without the `$` itself; the lines below
are what you get to see. A version number means that it worked:

```console
$ roon-cli --version
0.1.0
```

#### 2. Find the address and broker id of your Core

`roon-cli` needs two values to connect:

- **Address** (`host`): the IP address of the machine that runs the Core.
- **Broker id**: 32 characters that identify the Core. `roon-cli` compares them on every connection, so a command
  never reaches the wrong Core.

One command finds both:

```console
$ roon-cli core discover
name       Music Server
host       192.0.2.10
version    2.76 (build 1736) production
broker id  00112233445566778899aabbccddeeff
```

With several Cores, all of them are listed. Tell them apart by `name`, which is the name you see in Roon.

`No Core answered` usually means that the Core is off or in another network, for example behind a VPN. In that case, ask it
directly by its IP address: `roon-cli core discover --host 192.0.2.10`.
[Finding the Core](docs/installation.md#finding-the-core) explains where to look up the address.

#### 3. Create the configuration file

Both values go into a file named `roon-cli.json`. Create it in the configuration folder of your user account.

Windows, in PowerShell. Answer "Yes" when Notepad asks whether to create the file:

```powershell
New-Item -ItemType Directory -Force "$env:APPDATA\roon-cli"
notepad "$env:APPDATA\roon-cli\roon-cli.json"
```

macOS and Linux:

```bash
mkdir -p ~/.config/roon-cli
nano ~/.config/roon-cli/roon-cli.json
```

Paste this. Replace the two values after `host` and `brokerId` with the ones you found, keep all quotes, commas and
braces, and save the file:

```json
{
  "schemaVersion": 1,
  "core": {
    "host": "192.0.2.10",
    "brokerId": "00112233445566778899aabbccddeeff"
  }
}
```

#### 4. Check the connection

```console
$ roon-cli album list --limit 3
6 albums, showing 3
ALBUM ID  SOURCE  ALBUM
1101      local   Harbor Lights - The Example Trio
1102      local   Harbor Lights - The Example Trio
1201      local   Paper Lanterns - Mira Sample
```

When you see albums from your own library, the setup is complete. If you get an error message instead, look it up in
[Troubleshooting](docs/troubleshooting.md).

## Getting started

### Tell your agent

Say what you want, for example:

- "Find the duplicate albums in my library, and list them so I can decide"
- "Join the two halves of Harbor Lights"
- "Play the playlist Evening in the study"
- "Undo the last change"

It shows you what would change, and goes ahead when you agree. Before a change that no command can undo, such as merging albums,
it asks whether to make a backup.

If you installed `roon-cli` yourself, copy the [template](templates/AGENTS.example.md) into the instructions of your agent first.

### Type the commands yourself

Titles are often not unique, so albums and tracks are named by id. `album list` shows album ids, and `album show` shows the
track ids of an album:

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

Pass the id to the command you want to use. This changes the title of track 2101, and then takes the change back:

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

- With `--dry-run`, a command only shows what it would change. Without it, the change is made right away.
- The word in brackets is the result. `DONE` appears after the Core has confirmed the change.
- The line `run` is the number of this change. `log undo` takes it to go back, and `log list` shows the numbers of earlier
  changes.
- Text with spaces goes in quotes.

`roon-cli --help` lists all commands, and `roon-cli track rename --help` explains one of them. [Workflows](docs/workflows.md)
walks through complete tasks, such as joining a split album or cleaning up duplicates.

## Documentation

For using it:

- [Installation help](docs/installation.md): preparing each system, finding the Core, updating, removing
- [Terms](docs/concepts.md): what ids, versions, editions, outputs, runs and plan files are
- [Workflows](docs/workflows.md): complete tasks step by step, from joining an album to undoing a change
- [Configuration](docs/configuration.md): all settings, with examples
- [Troubleshooting](docs/troubleshooting.md): error messages and what to do about them

For looking things up:

- [Command reference](docs/cli.md): arguments, examples and output of every command
- [Data formats](docs/data-formats.md): JSON output, plan files, run logs, error codes
- [Protocol and SDK](docs/protocol-and-sdk.md): what was tested, how the Core behaves, and how the code is organized

## Using it in scripts

Your shell can chain commands. This makes a backup and, when it has succeeded, runs all changes of a
[plan file](docs/data-formats.md#plan-files):

```bash
roon-cli backup create && roon-cli batch run --input plan.json
```

The PowerShell that comes with Windows has no `&&`; use
`roon-cli backup create; if ($?) { roon-cli batch run --input plan.json }` there.

The exit code tells a script how a command ended:

| Exit code | Meaning |
|---|---|
| `0` | Done, or nothing to do |
| `1` | Failed; the library was not changed |
| `2` | Wrong arguments, configuration or input file |
| `3` | The library may have changed; look at its current state before you go on |

With `--json`, commands print data instead of text. [Workflows](docs/workflows.md#use-it-in-scripts) has a complete example.

## Development

These commands are for working on the program itself:

```bash
npm run lint && npm run typecheck && npm test
npm run build && npm run smoke
npm run codegen   # regenerates the SDK client
npm run docs      # regenerates the command reference
```

## Credits

The protocol analysis and client build on
[roon-api-reverse-engineering](https://github.com/arthursoares/roon-api-reverse-engineering) by Arthur Soares and its
contributors (MIT). This project adds library edits such as merging, identifying and choosing versions;
[UPSTREAM_DIFF.md](packages/sdk/UPSTREAM_DIFF.md) lists the differences.

## License

[MIT](LICENSE). Roon is a trademark of Roon Labs LLC.
