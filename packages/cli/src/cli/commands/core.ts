import { scannable } from '../../application/actions/storage';
import { CoreReader, StorageLocation } from '../../application/ports';
import { DiscoveredCore } from '../../adapters/roon/discovery';
import { writeFile } from '../../artifacts/files';
import { ExitCode, PreconditionError, UsageError } from '../../domain/errors';
import { plural } from '../../domain/text';
import { DRY_RUN, command } from '../command';
import { backupView, historyView, storageView } from '../render/views';
import { table } from '../render/table';

const DEFAULT_RESCAN_WAIT_MS = 30 * 60_000;

const coresView = (cores: readonly DiscoveredCore[]) => (cores.length
  ? cores.map((c) => table([['name', c.name], ['host', c.host], ['version', c.version], ['broker id', c.brokerId]])).join('\n\n')
  : 'No Core answered. Pass --host when it is on another subnet or behind a VPN.');

/** The named location, or the only one that is enabled. */
async function chooseLocation(reader: CoreReader, id: string | undefined): Promise<StorageLocation> {
  const all = await reader.storage();
  const hits = id === undefined ? all.filter((l) => l.enabled) : all.filter((l) => l.locationId === id.toLowerCase());
  if (hits.length !== 1) {
    throw new PreconditionError('location_required', id === undefined
      ? `The Core has ${hits.length} enabled storage locations; choose one with --location (see "storage list").`
      : `Storage location ${id} does not exist (see "storage list").`);
  }
  return hits[0];
}

const locationOption = { type: 'string', value: '<id>', description: 'Storage location from "storage list". Only needed when several are enabled' } as const;

const changePattern = (op: 'add' | 'remove') => command({
  path: `storage ignore ${op}`, summary: op === 'add' ? 'Ignore files whose path contains a text' : 'Stop ignoring a path', access: 'write', verified: 'L2',
  details: [
    op === 'add'
      ? 'Roon looks for the pattern anywhere in the path, as plain text. "/Incoming/" matches every folder with that name, and "/." matches every file and folder whose name starts with a dot.'
      : 'The pattern has to be written exactly as "storage ignore list" shows it.',
    op === 'add' ? 'Files that match leave the library at the next scan. The files themselves stay on disk.' : 'The files come back into the library at the next scan.',
  ],
  positionals: [{ name: 'pattern', type: 'string', required: true, description: 'Part of a path as the Core sees it' }], options: { location: locationOption, ...DRY_RUN },
  examples: [{ run: `storage ignore ${op} "/Incoming/"`, note: op === 'add' ? 'Leave out every folder named Incoming' : 'Scan the folders named Incoming again' }],
}, async (ctx, o, [raw]) => {
  const pattern = ctx.corePath(raw);
  await ctx.execute({
    command: `storage ignore ${op}`, dryRun: o['dry-run'],
    steps: async (s) => [{ type: 'storage.ignore', locationId: (await chooseLocation(s.reader, o.location)).locationId, op, pattern }],
  });
});

