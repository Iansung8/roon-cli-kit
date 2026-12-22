import * as fs from 'fs';
import * as path from 'path';
import { main } from '../../src/cli/main';
import { AlbumInfo } from '../../src/domain/contracts';
import { CORE_ID, FakeClock, FakeCore } from './fake-core';

export const ROOT = path.join(__dirname, '..', '..', '..', '..');
export const EXAMPLES = path.join(ROOT, 'docs', 'examples');

const VERSION = (JSON.parse(fs.readFileSync(path.join(ROOT, 'packages', 'cli', 'package.json'), 'utf8')) as { version: string }).version;

/** The library that all examples in the documentation use. */
export function exampleCore(clock = new FakeClock()): FakeCore {
  const rows = fs.readFileSync(path.join(EXAMPLES, 'snapshot.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { kind: string } & AlbumInfo);
  const albums = rows.filter((r) => r.kind === 'album');
  for (const a of albums) Reflect.deleteProperty(a, 'kind');
  const core = new FakeCore(clock, albums);
  const tracks = [1201, 1202].map((id) => core.albums.get(String(id))!.tracks);
  core.editionsById.set('50201', [{
    editionId: '50201', title: 'Paper Lanterns', confidence: 100,
    tracks: tracks[0].map((t) => ({ metadataTrackId: t.metadataTrackId ?? `60${t.trackId}`, title: t.title ?? '', disc: 1, trackNumber: t.trackNumber ?? 0, seconds: t.seconds })),
  }]);
  core.reader.searchReleases = () => Promise.resolve([{ editionId: '50201', title: 'Paper Lanterns', artist: 'Mira Sample' }]);
  core.streaming.set('3001', { albumId: '3001', title: 'Glass Harbor', artist: 'Mira Sample', source: 'qobuz', libraryAlbumId: null });
  core.reader.history = () => Promise.resolve({
    total: 1, skipped: 0, entries: [{ playedAt: '2026-01-01T11:00:00.000Z', title: 'Low Tide', artist: 'The Example Trio', album: 'Harbor Lights', completionPercent: 100, trackId: '2101' }],
  });
  core.onReconnect = () => { core.backup.lastSuccessAt = clock.now().toISOString(); core.locations[0].lastScanAt = clock.now().toISOString(); };
  core.folders = [['Moods']];
  core.addPlaylist('28010000000000000000000000000000000a', 'Evening', [
    { itemId: '7001', trackId: '2101', title: 'Low Tide', albumId: '1101', albumTitle: 'Harbor Lights' },
    { itemId: '7002', trackId: '2202', title: 'Paper Lanterns', albumId: '1201', albumTitle: 'Paper Lanterns' },
    { itemId: '7003', trackId: '2311', title: 'Part One', albumId: '1302', albumTitle: 'Signals', source: 'qobuz', libraryTrackId: '2301' },
  ], { folderPath: ['Moods'] });
  core.outputRows = [
    {
      outputId: 'a1', name: 'Desk', device: 'Example DAC', available: true, state: 'stopped', groupSize: 1, nowPlaying: null,
      volume: { scale: 'db', value: -20, min: -80, max: 0, step: 1 },
    },
    {
      outputId: 'b2', name: 'Kitchen', device: 'Example Speaker', available: true, state: 'playing', groupSize: 1, nowPlaying: { title: 'Kite String', trackId: '2201', queueItemId: '8001' },
      volume: { scale: 'number', value: 25, min: 0, max: 100, step: 1 },
    },
  ];
  return core;
}

/** Words of a shell command, without quotes and comments. */
export const words = (line: string): string[] => [...line.replace(/\s#.*$/, '').replace('"$id"', '1101').matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);

/** Put the files that the examples name into a folder, which then is the current one. */
export function prepareExamples(dir: string): void {
  fs.cpSync(EXAMPLES, dir, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'roon-cli.example.json'), path.join(dir, 'roon-cli.json'));
  process.chdir(dir);
}

/** Runs commands in the current folder against a fresh example library, and returns what they print to stdout. */
export function exampleSession(): (argv: string[]) => Promise<string> {
  const dir = process.cwd();
  fs.rmSync('roon-cli-data', { recursive: true, force: true });
  const core = exampleCore();
  let ids = 0;
  const newId = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`;
  const discover = () => Promise.resolve([{ name: 'Music Server', host: '192.0.2.10', port: 9332, version: '2.76 (build 1736) production', brokerId: CORE_ID }]);
  return async (argv) => {
    const out: string[] = [];
    await main(argv, { cwd: dir, home: dir, hostname: 'test', platform: process.platform, env: { ROON_HOST: '192.0.2.10', ROON_SERVER_BROKER_ID: CORE_ID } }, {
      out: (s) => out.push(s), err: () => undefined, readStdin: () => '',
    }, VERSION, { clock: core.clock, connect: () => Promise.resolve(core), newId, discover });
    // The path of the configuration file, as it is for a reader.
    return out.join('\n').replaceAll(path.join(dir, 'roon-cli.json'), '~/.config/roon-cli/roon-cli.json');
  };
}
