# Installation help

The [README](../README.md#install-it-yourself) has the steps of the installation. This page helps with what comes before and
after them.

- [Prepare your system](#prepare-your-system)
- [Download without Git](#download-without-git)
- [Finding the Core](#finding-the-core)
- [Use it on several computers](#use-it-on-several-computers)
- [Update](#update)
- [Remove](#remove)

## Prepare your system

`roon-cli` is used in a terminal, a window in which you type commands and press Enter after each one. It needs two other
programs, Node.js and Git. Follow the section for your system, and then [check them](#check-both-programs).

### Windows

Press the Windows key, type `PowerShell` and press Enter. Install both programs with:

```powershell
winget install OpenJS.NodeJS.LTS
winget install Git.Git
```

Or download the installers from [nodejs.org](https://nodejs.org/en/download) and
[git-scm.com](https://git-scm.com/downloads/win), and keep the suggested settings.

If `npm` or `roon-cli` later says "running scripts is disabled on this system", allow scripts for your user account once,
and confirm with `Y`:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

### macOS

Open Terminal from Applications > Utilities. Get Node.js from [nodejs.org](https://nodejs.org/en/download). `git --version`
offers to install Git when it is missing. If you use Homebrew, `brew install node git` installs both.

### Linux

Install `git` with the package manager of your distribution. Its Node.js is often older than version 22;
[nodejs.org](https://nodejs.org/en/download) has instructions for a current one.

If `npm install --global` ends with `EACCES`, npm wants to write to a system folder. Choose a folder in your home directory,
and run the last installation step again:

```bash
npm config set prefix ~/.local
npm install --global ./packages/cli
```

If the shell then does not find `roon-cli`, add `~/.local/bin` to your `PATH`.

### Check both programs

Close the terminal and open a new one, because windows that were already open do not know the new programs. Then type:

```bash
node --version
git --version
```

Each line answers with a version number. The one of Node.js has to be `v22` or higher. Now go on with
[step 1 of the installation](../README.md#1-install-the-command).

## Download without Git

On the [project page](https://github.com/Iansung8/roon-cli-kit), choose Code > Download ZIP and extract the file. Open a
terminal in the extracted folder, the one that contains `package.json`. On Windows, right-click an empty spot in that folder and
choose "Open in Terminal". Leave out the first two lines of step 1, and go on with `npm ci`.

## Finding the Core

`core discover` searches all networks your computer is connected to, and lists every Core it finds. With `--save` it
also writes the Core into the configuration file.

| Line | Meaning | Name in `roon-cli.json` |
|---|---|---|
| `name` | Name of the Core, as in Roon | |
| `host` | IP address of the Core | `core.host` |
| `version` | Roon version of the Core | |
| `broker id` | Identifies this Core | `core.brokerId` |

A Core that is reachable in several networks, for example at home and through a VPN, is listed with the address that answered
first. You can put any other address of it into `host`; the broker id is the same.

### When no Core answers

1. Check that the Core is running: the Roon app on your phone or computer has to be able to connect to it.
2. Try again and wait longer, for example with `roon-cli core discover --wait 10s`.
3. Ask the Core by its IP address. This is always necessary when it is in another network, for example when you connect
   to your home through a VPN, because the search does not get there:

   ```bash
   roon-cli core discover --host 192.0.2.10 --save
   ```

4. If there is still no answer, a firewall is probably in the way. Look at the machine that runs the Core first, for example
   in the firewall settings of the NAS. It has to let through UDP port 9003 for this search, and TCP port 9332 for all other
   commands.

### Where to look up the IP address

- In your router, which lists all connected devices
- On a NAS, in its network settings
- On a Windows computer that runs the Core, with the command `ipconfig` ("IPv4 Address")
- On a Mac that runs the Core, in System Settings > Network

### When the address changes

Many routers hand out a new address now and then. `roon-cli` then reports that it cannot connect. Run
`roon-cli core discover --save` again, which updates the address in the configuration file. To avoid this, let your router always give the Core the same address, which
is usually called DHCP reservation or static lease.

## Use it on several computers

Repeat the installation on each of them. The configuration file is the same everywhere, so you can copy it. The
[run logs](configuration.md#data-directory) are kept on the computer that made a change, and `log undo` has to be run there.

## Update

Open a terminal and go to the folder of the program. If you did not choose another place, `cd roon-cli-kit` gets you there. Then
run:

```bash
git pull
npm ci
npm run build
```

The command `roon-cli` uses the new version right away; `roon-cli --version` shows it.

If you downloaded a ZIP file, download and extract the new one, and open a terminal in the new folder. Run the last three
lines of step 1 there:

```bash
npm ci
npm run build
npm install --global ./packages/cli
```

After that, you can delete the old folder.

## Remove

```bash
npm uninstall --global roon-cli-kit
```

Then delete the folder of the program. Your configuration file and the run logs stay on the computer, in `%APPDATA%\roon-cli` on
Windows and in `~/.config/roon-cli` on other systems. Delete this folder too if you do not need them any more. Without
the run logs, `log undo` cannot take earlier changes back.
