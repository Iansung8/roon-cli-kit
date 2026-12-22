import { CliError, PreconditionError, UsageError, messageOf } from '../domain/errors';
import { requireAlbum, requireProfile } from './actions/albums';
import { requireTracks } from './actions/playlists';
import { Clock, CoreSession, OutputInfo, Playable, PlaybackOutcome, PlaylistEntry, PlaylistSummary, RpcOutcome, TransportCommand } from './ports';

/** Outcome of one playback request. Playback is not logged. */
export type ControlStep = {
  step: 'volume' | 'zone' | 'play';
  requested: string | number;
  status: 'verified' | 'unverified' | 'failed';
  message?: string;
};
export type ControlResult = { schemaVersion: 1; output: string; steps: ControlStep[]; before: OutputInfo; after: OutputInfo | null };

const POLL_MS = 250;
/** Skipping to a file on a busy network share can take several seconds. */
const POLL_ATTEMPTS = 60;

export async function requireOutput(session: CoreSession, name: string): Promise<OutputInfo> {
  const outputs = await session.playback.outputs();
  const byId = outputs.filter((o) => o.outputId === name);
  const hits = byId.length ? byId : outputs.filter((o) => o.name === name);
  if (hits.length !== 1) {
    const known = outputs.map((o) => `"${o.name}"`).join(', ') || 'none';
    throw new PreconditionError('output_not_found', hits.length
      ? `${hits.length} outputs are named "${name}"; use the id: ${hits.map((o) => o.outputId).join(', ')}.`
      : `There is no output "${name}". Available: ${known}.`);
  }
  return hits[0];
}

/** A negative value is only meaningful in dB; on a 0-100 scale it would be a misread request. */
export function checkVolume(o: OutputInfo, value: number): void {
  if (!Number.isFinite(value)) throw new UsageError('The volume must be a number.');
  const { scale, min, max, step } = o.volume;
  if (scale === 'none' || min === null || max === null) throw new PreconditionError('volume_not_adjustable', `The volume of "${o.name}" cannot be set.`);
  if (value < min || value > max) {
    throw new PreconditionError('volume_out_of_range', `"${o.name}" accepts ${min} to ${max}${scale === 'db' ? ' dB' : ''}; got ${value}.`);
  }
  const steps = step ? (value - min) / step : 0;
  if (Math.abs(steps - Math.round(steps)) > 1e-6) throw new PreconditionError('volume_step', `"${o.name}" changes its volume in steps of ${step ?? '?'}; got ${value}.`);
}

/**
 * Send one request and look for its effect. A CliError means that nothing was sent; any other error happened after
 * sending, so the effect is unknown and must not be reported as a plain failure.
 */
async function act(
  session: CoreSession, clock: Clock, output: OutputInfo, step: Pick<ControlStep, 'step' | 'requested'>, send: () => Promise<RpcOutcome & Partial<PlaybackOutcome>>, reached: (o: OutputInfo, replaced: string | null | undefined) => boolean,
  attempts: (replaced: string | null | undefined) => number = () => POLL_ATTEMPTS,
): Promise<{ step: ControlStep; after: OutputInfo | null }> {
  let sent: RpcOutcome & Partial<PlaybackOutcome>;
  try {
    sent = await send();
  } catch (error) {
    if (error instanceof CliError) return { step: { ...step, status: 'failed', message: messageOf(error) }, after: null };
    return { step: { ...step, status: 'unverified', message: `The request was sent, but its result is unknown: ${messageOf(error)}` }, after: null };
  }
  try {
    if (!sent.ok) {
      // A rejected request never counts as done, even when the output happens to be in the requested state.
      const { output: after } = await poll(session, clock, output.outputId, () => true, 1);
      const same = after !== null && after.state === output.state && after.volume.value === output.volume.value && after.volume.scale === output.volume.scale
        && after.nowPlaying?.queueItemId === output.nowPlaying?.queueItemId && after.nowPlaying?.trackId === output.nowPlaying?.trackId;
      return { step: { ...step, status: same ? 'failed' : 'unverified', message: `The Core answered ${sent.status}${same ? '' : ', but the output changed'}.` }, after };
    }
    const now = await poll(session, clock, output.outputId, (o) => reached(o, sent.replaced), attempts(sent.replaced));
    if (now.ok) return { step: { ...step, status: 'verified' }, after: now.output };
    return { step: { ...step, status: 'unverified', message: 'The Core accepted the request but the new state was not seen.' }, after: now.output };
  } catch (error) {
    return { step: { ...step, status: 'unverified', message: `The request was sent, but reading back failed: ${messageOf(error)}` }, after: null };
  }
}

async function poll(session: CoreSession, clock: Clock, outputId: string, check: (o: OutputInfo) => boolean, attempts: number): Promise<{ ok: boolean; output: OutputInfo | null }> {
  let output: OutputInfo | null = null;
  for (let i = 0; i < attempts; i++) {
    output = (await session.playback.outputs()).find((o) => o.outputId === outputId) ?? null;
    if (output && check(output)) return { ok: true, output };
    await clock.sleep(POLL_MS);
  }
  return { ok: false, output };
}

export async function setVolume(session: CoreSession, clock: Clock, output: OutputInfo, value: number): Promise<ControlResult> {
  checkVolume(output, value);
  const r = await act(session, clock, output, { step: 'volume', requested: value }, () => session.playback.setVolume(output.outputId, value, output.volume), (o) => o.volume.value === value && o.volume.scale === output.volume.scale);
  return { schemaVersion: 1, output: output.name, steps: [r.step], before: output, after: r.after };
}

