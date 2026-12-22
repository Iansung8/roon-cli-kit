import { requireAlbum } from '../../application/actions/albums';
import { findEditions, identifyAction } from '../../application/editions';
import { Step } from '../../application/executor';
import { CoreSession } from '../../application/ports';
import { albumsInFolder } from '../../application/snapshot';
import { AlbumInfo } from '../../domain/contracts';
import { UsageError } from '../../domain/errors';
import { NUMBERINGS, mergeAssignments } from '../../domain/merge';
import { toLocalPath } from '../../domain/paths';
import { plural } from '../../domain/text';
import { PositionalSpec } from '../args';
import { DRY_RUN, command } from '../command';
import { Context } from '../context';
import { albumView, albumsView, editionsView, foldersView, releasesView } from '../render/views';

const localFolders = (ctx: Context, a: AlbumInfo): string[] => a.folders.map((f) => toLocalPath(f, ctx.config.pathMappings)).filter((f) => f !== null);
const withLocal = (ctx: Context, a: AlbumInfo) => (ctx.config.pathMappings.length ? { ...a, localFolders: localFolders(ctx, a) } : a);

const albumIdArg = { name: 'albumId', type: 'id', required: true, description: 'Album id from "album list"' } as const satisfies PositionalSpec;
const byTitle = { type: 'flag', description: 'Pair files with release tracks by title and length. The default is by disc and track number' } as const;

const unique = (ids: readonly string[]) => { if (new Set(ids).size !== ids.length) throw new UsageError('An album id is given more than once.'); };

