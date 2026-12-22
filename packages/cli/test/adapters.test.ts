import { BinaryReader, BinaryWriter, ObjectGraph, RoonClient, isRef } from '@roon-cli-kit/sdk';
import { RoonConnection, settled } from '../src/adapters/roon/connection';
import { asId, asTimestamp, decodeStringList, editsIn, member, profileFlag } from '../src/adapters/roon/decode';
import { brokerIdFromUuid, decodeMessage, encodeQuery } from '../src/adapters/roon/discovery';
import { RoonPlayback } from '../src/adapters/roon/playback';
import { RoonReader } from '../src/adapters/roon/reader';
import { RoonWriter, encodeStringList } from '../src/adapters/roon/writer';
import { RequestTimeout } from '../src/application/ports';
import { EDITS_UNREADABLE } from '../src/domain/contracts';
import { CliError } from '../src/domain/errors';

const NO_WAIT = () => Promise.resolve();

describe('decoding', () => {
  test('ids are decimal strings and zero means none', () => {
    expect(asId(9007199254740993n)).toBe('9007199254740993');
    expect(asId(0n)).toBeNull();
    expect(asId(undefined)).toBeNull();
  });

  test('timestamps drop the kind bits', () => {
    const ticks = 621355968000000000n + 1_767_225_600_000n * 10_000n;
    expect(asTimestamp(ticks | (1n << 62n))).toBe('2026-01-01T00:00:00.000Z');
    expect(asTimestamp(0n)).toBeNull();
  });

  test('string lists use the SDK byte order, also beyond one length byte', () => {
    const long = 'x'.repeat(200);
    const body = new BinaryWriter().flexInt(2).string('/tmp/').string(long).toBuffer();
    expect(decodeStringList(body)).toEqual(['/tmp/', long]);
    expect(decodeStringList(body.subarray(0, 20))).toBeNull();
    expect(decodeStringList(undefined)).toBeNull();
    expect(decodeStringList(new BinaryWriter().flexInt(0).toBuffer())).toEqual([]);
  });

  test('only real edits count, not the presence of an edit layer', () => {
    const info = {
      'EditInfo TrackEditInfo::Title': { 'string X::EditValue': 'New', 'bool X::HasEditLayer': true },
      'EditInfo TrackEditInfo::IsPick': { 'bool X::HasEditLayer': true },
      'EditInfo TrackEditInfo::Genres': { 'IList X::AddValues': Buffer.from([1, 1, 65]), 'IList X::RemoveValues': Buffer.from([0]) },
      'EditInfo TrackEditInfo::Credits': { 'IList X::AddValues': Buffer.from([0]) },
      'TrackLite TrackEditInfo::Track': { $ref: 5n },
    };
    expect(editsIn(info).map((e) => e.field)).toEqual(['Title', 'Genres']);
  });

  test('member names match completely and flags read the profile value', () => {
    expect(member({ 'string A::SubTitle': 'x', 'string A::Title': 'y' }, 'Title')).toBe('y');
    const [first, second] = [Buffer.from([0xaa, 0xbb]), Buffer.from([0xcc, 0xdd])];
    const both = Buffer.from([2, 2, 0xaa, 0xbb, 1, 2, 0xcc, 0xdd, 2]);
    expect(profileFlag(Buffer.from([0]), first)).toBe(false);
    expect(profileFlag(both, first)).toBe(true);
    expect(profileFlag(both, second)).toBe(false);
    expect(profileFlag(both, Buffer.from([0xee, 0xff]))).toBe(false);
  });
});

describe('discovery', () => {
  test('messages round-trip and damaged ones are ignored', () => {
    const message = encodeQuery({ query_service_id: 'abc', name: 'ü' });
    expect(decodeMessage(message)).toEqual({ type: 'Q', properties: { query_service_id: 'abc', name: 'ü' } });
    expect(decodeMessage(message.subarray(0, message.length - 1))).toBeNull();
    expect(decodeMessage(Buffer.from('HELLO!!'))).toBeNull();
  });

  test('the broker id uses .NET GUID byte order', () => {
    expect(brokerIdFromUuid('33221100-5544-7766-8899-aabbccddeeff')).toBe('00112233445566778899aabbccddeeff');
    expect(brokerIdFromUuid('nope')).toBeNull();
  });
});

