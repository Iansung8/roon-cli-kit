# Installation help

The [README](../README.md#install-it-yourself) has the steps of the installation. This page helps with what comes before and
after them.

- [Prepare your system](#prepare-your-system)
- [Finding the Core](#finding-the-core)
- [Use it on several computers](#use-it-on-several-computers)
- [Update](#update)
- [Remove](#remove)

## Prepare your system

`roon-cli` is used in a terminal, a window in which you type commands and press Enter after each one. It needs Node.js.
Follow the section for your system, and then [check it](#check-nodejs).

### Windows

Press the Windows key, type `PowerShell` and press Enter. Install Node.js with:

```powershell
winget install OpenJS.NodeJS.LTS
```

Or download the installer from [nodejs.org](https://nodejs.org/en/download), and keep the suggested settings.

If `npm` or `roon-cli` later says "running scripts is disabled on this system", allow scripts for your user account once,
and confirm with `Y`:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

### macOS

Open Terminal from Applications > Utilities. Get Node.js from [nodejs.org](https://nodejs.org/en/download), or
with `brew install node` if you use Homebrew.

### Linux

The Node.js of your distribution is often older than version 22; [nodejs.org](https://nodejs.org/en/download) has
instructions for a current one.

If `npm install --global` ends with `EACCES`, npm wants to write to a system folder. Choose a folder in your home directory,
and run the installation again:

```bash
npm config set prefix ~/.local
npm install --global https://github.com/Iansung8/roon-cli-kit/releases/latest/download/roon-cli-kit.tgz
```

If the shell then does not find `roon-cli`, add `~/.local/bin` to your `PATH`.

### Check Node.js

Close the terminal and open a new one, because windows that were already open do not know the new program. Then type:

```bash
node --version
```

The answer is a version number, which has to be `v22` or higher. Now go on with
[step 1 of the installation](../README.md#1-install-the-command).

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

Run the installation line again. It always gets the latest version:

```bash
npm install --global https://github.com/Iansung8/roon-cli-kit/releases/latest/download/roon-cli-kit.tgz
```

`roon-cli --version` shows the version you have. Your configuration file and the run logs stay as they are.

## Remove

```bash
npm uninstall --global roon-cli-kit
```

Your configuration file and the run logs stay on the computer, in `%APPDATA%\roon-cli` on Windows and in
`~/.config/roon-cli` on other systems. Delete this folder too if you do not need them any more. Without the run logs,
`log undo` cannot take earlier changes back.