function requireZone(output: OutputInfo): void {
  if (output.state === null) throw new PreconditionError('no_zone', `"${output.name}" has no playback zone right now.`);
}

export async function transport(session: CoreSession, clock: Clock, output: OutputInfo, command: TransportCommand): Promise<ControlResult> {
  requireZone(output);
  // Skipping is recognised by another item of the queue, which needs to know the one before.
  const skip = command === 'next' || command === 'previous';
  const reached = (o: OutputInfo, replaced: string | null | undefined): boolean => {
    switch (command) {
      case 'play':
      case 'resume': return o.state === 'playing';
      case 'pause': return o.state === 'paused';
      case 'stop': return o.state === 'stopped';
      case 'next':
      case 'previous': return replaced != null && o.nowPlaying?.queueItemId != null && o.nowPlaying.queueItemId !== replaced;
    }
  };
  const r = await act(session, clock, output, { step: 'zone', requested: command }, () => session.playback.transport(output.outputId, command), reached, (replaced) => (skip && replaced == null ? 1 : POLL_ATTEMPTS));
  return { schemaVersion: 1, output: output.name, steps: [r.step], before: output, after: r.after };
}

/** The entry to start from: a 1-based position, an exact title, or a unique part of a title. */
export function startEntry(entries: readonly PlaylistEntry[], from: string): PlaylistEntry {
  if (/^\d+$/.test(from)) {
    const entry = entries.at(Number(from) - 1);
    if (Number(from) >= 1 && entry) return entry;
    throw new PreconditionError('track_not_found', `The playlist has ${entries.length} entries; position ${from} does not exist.`);
  }
  const wanted = from.normalize('NFC').toLowerCase();
  const title = (e: PlaylistEntry) => (e.title ?? '').normalize('NFC').toLowerCase();
  const exact = entries.filter((e) => title(e) === wanted);
  const hits = exact.length ? exact : entries.filter((e) => title(e).includes(wanted));
  if (hits.length !== 1) throw new PreconditionError('track_not_found', `${hits.length} entries match "${from}"; use the position instead.`);
  return hits[0];
}

export type PlayRequest = {
  what: Playable;
  /** Shown in the result. */
  name: string;
  trackIds: (string | null)[];
  /** The track that has to play first, or `any`. Null when it has no id, so that nothing can confirm it. */
  first: string | null;
};
const ANY = 'any';

/** Replace the queue of the output's zone and start playing. With `volume`, nothing starts unless that volume was confirmed. */
export async function play(session: CoreSession, clock: Clock, outputName: string, request: PlayRequest, options: { volume?: number; shuffle: boolean }): Promise<ControlResult> {
  // Looked up last: finding the music takes time, in which the output may change.
  const output = await requireOutput(session, outputName);
  requireZone(output);
  // What is played is recorded for a profile.
  await requireProfile(session.reader);
  const steps: ControlStep[] = [];
  if (options.volume !== undefined) {
    const volume = await setVolume(session, clock, output, options.volume);
    steps.push(...volume.steps);
    if (volume.steps[0].status !== 'verified') return { ...volume, steps };
  }
  const ids = new Set(request.trackIds);
  const r = await act(
    session, clock, output, { step: 'play', requested: request.name },
    () => session.playback.play(output.outputId, request.what, { shuffle: options.shuffle, volume: options.volume === undefined ? null : { scale: output.volume.scale, value: options.volume } }),
    (o, replaced) => {
      const now = o.nowPlaying;
      // The same track may have been playing before, so it has to be a new item of the queue.
      return o.state === 'playing' && now?.trackId != null && now.queueItemId !== null && replaced !== undefined && now.queueItemId !== replaced
        && (request.first === ANY ? ids.has(now.trackId) : now.trackId === request.first);
    },
  );
  return { schemaVersion: 1, output: output.name, steps: [...steps, r.step], before: output, after: r.after };
}

export async function playlistRequest(session: CoreSession, playlist: PlaylistSummary, options: { from?: string; shuffle: boolean }): Promise<PlayRequest> {
  const entries = await session.reader.playlistEntries(playlist.playlistId);
  if (!entries.length) throw new PreconditionError('playlist_empty', `"${playlist.name}" is empty.`);
  const from = options.from === undefined ? null : startEntry(entries, options.from);
  const first = from ?? entries[0];
  return {
    what: { kind: 'playlist', playlistId: playlist.playlistId, fromItemId: from?.itemId ?? null }, name: playlist.name,
    trackIds: entries.map((e) => e.trackId), first: options.shuffle && !from ? ANY : first.trackId,
  };
}

export async function albumRequest(session: CoreSession, albumId: string, options: { shuffle: boolean }): Promise<PlayRequest> {
  const album = await requireAlbum(session.reader, albumId);
  const order = [...album.tracks].sort((a, b) => (a.disc ?? 1) - (b.disc ?? 1) || (a.trackNumber ?? 0) - (b.trackNumber ?? 0));
  return { what: { kind: 'album', albumId }, name: album.title ?? albumId, trackIds: order.map((t) => t.trackId), first: options.shuffle ? ANY : order.at(0)?.trackId ?? null };
}

export async function tracksRequest(session: CoreSession, trackIds: string[], options: { shuffle: boolean }): Promise<PlayRequest> {
  const tracks = await requireTracks(session.reader, trackIds);
  const [first] = tracks;
  const name = `${first.title ?? first.trackId}${tracks.length > 1 ? ` and ${tracks.length - 1} more` : ''}`;
  return { what: { kind: 'tracks', trackIds }, name, trackIds, first: options.shuffle ? ANY : first.trackId };
}