describe('connection', () => {
  const client = () => ({ connect: () => Promise.resolve(), close: () => undefined }) as unknown as RoonClient;
  const connection = () => new RoonConnection({ host: '192.0.2.10', brokerId: '00', requestTimeoutMs: 1, profileId: null }, client, NO_WAIT);

  test('object ids of an earlier connection are refused', async () => {
    const c = connection();
    await c.open();
    const old = c.link;
    const ref = old.ref(5n);
    expect(c.link.oid(ref)).toBe(5n);
    await c.open();
    expect(() => c.link.oid(ref)).toThrow('earlier connection');
    expect(c.link).not.toBe(old);
  });

  test('a local timeout is told apart from other failures', async () => {
    const c = connection();
    await c.open();
    await expect(c.link.request(Promise.reject(new Error('remoting request 4 (cmd 1) timed out')))).rejects.toBeInstanceOf(RequestTimeout);
    await expect(c.link.request(Promise.reject(new Error('closed')))).rejects.not.toBeInstanceOf(RequestTimeout);
  });
});

test('ignore patterns survive encoding and decoding', () => {
  const patterns = ['/tmp/', '/#recycle', '夜'.repeat(100), ''];
  const encoded = new BinaryReader(encodeStringList(patterns));
  const body = encoded.bytes(encoded.integer());
  expect(encoded.remaining).toBe(0);
  expect(decodeStringList(body)).toEqual(patterns);
});

