import { Command } from './command';
import { albumCommands } from './commands/albums';
import { auditCommands } from './commands/audit';
import { coreCommands } from './commands/core';
import { playbackCommands, playlistCommands } from './commands/playlists';

/** Every group of commands, in the order help and the reference show them. */
export const GROUPS = {
  core: 'Find your Roon Core.',
  album: 'Find albums, join and identify them, choose versions, and play them. An album id comes from "album list".',
  track: 'Change titles and play single tracks. A track id comes from "album show".',
  release: 'Look up releases in Roon\'s own database, to identify albums with them.',
  playlist: 'Create, change and play playlists. A playlist is named by its name, its folder path or its id.',
  output: 'List audio outputs and set their volume. Every playback command names its output with --output.',
  zone: 'Control what is playing. The command goes to the zone of the output, so grouped outputs follow together.',
  storage: 'Watched folders of the Core: scan them and choose what to ignore.',
  backup: 'Roon\'s own backups.',
  library: 'Export the library.',
  history: 'What was played.',
  audit: 'Find split albums and duplicates in the whole library. Each step reads the file of the one before: snapshot, findings, plan.',
  batch: 'Run many changes from one file.',
  log: 'See, export and undo what roon-cli has changed.',
} as const;

const all: readonly Command[] = [...coreCommands, ...albumCommands, ...playlistCommands, ...playbackCommands, ...auditCommands];
export const groupOf = (c: Command): string => c.path.split(' ')[0];

/** Every command, in the order of its group. */
export const COMMANDS: readonly Command[] = Object.keys(GROUPS).flatMap((g) => all.filter((c) => groupOf(c) === g));

/** The command with the longest path that starts the given words. */
export function findCommand(words: readonly string[]): { command: Command; rest: string[] } | null {
  for (let n = Math.min(3, words.length); n > 0; n--) {
    const path = words.slice(0, n).join(' ');
    const command = COMMANDS.find((c) => c.path === path);
    if (command) return { command, rest: words.slice(n) };
  }
  return null;
}