export const coreCommands = [
  command({
    path: 'core discover', summary: 'Find Roon Cores on the network', access: 'read', verified: 'L1', positionals: [],
    details: [
      'Prints the address and the broker id that the configuration needs. Works without a configuration file. Exits with 1 when no Core answers.',
      'With --save, they are written to the configuration file: the one in use, or a new one in the configuration folder of your user account. Other settings in the file stay. When several Cores answer, nothing is saved; choose one with --host.',
    ],
    options: {
      host: { type: 'string', value: '<address>', description: 'Ask this machine only, for example across a VPN or another subnet' },
      wait: { type: 'duration', value: '<time>', description: 'How long to collect answers, for example 10s (default 3s)' },
      save: { type: 'flag', description: 'Write the Core that was found to the configuration file' },
    },
    examples: [{ run: 'core discover', note: 'Ask all networks this machine is connected to' }, { run: 'core discover --save', note: 'Set up roon-cli for the Core that is found' }, { run: 'core discover --host 192.0.2.10', note: 'Ask one machine' }],
    returns: '`{ cores: [{ name, host, port, version, brokerId }], savedTo }`; `savedTo` is the path of the configuration file, or `null` when nothing was saved',
  }, async (ctx, o) => {
    const cores = await ctx.discover({ waitMs: o.wait ?? 3000, host: o.host });
    if (o.save && cores.length > 1) {
      throw new PreconditionError('several_cores', `${cores.length} Cores answered: ${cores.map((c) => `${c.name ?? 'unnamed'} (${c.host})`).join(', ')}. Choose one with --host.`);
    }
    const savedTo = o.save && cores.length ? ctx.saveCore(cores[0]) : null;
    ctx.result({ cores, savedTo }, () => [coresView(cores), ...(savedTo === null ? [] : [`Saved to ${savedTo}`])].join('\n'));
    if (!cores.length) ctx.exitCode = ExitCode.Failed;
  }),

  command({
    path: 'library export', summary: 'Save a spreadsheet of the whole library', access: 'read', verified: 'L1', positionals: [],
    details: ['This is the Excel file that Roon\'s own export creates. An existing file is replaced.'],
    options: { out: { type: 'path', value: '<file.xlsx>', required: true, description: 'File to write' } },
    examples: [{ run: 'library export --out library.xlsx', note: 'Write library.xlsx to the current folder' }],
    returns: '`{ file, bytes, format }`',
  }, async (ctx, o) => {
    const { data, extension } = await ctx.withCore((s) => s.reader.exportLibrary(), { slow: true });
    writeFile(o.out, data);
    ctx.result({ file: o.out, bytes: data.length, format: extension }, () => `Wrote ${o.out} (${data.length} bytes, ${extension}).`);
  }),
  command({
    path: 'history list', summary: 'List recently played tracks, newest first', access: 'read', verified: 'L1', positionals: [],
    details: ['The second column is how much of the track was played.'],
    options: { limit: { type: 'integer', value: '<n>', description: 'Number of plays (default 50)' } },
    examples: [{ run: 'history list --limit 200', note: 'The last 200 plays' }],
    returns: 'one line per play: `{ playedAt, title, artist, album, completionPercent, trackId }`',
  }, async (ctx, o) => {
    const h = await ctx.withCore((s) => s.reader.history(o.limit ?? 50));
    if (h.skipped) ctx.progress(`Left out ${plural(h.skipped, 'play')} without a title.`);
    ctx.stream(h.entries, () => historyView(h.entries));
  }),

  command({
    path: 'backup status', summary: 'Show when the last backup was made and where backups go', access: 'read', verified: 'L1', positionals: [], options: {},
    examples: [{ run: 'backup status', note: 'Last successful backup, last failure, and destinations' }],
    returns: '`{ lastSuccessAt, lastFailureAt, running: { stage, percent }, destinations: [{ path, intervalHours, kept }] }`; `running` is `null` when no backup is running',
  }, async (ctx) => {
    const status = await ctx.withCore((s) => s.reader.backupStatus());
    ctx.result(status, () => backupView(status));
  }),
  command({
    path: 'backup create', summary: 'Make a Roon backup now and wait until it is done', access: 'write', verified: 'L2', positionals: [],
    details: [
      'The backup goes to the first scheduled backup destination in Roon, so one has to be set up under Settings > Backups.',
      'It takes several minutes. Roon disconnects all its clients, including the app on your phone, until the backup is done.',
      'Exit code 0 means that the backup succeeded, so "backup create && ..." runs the next command only then.',
    ],
    options: { timeout: { type: 'duration', value: '<time>', description: 'Stop waiting after this time (default 15m). The backup itself goes on' }, ...DRY_RUN },
    examples: [{ run: 'backup create', note: 'Back up and wait' }],
  }, (ctx, o) => ctx.execute({ command: 'backup create', steps: [{ type: 'backup.create' }], dryRun: o['dry-run'], backupTimeoutMs: o.timeout })),

  command({
    path: 'storage list', summary: 'List watched folders with their last scan and ignore patterns', access: 'read', verified: 'L1', positionals: [], options: {},
    examples: [{ run: 'storage list', note: 'Shows the location ids that --location takes' }],
    returns: '`{ locations: [{ locationId, name, enabled, online, lastScanAt, musicFiles, ignorePatterns }] }`',
  }, async (ctx) => {
    const locations = await ctx.withCore((s) => s.reader.storage());
    ctx.result({ locations }, () => storageView(locations));
  }),
  command({
    path: 'storage rescan', summary: 'Scan the watched folders for new and changed files', access: 'write', verified: 'L2', positionals: [],
    details: ['Starts the scan and returns. With --wait the command ends when every folder has finished, so the new files are in the library.'],
    options: {
      wait: { type: 'flag', description: 'Wait until the scan is done' },
      timeout: { type: 'duration', value: '<time>', description: 'With --wait, stop waiting after this time (default 30m)' }, ...DRY_RUN,
    },
    examples: [{ run: 'storage rescan --wait', note: 'Scan, and continue when new files are in the library' }],
  }, async (ctx, o) => {
    if (o.timeout !== undefined && !o.wait) throw new UsageError('--timeout needs --wait.');
    await ctx.execute({
      command: 'storage rescan', dryRun: o['dry-run'], lock: false,
      steps: async (s) => [{ type: 'storage.rescan', locationIds: (await s.reader.storage()).filter(scannable).map((l) => l.locationId) }],
      rescanWaitMs: o.wait ? o.timeout ?? DEFAULT_RESCAN_WAIT_MS : 0,
    });
  }),
  command({
    path: 'storage ignore list', summary: 'List the ignore patterns of a watched folder', access: 'read', verified: 'L1', positionals: [], options: { location: locationOption },
    examples: [{ run: 'storage ignore list', note: 'One pattern per line' }],
    returns: '`{ locationId, ignorePatterns: [text] }`',
  }, async (ctx, o) => {
    const l = await ctx.withCore((s) => chooseLocation(s.reader, o.location));
    if (l.ignorePatterns === null) throw new PreconditionError('patterns_unreadable', 'The Core did not report the ignore patterns.');
    const patterns = l.ignorePatterns;
    ctx.result({ locationId: l.locationId, ignorePatterns: patterns }, () => patterns.join('\n'));
  }),
  changePattern('add'),
  changePattern('remove'),
];
