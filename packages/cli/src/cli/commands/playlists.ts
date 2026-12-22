import { Step } from '../../application/executor';
import { ControlResult, albumRequest, play, playlistRequest, requireOutput, setVolume, tracksRequest, transport } from '../../application/playback';
import { CoreReader, CoreSession, PlaylistSummary, TransportCommand } from '../../application/ports';
import { ExitCode, PreconditionError, UsageError } from '../../domain/errors';
import { PositionalSpec } from '../args';
import { DRY_RUN, command } from '../command';
import { Context } from '../context';
import { controlView, entriesView, outputsView, playlistsView } from '../render/views';

const playlistArg = { name: 'playlist', type: 'string', required: true, description: 'Name, folder path such as "Moods/Evening", or id' } as const satisfies PositionalSpec;
const outputOption = { type: 'string', value: '<name>', required: true, description: 'Output name or id from "output list"' } as const;
const playOptions = {
  output: outputOption, volume: { type: 'number', value: '<level>', description: 'Set the volume of the output first' }, shuffle: { type: 'flag', description: 'Play in random order' },
} as const;
const PLAY_DETAILS = 'Replaces the current queue. When the output is grouped, the whole group plays, and --volume changes the named output. If the volume cannot be confirmed, nothing is played.';
const CONTROL_RESULT = 'a [playback result](data-formats.md#playback-result)';

/** A playlist by id, folder path or name. Whatever is given has to fit exactly one playlist; parts of names never match. */
async function requirePlaylist(reader: CoreReader, nameOrPath: string): Promise<PlaylistSummary> {
  const all = await reader.playlists();
  const wanted = nameOrPath.normalize('NFC');
  const path = (p: PlaylistSummary) => [...p.folderPath, p.name].join('/').normalize('NFC');
  const hits = all.filter((p) => p.playlistId === wanted.toLowerCase() || path(p) === wanted || p.name.normalize('NFC') === wanted);
  if (hits.length === 1) return hits[0];
  throw new PreconditionError('playlist_not_found', hits.length
    ? `${hits.length} playlists fit "${nameOrPath}"; use the id: ${hits.map((p) => `${p.playlistId} (${path(p)})`).join(', ')}.`
    : `There is no playlist "${nameOrPath}" (see "playlist list").`);
}

/** Playback has no execution record, so the exit code carries whether the request took effect. */
function reportControl(ctx: Context, r: ControlResult): void {
  ctx.result(r, () => controlView(r));
  if (r.steps.some((s) => s.status === 'unverified')) ctx.exitCode = ExitCode.StateUnknown;
  else if (r.steps.some((s) => s.status === 'failed')) ctx.exitCode = r.steps.some((s) => s.status === 'verified') ? ExitCode.StateUnknown : ExitCode.Failed;
}

const TRANSPORT: Record<TransportCommand, { summary: string; details?: string }> = {
  play: { summary: 'Play what is in the queue' },
  pause: { summary: 'Pause playback' },
  resume: { summary: 'Continue after a pause' },
  stop: { summary: 'Stop playback' },
  next: { summary: 'Skip to the next track' },
  previous: { summary: 'Go back to the previous track', details: 'Roon may restart the current track instead. The command then exits with 3, because the track did not change.' },
};

