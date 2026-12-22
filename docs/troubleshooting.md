# Troubleshooting

Look for the message you see. In this page, `...` stands for a part that is different for everyone.

- [Installing](#installing)
- [Configuration file](#configuration-file)
- [Connecting](#connecting)
- [Finding albums, tracks and names](#finding-albums-tracks-and-names)
- [Changes](#changes)
- [Terminal and scripts](#terminal-and-scripts)
- [Report a problem](#report-a-problem)

Every message with `--json` also has a code. [Error codes](data-formats.md#error-codes) lists all of them.

## Installing

### npm or roon-cli "cannot be loaded because running scripts is disabled on this system"

PowerShell does not allow scripts on this computer. Allow them for your user account, and run the command again:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

### "not recognized" or "command not found"

- For `node`, `npm` or `git`: the program is not installed, or the terminal was opened before the installation. Open a new
  window. If that does not help, see [Prepare your system](installation.md#prepare-your-system).
- For `roon-cli`: run `npm install --global ./packages/cli` in the folder of the program again, and look for an error.
  On macOS and Linux, the folder `bin` below the one that `npm config get prefix` shows has to be in your `PATH`.

### EACCES

npm wants to write to a system folder. [Linux](installation.md#linux) shows how to choose a folder of your own. The same
works on macOS.

### EEXIST

Another package already provides a command named `roon-cli`. Uninstall that one first.

### EBADENGINE, or errors during `npm run build`

Usually Node.js is too old. `node --version` has to show 22 or higher.

## Configuration file

### No Core configured

No configuration file was found. This finds your Core and creates the file:

```bash
roon-cli core discover --save
```

If you wrote the file yourself, check its name and [place](configuration.md#where-the-file-is-looked-up). Windows Explorer hides
file name extensions, so a file shown as `roon-cli.json` may really be named `roon-cli.json.txt`. This shows the full names:

```powershell
Get-ChildItem "$env:APPDATA\roon-cli"
```

If the list has `roon-cli.json.txt`, this gives the file its right name:

```powershell
Rename-Item "$env:APPDATA\roon-cli\roon-cli.json.txt" roon-cli.json
```

### ... is not valid JSON

Open the file again and compare it with the [examples](configuration.md). On Windows:

```powershell
notepad "$env:APPDATA\roon-cli\roon-cli.json"
```

The message names a line and a column. Look at the end of the line before it too: a missing comma is only noticed in the next
line. Other common reasons are a comma after the last entry, a missing quote, or a single `\` in a path.

### ... expected 32 hex characters

`brokerId` was not copied completely. It has 32 characters, from `0` to `9` and `a` to `f`.

## Connecting

### No Core answered

`core discover` did not reach a Core. [When no Core answers](installation.md#when-no-core-answers) goes through the possible
reasons.

### Cannot connect to the Core at ...

This message can take a minute to appear. Check these points in order:

1. Is the Core running, and can the Roon app connect to it?
2. Is the address still right? `roon-cli core discover --save` looks for the Core and updates the address.
3. Is a backup running? The Core disconnects everyone until it is done.
4. Does a firewall block TCP port 9332 of the Core?

### ... does not have the configured broker id

Another Core uses this address now, or `brokerId` contains the id of another one. `roon-cli core discover` lists the Cores with
their addresses and ids. If yours only has a new address, `roon-cli core discover --host <address> --save` updates it.

### ... is for another Core

`--save` does not replace the settings of one Core with those of another. Delete the file that the message names if you no
longer need it, or keep both: `roon-cli core discover --save --config second.json` writes a new file.
[Several Cores](configuration.md#several-cores) shows how to use it.

### The Core did not send ..., or ... did not arrive

The Core was too busy to send everything in time, for example during a scan. Try again. If it happens often, raise
[`requestTimeoutMs`](configuration.md#timeout).

## Finding albums, tracks and names

### An album is missing in `album list`

- Only 50 albums are shown at first. The first line says how many there are; `--limit 500` shows more.
- `--query` looks for the text in the album title, the artist and the track titles. Try a shorter piece of the title.
- Hidden versions are listed by `album show` of the visible album.
- New files appear after a scan: `roon-cli storage rescan --wait`.

### Album ... is not in the library, or Track ... is not in the library

The id does not exist, or no longer does. Merging albums into a new one gives the result a new id. Look it up again with
`album list` or `album show`. Album ids and track ids are different numbers, so check that you did not mix them up.

### There is no playlist ..., or There is no output ...

Names have to be complete, with the same upper and lower case, and in quotes when they contain spaces. Copy the name from
`playlist list` or `output list`.

### ... playlists fit ..., use the id

Several playlists have this name. Add the folder, as in `"Moods/Evening"`, or use the id from `playlist list`.

## Changes

### FAILED

Nothing was changed. The line `error:` says why. Fix that, and run the command again.

### INCOMPLETE or OUTCOME UNKNOWN

A part of the change is in place, or the Core did not confirm it. Look at the album or playlist first, with `album show`,
`playlist items` or in Roon. Run the command again only when the change is missing.

### The Core has no backup destination

`backup create` uses a destination that you have set up in Roon. Open Settings > Backups there, add a scheduled backup, and
run the command again.

### Another write to this Core is running

Commands that change the same Core run one after the other. Wait until the process that the message names has finished. If it
is no longer running, for example because the computer was switched off, delete the file that the message names.

### The Core has several profiles

Choose yours in the [configuration](configuration.md#profile).

### `album identify` does not find a matching edition

[Identify an album](workflows.md#identify-an-album) shows what to do when the title is wrong or the files are not numbered.

### `log undo` refuses

- The change was made again or differently since then. `log undo` leaves it alone, so that it does not overwrite the later
  change.
- The change cannot be undone by a command. [Undo a change](workflows.md#undo-a-change) lists the way back for each kind.
- The change was made on another computer. Its run log is there.

## Terminal and scripts

### The shell changed the path

Git Bash rewrites arguments that start with `/`. Put `MSYS_NO_PATHCONV=1` in front of the command, or use PowerShell:

```bash
MSYS_NO_PATHCONV=1 roon-cli storage ignore add "/Incoming/"
```

### The token '&&' is not a valid statement separator

The PowerShell that comes with Windows does not know `&&`. Write `; if ($?) { ... }` instead:

```powershell
roon-cli backup create; if ($?) { roon-cli batch run --input plan.json }
```

### Wrong characters in PowerShell scripts

When a script reads the output of `roon-cli`, Windows PowerShell may use an old character set, and titles with accents or in
Chinese and Japanese become unreadable. Set UTF-8 at the start of the script:

```powershell
[Console]::OutputEncoding = [Text.Encoding]::UTF8
```

The other direction has the same problem: text piped to `batch run --input -` arrives with `?` in place of these letters.
On Windows, `roon-cli` therefore refuses a plan from stdin that has a `?` and no such letters. Save it as a UTF-8 file and use `--input plan.json`, or set the encoding of pipes first:

```powershell
$OutputEncoding = [Text.Encoding]::UTF8
```

### Excel shows wrong characters in a CSV file

Export the file with `--bom`, as in `roon-cli log export --out changes.csv --bom`.

## Report a problem

Open an [issue](https://github.com/Iansung8/roon-cli-kit/issues) with the command, its complete output, the version of
`roon-cli` (`roon-cli --version`) and the version of the Core (`roon-cli core discover`). Issues are public: remove your broker id,
and titles or paths that you do not want to show.