describe('reading from a client', () => {
  type Fields = Record<string, unknown>;
  const PROFILE = Buffer.from([0xaa]);

  /** A client whose graph holds the given objects; anything else never arrives. */
  async function connected(objects: Record<number, { type: string; fields: Fields }>, extra: object) {
    const graph = new ObjectGraph();
    for (const [oid, o] of Object.entries(objects)) graph.objects.set(oid, { oid: BigInt(oid), typeId: 1, typeName: `X.${o.type}`, fields: o.fields });
    const client = {
      connect: () => Promise.resolve(), close: () => undefined, graph, profile: () => PROFILE,
      waitObject: (ref: { $ref: bigint }) => Promise.resolve(isRef(ref) ? graph.getObject(ref.$ref) : undefined),
      listResult: (r: { items: unknown[] }) => r.items, serviceOid: () => 1n, ...extra,
    } as unknown as RoonClient;
    const conn = new RoonConnection({ host: '192.0.2.10', brokerId: '00', requestTimeoutMs: 1, profileId: null }, () => client, NO_WAIT);
    await conn.open();
    return { conn, reader: new RoonReader(conn.link) };
  }

  const none = { success: true, status: 'Success', payload: Buffer.alloc(0), items: [] };
  const answer = (ref: bigint) => ({ success: true, status: 'Success', payload: new BinaryWriter().long(ref).toBuffer() });
  const ALBUM = { type: 'Album', fields: { 'string A::Title': 'Example', 'X A::ContentSource': 1, 'long A::AlbumId': 1n } };
  const PROFILES = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [90 + i, { type: 'Profile', fields: { 'X P::ProfileId': Buffer.from([0xaa + i]) } }]));
  const album = (duplicateOf: unknown, lite: bigint) => ({
    call: () => Promise.resolve(answer(5n)),
    getAlbumLiteRef: () => Promise.resolve(lite),
    getAlbumEditInfo: () => Promise.resolve({ raw: { 'X E::DuplicateOf': { 'X W::Value': duplicateOf } } }),
    remoting: { callMethod: () => Promise.resolve(none) },
  });
  const LITE = { type: 'AlbumLite', fields: { 'bool L::IsIdentified': true, 'X L::IsFavorite': Buffer.from([1, 1, 0xaa, 1]), 'long L::AlbumId': 1n } };
  const OTHER = { type: 'AlbumLite', fields: { 'long L::AlbumId': 9n } };

  test('an album is read with its flags and primary version', async () => {
    const { reader } = await connected({ 5: ALBUM, 6: LITE, 7: OTHER, ...PROFILES(1) }, album({ $ref: 7n }, 6n));
    expect(await reader.album('1')).toMatchObject({ title: 'Example', source: 'local', identified: true, favorite: true, duplicateOfAlbumId: '9' });
  });

  test('objects that did not arrive are an error, not an unset value', async () => {
    const missingLite = await connected({ 5: ALBUM, ...PROFILES(1) }, album(null, 6n));
    await expect(missingLite.reader.album('1')).rejects.toMatchObject({ code: 'incomplete_response' });
    const missingPrimary = await connected({ 5: ALBUM, 6: LITE, ...PROFILES(1) }, album({ $ref: 7n }, 6n));
    await expect(missingPrimary.reader.album('1')).rejects.toMatchObject({ code: 'incomplete_response' });
  });

  test('only NotFound means that an album or track does not exist', async () => {
    const failing = (status: string) => ({ call: () => Promise.resolve({ success: false, status, payload: Buffer.alloc(0) }), structArg: () => Buffer.alloc(0) });
    const missing = await connected({}, failing('NotFound'));
    expect(await missing.reader.album('1')).toBeNull();
    expect((await missing.reader.tracks(['1'])).size).toBe(0);
    const broken = await connected({}, failing('UnexpectedError'));
    await expect(broken.reader.album('1')).rejects.toMatchObject({ code: 'core_rejected' });
    await expect(broken.reader.tracks(['1'])).rejects.toMatchObject({ code: 'core_rejected' });
  });

  test('an album without an id is an error, and the favorite of an unchosen profile is unknown', async () => {
    const anonymous = { type: 'Album', fields: { 'string A::Title': 'Example' } };
    const noId = await connected({ 5: anonymous, 6: LITE, ...PROFILES(1) }, album(null, 6n));
    await expect(noId.reader.album('500')).rejects.toMatchObject({ code: 'incomplete_response' });
    const two = await connected({ 5: ALBUM, 6: LITE, ...PROFILES(2) }, album(null, 6n));
    expect((await two.reader.album('1'))?.favorite).toBeNull();
  });

  test('contradicting or incomplete identities are errors', async () => {
    const mixed = await connected({ 5: ALBUM, 6: OTHER, ...PROFILES(1) }, album(null, 6n));
    await expect(mixed.reader.album('1')).rejects.toThrow('two different albums');
    const nameless = await connected({ 5: ALBUM, 6: LITE, 7: { type: 'AlbumLite', fields: { 'string L::Title': 'Primary' } }, ...PROFILES(1) }, album({ $ref: 7n }, 6n));
    await expect(nameless.reader.album('1')).rejects.toThrow('has no id');
  });

  test('a track without its title information has no known edits', async () => {
    const value = (v: unknown) => ({ 'X W::Value': v });
    const state = (extra: Fields) => ({ 'X I::AlbumId': value(5n), 'X I::TrackNumber': value(1), 'X I::MediaNumber': value(1), 'X I::MetadataTrackId': {}, ...extra });
    const answering = async (info: Fields) => {
      const { conn, reader } = await connected({}, { call: () => Promise.resolve(answer(1n)), structArg: () => Buffer.alloc(0) });
      conn.link.value = () => info;
      return reader.tracks(['1']);
    };
    await expect(answering(state({}))).rejects.toMatchObject({ code: 'incomplete_response' });
    expect((await answering(state({ 'X I::Title': value('T') }))).get('1')).toMatchObject({ title: 'T', titleEdit: null, editedFields: [] });
  });

  test('the fingerprint of other edits follows their content, not the ids of a connection', async () => {
    const value = (v: unknown) => ({ 'X W::Value': v });
    const credits = (...refs: bigint[]) => {
      const body = new BinaryWriter().flexInt(refs.length);
      for (const r of refs) body.long(r);
      return { $type: 'Sooloos.Broker.Api.EditListInfo<Sooloos.Broker.Api.Credit>', 'X W::AddValues': body.toBuffer(), 'X W::RemoveValues': Buffer.from([0]) };
    };
    const performer = (id: bigint) => ({ type: 'Performer', fields: { 'long P::PerformerId': id, 'string P::Name': `P${id}`, 'X P::Image': { $ref: 99n } } });
    const digest = async (objects: Parameters<typeof connected>[0], ...refs: bigint[]) => {
      const { conn, reader } = await connected(objects, { call: () => Promise.resolve(answer(1n)), structArg: () => Buffer.alloc(0) });
      conn.link.value = () => ({ 'X I::AlbumId': value(5n), 'X I::TrackNumber': value(1), 'X I::MediaNumber': value(1), 'X I::MetadataTrackId': {}, 'X I::Title': value('T'), ...(refs.length ? { 'X I::Credits': credits(...refs) } : {}) });
      return (await reader.tracks(['1'])).get('1')?.editDigest;
    };
    const one = await digest({ 20: performer(7n) }, 20n);
    expect(one).toMatch(/^[0-9a-f]{16}$/);
    expect(await digest({ 31: performer(7n) }, 31n)).toBe(one);
    expect(await digest({ 20: performer(8n) }, 20n)).not.toBe(one);
    expect(await digest({ 20: performer(7n), 21: performer(8n) }, 20n, 21n)).not.toBe(one);
    expect(await digest({})).toBeNull();
    // Without an identity, or without the object itself, the same reference proves nothing.
    expect(await digest({ 20: { type: 'Performer', fields: { 'X P::Image': { $ref: 99n } } } }, 20n)).toBe(EDITS_UNREADABLE);
    expect(await digest({}, 20n)).toBe(EDITS_UNREADABLE);
    expect(await digest({ 20: performer(7n) }, 20n, 21n)).toBe(EDITS_UNREADABLE);
  });

  test('playing checks the volume right before the request', async () => {
    let sent = 0;
    const calls = {
      remoting: { defineType: () => 1, callMethod: () => { sent++; return Promise.resolve({ success: true, status: 'Success', payload: Buffer.alloc(0) }); } },
      getAlbumLiteRef: () => Promise.resolve(9n), profile: () => Buffer.alloc(16),
    };
    const zone = { 2: { type: 'Zone', fields: {} }, 1: { type: 'Endpoint', fields: {
      'X E::EndpointId': Buffer.from([1]), 'X E::Zone': { $ref: 2n }, 'X E::VolumeControlType': 1, 'X E::SupportsVolumeDouble': true, 'X E::VolumeDouble': -20, 'X E::MinVolumeDouble': -80,
    } } };
    const playback = new RoonPlayback((await connected(zone, calls)).conn);
    await expect(playback.play('01', { kind: 'album', albumId: '1' }, { shuffle: false, volume: { scale: 'db', value: -30 } })).rejects.toMatchObject({ code: 'volume_changed' });
    // The same number on another scale is another volume.
    await expect(playback.play('01', { kind: 'album', albumId: '1' }, { shuffle: false, volume: { scale: 'number', value: -20 } })).rejects.toMatchObject({ code: 'volume_changed' });
    expect(sent).toBe(0);
    await playback.play('01', { kind: 'album', albumId: '1' }, { shuffle: false, volume: { scale: 'db', value: -20 } });
    expect(sent).toBe(1);
  });

  test('a list that was announced without content is not an empty list', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    try {
      const { conn } = await connected({ 11: { type: 'DataList<Playlist>', fields: {} } }, {});
      const failed = expect(conn.link.items({ $ref: 11n }, 'playlist items', 200)).rejects.toMatchObject({ code: 'incomplete_response' });
      await jest.advanceTimersByTimeAsync(1000);
      await failed;
      await expect(conn.link.items(undefined, 'playlist items')).rejects.toMatchObject({ code: 'incomplete_response' });
    } finally { jest.useRealTimers(); }
  });

  test('filtering by favorite needs one profile', async () => {
    const { reader } = await connected(PROFILES(2), {});
    await expect(reader.albums({ favorite: true, limit: 1 })).rejects.toMatchObject({ code: 'profile_required' });
  });

  test('albums are listed in the order of the search, up to the limit, and none is left out silently', async () => {
    const lite = (id: bigint) => ({ type: 'AlbumLite', fields: { 'string A::Title': `Album ${id}`, 'long A::AlbumId': id, 'X A::ContentSource': 1 } });
    const asked: number[] = [];
    const sent = { refs: [22n, 21n] };
    const { reader } = await connected({ 21: lite(1n), 22: lite(2n) }, {
      queryAlbums: (_: unknown, o: { resolveLimit: number }) => { asked.push(o.resolveLimit); return Promise.resolve({ count: 3, ids: [1n, 2n, 3n], albums: [] }); },
      remoting: { callMethod: () => Promise.resolve({ ...none, items: sent.refs.map((r) => ({ $ref: r })) }) },
    });
    const r = await reader.albums({ limit: 2 });
    expect([r.total, r.albums.map((x) => x.title)]).toEqual([3, ['Album 1', 'Album 2']]);
    await expect(reader.albums({ limit: 3 })).rejects.toMatchObject({ code: 'incomplete_response', message: expect.stringContaining('album 3') as string });
    expect(asked).toEqual([0, 0]);
  });

  test('a playlist that arrives without its id is not taken for a deleted one', async () => {
    const list = (...refs: bigint[]) => ({ type: 'DataList<Playlist>', fields: { $count: refs.length, $items: refs.map((r) => ({ $ref: r })) } });
    const { reader } = await connected({
      10: { type: 'PlaylistFolder', fields: { 'X F::Playlists': { $ref: 11n }, 'X F::Children': { $ref: 12n } } }, 11: list(13n), 12: list(),
      13: { type: 'Playlist', fields: { 'string P::Name': 'Mix', 'X P::Type': 5 } },
    }, { remoting: { callMethod: () => Promise.resolve(answer(10n)) } });
    await expect(reader.playlists()).rejects.toMatchObject({ code: 'incomplete_response' });
  });

  test('storage reports an unreadable pattern list as unknown', async () => {
    const location = (config: bigint) => ({ type: 'Location', fields: { 'X L::Category': 100, 'X L::LocationId': Buffer.from([1]), 'X L::Config': { $ref: config } } });
    const good = await connected({ 1: location(2n), 2: { type: 'StorageConfig', fields: { 'X C::IgnorePatterns': new BinaryWriter().flexInt(1).string('/a/').toBuffer() } } }, {});
    expect((await good.reader.storage())[0].ignorePatterns).toEqual(['/a/']);
    const missing = await connected({ 1: location(2n) }, {});
    expect((await missing.reader.storage())[0].ignorePatterns).toBeNull();
  });

  test('a write is marked as sent only once its targets are resolved', async () => {
    const { conn } = await connected({}, { getAlbumLiteRef: () => Promise.reject(new Error('GetAlbumLite(1) failed')) });
    let sent = 0;
    await expect(new RoonWriter(conn, () => { sent++; }).addToLibrary('1')).rejects.toThrow('GetAlbumLite');
    expect(sent).toBe(0);
  });

  test('a connection is used once all services are there and nothing new arrives', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    try {
      const graph = new ObjectGraph();
      let n = 0n;
      const arrive = (type: string) => { graph.objects.set(String(++n), { oid: n, typeId: 1, typeName: `X.${type}`, fields: {} }); };
      let done = false;
      const waiting = settled({ graph }, 100).then(() => { done = true; });
      for (const s of ['Broker', 'Library', 'Playlists', 'Transport', 'Locations', 'Backups']) arrive(s);
      await jest.advanceTimersByTimeAsync(1000);
      expect(done).toBe(false);
      arrive('Metadata');
      await jest.advanceTimersByTimeAsync(300);
      arrive('Endpoint');
      await jest.advanceTimersByTimeAsync(300);
      expect(done).toBe(false);
      // An object that was announced first gets its members.
      await jest.advanceTimersByTimeAsync(1000);
      expect(done).toBe(false);
      graph.objects.get(String(n))!.fields.Name = 'Desk';
      await jest.advanceTimersByTimeAsync(300);
      expect(done).toBe(false);
      await jest.advanceTimersByTimeAsync(200);
      expect(done).toBe(true);
      await waiting;
    } finally { jest.useRealTimers(); }
  });

  test('a release that did not arrive is an error, not a shorter list', async () => {
    const { reader } = await connected({}, { remoting: { callMethod: () => Promise.resolve(answer(0n)), defineType: () => 1 } });
    Object.assign(reader, { conn: {
      api: { metadata: { userSearch: () => Promise.resolve({ success: true, status: 'Success', payload: Buffer.alloc(0) }) } }, value: () => ({ 'X R::Albums': [{ $ref: 7n }] }),
      resolve: (_ref: unknown, what: string) => Promise.reject(new Error(what)),
    } });
    await expect(reader.searchReleases('x', null)).rejects.toThrow('a release that the search found');
  });

  test('a release without an id is an error too', async () => {
    const { reader } = await connected({}, {});
    Object.assign(reader, { conn: {
      api: { metadata: { userSearch: () => Promise.resolve(none) } }, value: () => ({ 'X R::Albums': [{ $ref: 7n }] }),
      resolve: () => Promise.resolve({ oid: 7n, typeId: 1, typeName: 'X.AlbumLite', fields: { 'string A::Title': 'Example' } }),
    } });
    await expect(reader.searchReleases('x', null)).rejects.toMatchObject({ code: 'incomplete_response' });
  });

  test('the volume is not set on a scale it was not checked against', async () => {
    let sent = 0;
    const endpoint = { type: 'Endpoint', fields: { 'X E::EndpointId': Buffer.from([1]), 'X E::VolumeControlType': 1, 'X E::SupportsVolumeDouble': true, 'X E::VolumeDouble': -20, 'X E::MinVolumeDouble': -80, 'X E::MaxVolumeDouble': 0, 'X E::VolumeStepDouble': 1 } };
    const { conn } = await connected({ 1: endpoint }, { remoting: { callMethod: () => { sent++; return Promise.resolve(answer(0n)); } } });
    const playback = new RoonPlayback(conn);
    await expect(playback.setVolume('01', 0, { scale: 'number', value: 30, min: 0, max: 100, step: 1 })).rejects.toMatchObject({ code: 'volume_changed' });
    expect(sent).toBe(0);
    await playback.setVolume('01', -30, { scale: 'db', value: -20, min: -80, max: 0, step: 1 });
    expect(sent).toBe(1);
  });

  test('an output without data only stops the commands that choose an output', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    try {
      const objects = Object.fromEntries(['Broker', 'Library', 'Playlists', 'Transport', 'Locations', 'Backups', 'Metadata', 'Endpoint'].map((type, i) => [i + 1, { type, fields: {} }]));
      const { conn, reader } = await connected({ ...objects, ...PROFILES(1) }, {});
      const waiting = settled(conn.link.client, 0);
      await jest.advanceTimersByTimeAsync(6000);
      await waiting;
      expect(await reader.profiles()).toHaveLength(1);
      await expect(new RoonPlayback(conn).outputs()).rejects.toMatchObject({ code: 'incomplete_response' });
    } finally { jest.useRealTimers(); }
  });

  test('a playlist is only deleted as it was checked', async () => {
    const summary = { playlistId: 'aa', name: 'Late', folderPath: [], kind: 'roon' as const, deletable: true, trackCount: 1, description: null, profileId: null };
    const { conn } = await connected({ 5: { type: 'Playlist', fields: {} } }, { remoting: { callMethod: () => Promise.resolve(answer(0n)) } });
    const ref = conn.link.ref(5n);
    const tree = jest.spyOn(RoonReader.prototype, 'playlistTree');
    const items = jest.spyOn(RoonReader.prototype, 'playlistItems');
    const remove = async (now: Partial<typeof summary>, itemIds: string[]) => {
      let sent = 0;
      tree.mockResolvedValue({ playlists: [{ summary: { ...summary, ...now }, ref }], folders: [] });
      items.mockResolvedValue(itemIds.map((itemId) => ({ ref, entry: { itemId } as Awaited<ReturnType<RoonReader['playlistItems']>>[number]['entry'] })));
      const code = await new RoonWriter(conn, () => { sent++; }).deletePlaylist(summary, ['1']).then(() => 'deleted', (e: unknown) => (e as { code: string }).code);
      return [code, sent];
    };
    try {
      expect(await remove({}, ['1'])).toEqual(['deleted', 1]);
      // Whichever of the two reads shows the track that somebody has just added.
      expect(await remove({ trackCount: 2 }, ['1'])).toEqual(['state_changed', 0]);
      expect(await remove({}, ['1', '2'])).toEqual(['state_changed', 0]);
      expect(await remove({ name: 'Mine' }, ['1'])).toEqual(['state_changed', 0]);
    } finally { tree.mockRestore(); items.mockRestore(); }
  });

  test('music that cannot be looked up was not sent to the output', async () => {
    const endpoint = { type: 'Endpoint', fields: { 'X E::EndpointId': Buffer.from([1]), 'X E::Zone': { $ref: 2n } } };
    let sent = 0;
    const { conn } = await connected({ 1: endpoint, 2: { type: 'Zone', fields: {} } }, {
      getAlbumLiteRef: () => Promise.reject(new Error('remoting request 9 (cmd 1) timed out')), remoting: { callMethod: () => { sent++; return Promise.resolve(answer(0n)); } },
    });
    await expect(new RoonPlayback(conn).play('01', { kind: 'album', albumId: '1' }, { shuffle: false, volume: null })).rejects.toBeInstanceOf(CliError);
    expect(sent).toBe(0);
  });

  test('a zone without data does not count as one that plays nothing', async () => {
    const zone = { type: 'Zone', fields: {} as Fields };
    const { conn } = await connected({ 1: { type: 'Endpoint', fields: { 'X E::EndpointId': Buffer.from([1]), 'X E::Zone': { $ref: 2n } } }, 2: zone }, {
      getAlbumLiteRef: () => Promise.resolve(3n), remoting: { callMethod: () => Promise.resolve(answer(0n)), defineType: () => 1 },
    });
    const play = () => new RoonPlayback(conn).play('01', { kind: 'album', albumId: '1' }, { shuffle: false, volume: null });
    expect((await play()).replaced).toBeUndefined();
    zone.fields['X Z::State'] = 3;
    expect((await play()).replaced).toBeNull();
  });

  test('a connection without its services is an error', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    try {
      const failed = expect(settled({ graph: new ObjectGraph() }, 0)).rejects.toMatchObject({ code: 'incomplete_response' });
      await jest.advanceTimersByTimeAsync(6000);
      await failed;
    } finally { jest.useRealTimers(); }
  });

  test('a backup state that did not arrive is not a Core without backups', async () => {
    const list = { type: 'DataList<Backup>', fields: { $count: 1, $items: [{ $ref: 3n }] } };
    const { reader } = await connected({
      1: { type: 'Backups', fields: { 'X B::AutomaticBackups': { $ref: 2n } } }, 2: list, 3: { type: 'AutomaticBackup', fields: { 'X A::Status': { $ref: 9n } } },
    }, {});
    await expect(reader.backupStatus()).rejects.toMatchObject({ code: 'incomplete_response' });
  });

  test('a Core with another broker id is reported as such without retrying', async () => {
    let attempts = 0;
    const refusing = { connect: () => { attempts++; return Promise.reject(new Error('unexpected handshake reply 0x81 at step 1')); }, close: () => undefined } as unknown as RoonClient;
    const conn = new RoonConnection({ host: '192.0.2.10', brokerId: '00', requestTimeoutMs: 1, profileId: null }, () => refusing);
    await expect(conn.open()).rejects.toMatchObject({ code: 'core_mismatch' });
    expect(attempts).toBe(1);
  });
});
