<!-- Copy this into the instructions of your agent, such as AGENTS.md or CLAUDE.md. -->

# Working with roon-cli

- Use `roon-cli` for the Roon library and for playback. `roon-cli --help` lists all commands, and
  `roon-cli <command> --help` explains one with examples and the members of its JSON output.
- No command asks questions or opens an editor. If one says `No Core configured`, or cannot reach the Core at its address,
  run `roon-cli core discover --save`; it writes the configuration file.
- Add `--json` and read stdout. Messages on stderr are for people.
- In Windows PowerShell, run this first in every session. Otherwise letters such as é or 夜 are damaged in both directions:
  `[Console]::OutputEncoding = $OutputEncoding = [Text.UTF8Encoding]::new($false)`
- Refer to albums and tracks by id. Get album ids from `album list --query "..." --json` and track ids from
  `album show <albumId> --json`.
- Commands marked `*` in the help change the library. Run them with `--dry-run` first, show the user what would change, and
  run them again without it after the user agrees.
- Before merging albums, clearing all edits, or identifying an album for the first time, ask the user whether to run
  `backup create`. Only a Roon backup can undo these.
- Commands marked `!` control playback. Start music or raise the volume only when the user asks for it.
- For more than a few changes, use one plan with `batch run`, so that the user can review everything at once. `--input -` reads
  the plan from stdin, and `batch run --help` shows its format.
- Exit code `1` means that nothing was changed: read `error.message`, fix the cause and try again. Exit code `3` means that
  the library may have changed: look at the current state, for example with `album show`, and tell the user.
- `log list` shows what was changed, and `log undo <run>` takes a run back.
- Findings of the kind `review` are decisions for the user.