export const playlistCommands = [
  command({
    path: 'playlist list', summary: 'List all playlists', access: 'read', verified: 'L1', positionals: [], options: {},
    details: ['Shows the id, kind, number of tracks and folder path. Playlists of the kind "roon" were created in Roon and can be changed. Those synced from a streaming service can only be read and played.'],
    examples: [{ run: 'playlist list', note: 'Playlists in all folders' }],
    returns: '`{ playlists }`, a list of [playlists](data-formats.md#playlist)',
  }, async (ctx) => {
    const playlists = await ctx.withCore((s) => s.reader.playlists());
    ctx.result({ playlists }, () => playlistsView(playlists));
  }),
  command({
    path: 'playlist items', summary: 'List the tracks of a playlist', access: 'read', verified: 'L1', positionals: [playlistArg], options: {},
    details: ['The columns are position, track id, album id, source and title. "library" as the source means that the track is in your library; a service name means that it is streamed. "qobuz, in library" is streamed although your library has the same recording.'],
    examples: [{ run: 'playlist items "Evening"', note: 'By name' }, { run: 'playlist items "Moods/Evening"', note: 'By folder path, when two playlists have the same name' }],
    returns: '`{ playlist, items }`: the [playlist](data-formats.md#playlist) and its [entries](data-formats.md#playlist-entry)',
  }, async (ctx, _o, [name]) => {
    const { playlist, items } = await ctx.withCore(async (s) => {
      const p = await requirePlaylist(s.reader, name);
      return { playlist: p, items: await s.reader.playlistEntries(p.playlistId) };
    });
    ctx.result({ playlist, items }, () => entriesView(playlist, items));
  }),
  command({
    path: 'playlist create', summary: 'Create a playlist', access: 'write', verified: 'L2',
    details: ['Takes library tracks, in the order given; the same track may appear several times. Without tracks the playlist is empty. Fails when the folder already has a playlist of that name.'],
    positionals: [
      { name: 'name', type: 'string', required: true, description: 'Name of the new playlist' },
      { name: 'trackId', type: 'id', required: false, variadic: true, description: 'Tracks, by id from "album show"' },
    ],
    options: {
      folder: { type: 'string', value: '<path>', description: 'Existing playlist folder, for example "Moods" or "Moods/Late". New folders are created in Roon' },
      description: { type: 'string', value: '<text>', description: 'Description shown in Roon' }, ...DRY_RUN,
    },
    examples: [{ run: 'playlist create "Evening" 2101 2102 2111', note: 'A playlist with three tracks' }, { run: 'playlist create "Evening" --folder "Moods"', note: 'An empty playlist in a folder' }],
  }, async (ctx, o, [name, ...trackIds]) => {
    const folderPath = o.folder?.split('/').filter((x) => x !== '');
    await ctx.execute({ command: 'playlist create', steps: [{ type: 'playlist.create', name, trackIds, folderPath, description: o.description }], dryRun: o['dry-run'] });
  }),
  command({
    path: 'playlist add', summary: 'Add tracks to a playlist', access: 'write', verified: 'L2',
    details: ['The tracks go to the end, or to the position given by --at. Later tracks move down.'],
    positionals: [playlistArg, { name: 'trackId', type: 'id', required: true, variadic: true, description: 'Library tracks, by id from "album show"' }],
    options: { at: { type: 'integer', value: '<position>', description: 'Position of the first new track, starting at 1' }, ...DRY_RUN },
    examples: [{ run: 'playlist add "Evening" 2112', note: 'Add a track at the end' }, { run: 'playlist add "Evening" 2112 --at 1', note: 'Add it as the first track' }],
  }, async (ctx, o, [name, ...trackIds]) => {
    await ctx.execute({
      command: 'playlist add', dryRun: o['dry-run'],
      steps: async (s) => [{ type: 'playlist.addTracks', playlistId: (await requirePlaylist(s.reader, name)).playlistId, trackIds, position: o.at }],
    });
  }),
  command({
    path: 'playlist remove', summary: 'Remove tracks from a playlist', access: 'write', verified: 'L2',
    details: ['Takes positions, because the same track can appear several times. All positions refer to the playlist as "playlist items" shows it now, so several can be removed in one call.'],
    positionals: [playlistArg, { name: 'position', type: 'integer', required: true, variadic: true, description: 'Positions from "playlist items", starting at 1' }], options: DRY_RUN,
    examples: [{ run: 'playlist remove "Evening" 3', note: 'Remove the third track' }, { run: 'playlist remove "Evening" 1 4 5 --dry-run', note: 'See which three tracks these are' }],
  }, async (ctx, o, [name, ...raw]) => {
    const positions = raw.map(Number);
    if (new Set(positions).size !== positions.length) throw new UsageError('A position is given more than once.');
    const find = async (s: CoreSession): Promise<Step[]> => {
      const p = await requirePlaylist(s.reader, name);
      const items = await s.reader.playlistEntries(p.playlistId);
      const wrong = positions.filter((n) => n > items.length);
      if (wrong.length) throw new PreconditionError('entry_not_found', `"${p.name}" has ${items.length} tracks; position ${wrong.join(', ')} does not exist.`);
      return [{ type: 'playlist.removeEntries', playlistId: p.playlistId, itemIds: positions.map((n) => items[n - 1].itemId) }];
    };
    await ctx.execute({ command: 'playlist remove', steps: find, dryRun: o['dry-run'] });
  }),
  command({
    path: 'playlist delete', summary: 'Delete a playlist', access: 'write', verified: 'L2', positionals: [playlistArg], options: DRY_RUN,
    details: ['"log undo" creates it again when all its tracks are in the library. The run log keeps the complete list in any case.'],
    examples: [{ run: 'playlist delete "Evening"', note: 'Delete the playlist; its tracks stay in the library' }],
  }, async (ctx, o, [name]) => {
    await ctx.execute({ command: 'playlist delete', steps: async (s) => [{ type: 'playlist.delete', playlistId: (await requirePlaylist(s.reader, name)).playlistId }], dryRun: o['dry-run'] });
  }),
  command({
    path: 'playlist replace-with-library', summary: 'Swap streaming tracks for the same recordings in your library', access: 'write', verified: 'L2', positionals: [playlistArg], options: DRY_RUN,
    details: ['Useful after you bought albums that a playlist streams. Finds the matching tracks itself, keeps the order, and leaves entries alone that the library does not have. An old entry is removed once its replacement is in place.'],
    examples: [{ run: 'playlist replace-with-library "Evening" --dry-run', note: 'See which entries would be swapped' }, { run: 'playlist replace-with-library "Evening"', note: 'Swap them' }],
  }, async (ctx, o, [name]) => {
    await ctx.execute({
      command: 'playlist replace-with-library', dryRun: o['dry-run'],
      steps: async (s) => [{ type: 'playlist.replaceWithLibrary', playlistId: (await requirePlaylist(s.reader, name)).playlistId }],
    });
  }),
];