export const albumCommands = [
  command({
    path: 'album list', summary: 'Search albums in the library', access: 'read', verified: 'L1', positionals: [],
    details: ['This is where album ids come from. The source is "local" for files in your watched folders, or the name of a streaming service. All filters can be combined.'],
    options: {
      query: { type: 'string', value: '<text>', description: 'Text in the album title, artist or a track title, like the filter in Roon' },
      unidentified: { type: 'flag', description: 'Only albums that Roon has not identified' },
      favorite: { type: 'flag', description: 'Only favorites' },
      limit: { type: 'integer', value: '<n>', description: 'Number of albums to show (default 50). The first line tells how many there are in total' },
    },
    examples: [{ run: 'album list --query "Harbor Lights"', note: 'Find an album and its id' }, { run: 'album list --unidentified --limit 500', note: 'Albums that need identifying' }],
    returns: '`{ total, albums: [{ albumId, title, artist, source, libraryAlbumId }] }`',
  }, async (ctx, o) => {
    const r = await ctx.withCore((s) => s.reader.albums({ text: o.query, unidentified: o.unidentified, favorite: o.favorite, limit: o.limit ?? 50 }));
    ctx.result(r, () => albumsView(r.total, r.albums));
  }),
  command({
    path: 'album show', summary: 'Show everything about one album', access: 'read', verified: 'L1', positionals: [albumIdArg], options: {},
    details: ['Lists the format, the folders, other versions of the album, and every track with its position, length and track id. This is where track ids come from.', 'The position 2-01 is track 1 of disc 2. "(edited)" behind a title means that it was changed in Roon or with roon-cli.'],
    examples: [{ run: 'album show 1101', note: 'Tracks, folders and versions of album 1101' }],
    returns: 'an [album](data-formats.md#album)',
  }, async (ctx, _o, [id]) => {
    const album = await ctx.withCore((s) => requireAlbum(s.reader, id));
    ctx.result(withLocal(ctx, album), () => albumView(album, localFolders(ctx, album)));
  }),
  command({
    path: 'album find-in-folder', summary: 'Find the albums that have files in a folder', access: 'read', verified: 'L1',
    details: ['Compares the text with the file paths as the Core sees them. Looking through the whole library takes minutes for thousands of albums; --query limits it to albums that match a search.'],
    positionals: [{ name: 'folder', type: 'string', required: true, description: 'Part of the folder path' }],
    options: { query: { type: 'string', value: '<text>', description: 'Only look at albums that this search finds, as in "album list"' } },
    examples: [{ run: 'album find-in-folder "Incoming/Harbor Lights"', note: 'Search the whole library' }, { run: 'album find-in-folder "Incoming" --query "Harbor"', note: 'Only look at albums that match "Harbor"' }],
    returns: '`{ albums }`, a list of [albums](data-formats.md#album)',
  }, async (ctx, o, [raw]) => {
    const folder = ctx.corePath(raw);
    const albums = await ctx.withCore(async (s) => {
      const ids = await s.reader.albumIds(o.query);
      const found: AlbumInfo[] = [];
      for (const id of await albumsInFolder(s, ids, folder, ctx.progress)) found.push(await requireAlbum(s.reader, id));
      return found;
    });
    ctx.result({ albums: albums.map((a) => withLocal(ctx, a)) }, () => foldersView(albums));
  }),
  command({
    path: 'album merge', summary: 'Join albums that Roon split up into one', access: 'write', verified: 'L2',
    details: [
      'Moves the tracks of all given albums into a new album. With --into they move into an existing album instead, which keeps its id, its edits and the positions of its own tracks. Files on disk stay where they are.',
      '--numbering decides the new positions. `keep` uses the current disc and track numbers and fails when two tracks would share a position. `append` continues after the last track of the --into album. `disc-per-album` turns every given album into a disc of its own, in the order given.',
      'Only albums of local files can be merged. Going back needs a Roon backup.',
    ],
    positionals: [{ name: 'albumId', type: 'id', required: true, variadic: true, description: 'Albums to join: at least two, or at least one with --into' }],
    options: {
      into: { type: 'id', value: '<albumId>', description: 'Existing album that receives the tracks' },
      numbering: { type: 'choice', choices: NUMBERINGS, description: 'How the tracks are numbered (default keep)' }, ...DRY_RUN,
    },
    examples: [
      { run: 'album merge 1101 1102 --dry-run', note: 'See the new track order first' },
      { run: 'album merge 1101 1102 --numbering disc-per-album', note: 'Two discs that both start at track 1' },
      { run: 'album merge 1102 --into 1101 --numbering append', note: 'Add the tracks of 1102 at the end of 1101' },
    ],
  }, async (ctx, o, ids) => {
    unique(ids);
    const sourceIds = ids.filter((id) => id !== o.into);
    if (sourceIds.length < (o.into === undefined ? 2 : 1)) throw new UsageError('Give at least two albums, or one album and --into.');
    const find = async (s: CoreSession): Promise<Step[]> => {
      const target = o.into === undefined ? null : await requireAlbum(s.reader, o.into);
      const sources: AlbumInfo[] = [];
      for (const id of sourceIds) sources.push(await requireAlbum(s.reader, id));
      return [{ type: 'album.merge', targetAlbumId: o.into ?? null, assignments: mergeAssignments(sources, target, o.numbering ?? 'keep') }];
    };
    await ctx.execute({ command: 'album merge', steps: find, dryRun: o['dry-run'] });
  }),
  command({
    path: 'album identify', summary: 'Match an album with a release in Roon\'s database', access: 'write', verified: 'L2',
    details: [
      'The album gets the titles, credits and artwork of the release. Every file has to be paired with a track of the edition; otherwise nothing is changed.',
      'Without --edition, the command searches by title and artist, compares up to 8 releases and goes ahead when exactly one edition fits all tracks. Otherwise it fails and lists the candidates, so you can choose one with --edition.',
      'Going back to an earlier edition works with the same command. An album that was never identified only returns to that state by restoring a Roon backup.',
    ],
    positionals: [albumIdArg],
    options: { edition: { type: 'id', value: '<editionId>', description: 'Edition to use, from "release editions" or "release search"' }, 'by-title': byTitle, ...DRY_RUN },
    examples: [{ run: 'album identify 1202 --edition 50201 --dry-run', note: 'See how the files are paired with the release' }, { run: 'album identify 1202 --edition 50201', note: 'Apply this edition' }],
  }, async (ctx, o, [albumId]) => {
    await ctx.execute({
      command: 'album identify', dryRun: o['dry-run'],
      steps: async (s) => [identifyAction(albumId, await findEditions(s.reader, albumId, { editionId: o.edition, byTitle: o['by-title'] }), o.edition)],
    });
  }),
  command({
    path: 'album set-primary', summary: 'Choose which version of an album is shown', access: 'write', verified: 'L2',
    details: ['Roon shows the first album and hides the others behind it. They stay in the library and appear under "Versions" of the album. "album unhide" shows them as albums again.'],
    positionals: [
      { name: 'keepId', type: 'id', required: true, description: 'Album that stays visible' },
      { name: 'otherId', type: 'id', required: true, variadic: true, description: 'Albums to hide behind it' },
    ],
    options: DRY_RUN,
    examples: [{ run: 'album set-primary 1201 1202', note: 'Show 1201 and hide 1202 behind it' }],
  }, async (ctx, o, [primaryAlbumId, ...otherAlbumIds]) => {
    unique([primaryAlbumId, ...otherAlbumIds]);
    await ctx.execute({ command: 'album set-primary', steps: [{ type: 'album.setPrimary', primaryAlbumId, otherAlbumIds }], dryRun: o['dry-run'] });
  }),
  command({
    path: 'album unhide', summary: 'Show hidden versions as albums of their own again', access: 'write', verified: 'L2',
    details: ['"album show" of the visible album lists its hidden versions with their ids.'],
    positionals: [{ name: 'albumId', type: 'id', required: true, variadic: true, description: 'Hidden albums to show' }], options: DRY_RUN,
    examples: [{ run: 'album unhide 1202', note: 'Undo "album set-primary 1201 1202"' }],
  }, async (ctx, o, albumIds) => {
    unique(albumIds);
    await ctx.execute({ command: 'album unhide', steps: [{ type: 'album.unhide', albumIds }], dryRun: o['dry-run'] });
  }),
  command({
    path: 'album favorite', summary: 'Add an album to the favorites, or remove it', access: 'write', verified: 'L2', positionals: [albumIdArg],
    details: ['Favorites belong to a profile. On a Core with several profiles, set core.profileId in the configuration.'],
    usage: 'album favorite <albumId> (--on | --off)',
    options: { on: { type: 'flag', description: 'Make it a favorite' }, off: { type: 'flag', description: 'Remove it from the favorites' }, ...DRY_RUN },
    examples: [{ run: 'album favorite 1101 --on', note: 'Make album 1101 a favorite' }],
  }, async (ctx, o, [albumId]) => {
    if (o.on === o.off) throw new UsageError('Give either --on or --off.');
    await ctx.execute({ command: 'album favorite', steps: [{ type: 'album.favorite', albumId, value: o.on }], dryRun: o['dry-run'] });
  }),
  command({
    path: 'album add-to-library', summary: 'Add a streaming album to the library', access: 'write', verified: 'L2',
    details: ['The album gets a new id when it is added; the result shows it as libraryAlbumId. Removing it again is done in Roon.'],
    positionals: [{ ...albumIdArg, description: 'Id of the streaming album, for example from "playlist items"' }], options: DRY_RUN,
    examples: [{ run: 'album add-to-library 3001', note: 'Add album 3001' }],
  }, (ctx, o, [albumId]) => ctx.execute({ command: 'album add-to-library', steps: [{ type: 'album.addToLibrary', albumId }], dryRun: o['dry-run'] })),

  command({
    path: 'track rename', summary: 'Change the title of a track', access: 'write', verified: 'L2',
    details: ['The new title is an edit in Roon; the file and its tags stay as they are. --original removes the edit. To change many titles at once, put them into a plan file and use "batch run".'],
    positionals: [
      { name: 'trackId', type: 'id', required: true, description: 'Track id from "album show"' },
      { name: 'title', type: 'string', required: false, description: 'New title. Leave it out with --original' },
    ],
    usage: 'track rename <trackId> (<title> | --original)',
    options: { original: { type: 'flag', description: 'Remove your edit and show the original title again' }, ...DRY_RUN },
    examples: [{ run: 'track rename 2101 "Low Tide"', note: 'Set a title' }, { run: 'track rename 2101 --original', note: 'Go back to the original title' }],
  }, async (ctx, o, args) => {
    const [trackId] = args;
    const title = args.at(1);
    if ((title === undefined) !== o.original) throw new UsageError('Give either a new title or --original.');
    await ctx.execute({ command: 'track rename', steps: [{ type: 'track.rename', items: [{ trackId, title: title ?? null }] }], dryRun: o['dry-run'] });
  }),
  command({
    path: 'track clear-edits', summary: 'Remove your edits from all tracks of an album', access: 'write', verified: 'L2', positionals: [albumIdArg],
    details: ['`--field title` removes title edits. `--field all` removes every metadata edit, such as credits, and can only be undone by restoring a Roon backup. The identification of the album and the positions set by a merge are kept.'],
    options: { field: { type: 'choice', choices: ['title', 'all'], description: 'What to remove (default title)' }, ...DRY_RUN },
    examples: [{ run: 'track clear-edits 1101', note: 'Show the original titles of album 1101 again' }],
  }, (ctx, o, [albumId]) => ctx.execute({ command: 'track clear-edits', steps: [{ type: 'track.clearEdits', albumId, field: o.field ?? 'title' }], dryRun: o['dry-run'] })),

  command({
    path: 'release search', summary: 'Search Roon\'s release database', access: 'read', verified: 'L1',
    details: ['Finds releases whether or not you own them. Use the id with "release editions" or "album identify" when an album has the wrong title and the automatic search misses.'],
    positionals: [{ name: 'title', type: 'string', required: true, description: 'Album title' }],
    options: { artist: { type: 'string', value: '<name>', description: 'Only releases by this artist' } },
    examples: [{ run: 'release search "Paper Lanterns" --artist "Mira Sample"', note: 'Find the edition id of a release' }],
    returns: '`{ releases: [{ editionId, title, artist }] }`',
  }, async (ctx, o, [title]) => {
    const releases = await ctx.withCore((s) => s.reader.searchReleases(title, o.artist ?? null));
    ctx.result({ releases }, () => releasesView(releases));
  }),
  command({
    path: 'release editions', summary: 'Compare an album with the editions of a release', access: 'read', verified: 'L1', positionals: [albumIdArg],
    details: ['Searches by the title and artist of the album, and shows for every edition how many of your files it can pair and which ones it cannot. The best match comes first. Looking up a release takes the Core about a second, so this can take several.', 'An edition fits completely when all files are paired and the edition has as many tracks as you have files. The confidence is Roon\'s own rating of the match.'],
    options: { edition: { type: 'id', value: '<editionId>', description: 'Start from this release, for example from "release search"' }, 'by-title': byTitle },
    examples: [{ run: 'release editions 1202', note: 'Which edition fits album 1202?' }, { run: 'release editions 1202 --edition 50201', note: 'Compare with a release you looked up yourself' }],
    returns: '`{ albumId, editions: [{ editionId, title, confidence, trackCount, matched, complete, pairs: [{ trackId, title, metadataTrackId, releaseTitle, basis, reason }] }] }`. `complete` is `true` when all your files were paired; the edition can still have more tracks, see `trackCount`. A pair has `basis` when the file was paired and `reason` when not',
  }, async (ctx, o, [albumId]) => {
    const { matches, unseen } = await ctx.withCore((s) => findEditions(s.reader, albumId, { editionId: o.edition, byTitle: o['by-title'] }));
    if (unseen) ctx.progress(`The search found ${plural(unseen, 'more release')}. Use "release search" to look for the right one, and pass it with --edition.`);
    ctx.result({ albumId, editions: matches.map(({ edition, pairing }) => ({
      editionId: edition.editionId, title: edition.title, confidence: edition.confidence, trackCount: edition.tracks.length, matched: pairing.matched, complete: pairing.complete,
      pairs: pairing.pairs.map((p) => ({
        trackId: p.file.trackId, title: p.file.title, metadataTrackId: p.track?.metadataTrackId ?? null, releaseTitle: p.track?.title ?? null,
        ...(p.track === null ? { reason: p.reason } : { basis: p.basis }),
      })),
    })) }, () => editionsView(matches));
  }),
];