export const playbackCommands = [
  command({
    path: 'album play', summary: 'Play an album', access: 'control', verified: 'L2', details: [PLAY_DETAILS],
    positionals: [{ name: 'albumId', type: 'id', required: true, description: 'Library album from "album list"' }], options: playOptions,
    examples: [{ run: 'album play 1101 --output "Desk"', note: 'From the first track' }], returns: CONTROL_RESULT,
  }, async (ctx, o, [albumId]) => {
    reportControl(ctx, await ctx.withCore(async (s) => play(s, ctx.clock, o.output, await albumRequest(s, albumId, o), o)));
  }),
  command({
    path: 'track play', summary: 'Play one or more tracks', access: 'control', verified: 'L2', details: [PLAY_DETAILS],
    positionals: [{ name: 'trackId', type: 'id', required: true, variadic: true, description: 'Library tracks from "album show", in playing order' }], options: playOptions,
    examples: [{ run: 'track play 2101 2111 --output "Desk"', note: 'Two tracks, one after the other' }], returns: CONTROL_RESULT,
  }, async (ctx, o, trackIds) => {
    reportControl(ctx, await ctx.withCore(async (s) => play(s, ctx.clock, o.output, await tracksRequest(s, trackIds, o), o)));
  }),
  command({
    path: 'playlist play', summary: 'Play a playlist', access: 'control', verified: 'L2', details: [PLAY_DETAILS], positionals: [playlistArg],
    options: { ...playOptions, from: { type: 'string', value: '<n|title>', description: 'Start at this position, or at the track with this title' } },
    examples: [{ run: 'playlist play "Evening" --output "Desk"', note: 'From the first track' }, { run: 'playlist play "Evening" --output "Desk" --from 5 --volume -30', note: 'Set the volume to -30 dB, then start at track 5' }],
    returns: CONTROL_RESULT,
  }, async (ctx, o, [name]) => {
    reportControl(ctx, await ctx.withCore(async (s) => play(s, ctx.clock, o.output, await playlistRequest(s, await requirePlaylist(s.reader, name), o), o)));
  }),

  command({
    path: 'output list', summary: 'List audio outputs with their volume and what they play', access: 'read', verified: 'L1', positionals: [], options: {},
    details: ['An output is one audio device in Roon. Outputs that are grouped in Roon share one zone and play together; the group column then shows how many others there are.'],
    examples: [{ run: 'output list', note: 'Shows the names that --output takes' }],
    returns: '`{ outputs }`, a list of [outputs](data-formats.md#output)',
  }, async (ctx) => {
    const outputs = await ctx.withCore((s) => s.playback.outputs());
    ctx.result({ outputs }, () => outputsView(outputs));
  }),
  command({
    path: 'output volume', summary: 'Set the volume of an output', access: 'control', verified: 'L2', options: { output: outputOption },
    details: ['Every output has its own scale, which "output list" shows with its limits: dB, where 0 is loudest, or plain numbers such as 0 to 100.'],
    positionals: [{ name: 'level', type: 'number', required: true, description: 'New volume on the scale of the output' }],
    examples: [{ run: 'output volume -30 --output "Desk"', note: 'An output that uses dB' }, { run: 'output volume 25 --output "Kitchen"', note: 'An output that uses 0 to 100' }],
    returns: CONTROL_RESULT,
  }, async (ctx, o, [level]) => {
    reportControl(ctx, await ctx.withCore(async (s) => setVolume(s, ctx.clock, await requireOutput(s, o.output), Number(level))));
  }),
  ...(Object.keys(TRANSPORT) as TransportCommand[]).map((action) => command({
    path: `zone ${action}`, summary: TRANSPORT[action].summary, details: TRANSPORT[action].details === undefined ? undefined : [TRANSPORT[action].details],
    access: 'control', verified: 'L2', positionals: [], options: { output: outputOption },
    examples: [{ run: `zone ${action} --output "Desk"`, note: TRANSPORT[action].summary }], returns: CONTROL_RESULT,
  }, async (ctx, o) => {
    reportControl(ctx, await ctx.withCore(async (s) => transport(s, ctx.clock, await requireOutput(s, o.output), action)));
  })),
];
