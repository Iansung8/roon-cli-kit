import { messageOf } from '../domain/errors';
import { plural } from '../domain/text';
import { CoreSession, Progress, SnapshotSink } from './ports';

const CONCURRENCY = 4;
/** The Core keeps every object it sent alive for the connection, so a long read starts over now and then. */
const ALBUMS_PER_CONNECTION = 1000;
const PROGRESS_EVERY = 250;

/** Read every album that is not in the sink yet. An album that fails twice is recorded as an error and retried on resume. */
export async function takeSnapshot(session: CoreSession, sink: SnapshotSink, progress: Progress, limit = Infinity): Promise<{ complete: boolean }> {
  const all = await session.reader.albumIds();
  sink.keep(new Set(all));
  // Albums that failed before come last, longest ago first, so that a run with a limit always gets further.
  const listed = new Set(all);
  const open = [...all.filter((id) => !sink.done.has(id) && !sink.failed.has(id)), ...[...sink.failed].filter((id) => listed.has(id))];
  const todo = open.slice(0, limit);
  progress(`${all.length} albums, ${all.length - open.length} already read.`);
  let read = 0;

  const attempt = async (ids: string[]): Promise<{ id: string; message: string }[]> => {
    const failed: { id: string; message: string }[] = [];
    for (let i = 0; i < ids.length; i += CONCURRENCY) {
      const part = ids.slice(i, i + CONCURRENCY);
      const results = await Promise.allSettled(part.map((id) => session.reader.album(id)));
      // Written outside of the reads: a disk error has to end the run instead of passing for an unreadable album.
      for (const [k, r] of results.entries()) {
        const id = part[k];
        if (r.status === 'rejected') failed.push({ id, message: messageOf(r.reason) });
        else if (!r.value) failed.push({ id, message: 'not found' });
        else if (r.value.albumId !== id) failed.push({ id, message: `the Core answered with album ${r.value.albumId}` });
        else {
          sink.append({ kind: 'album', ...r.value });
          if (++read % PROGRESS_EVERY === 0) progress(`${read}/${todo.length} albums read.`);
        }
      }
    }
    return failed;
  };

  for (let i = 0; i < todo.length; i += ALBUMS_PER_CONNECTION) {
    if (i > 0) await session.reconnect();
    let failed = await attempt(todo.slice(i, i + ALBUMS_PER_CONNECTION));
    if (failed.length) {
      progress(`${plural(failed.length, 'album')} failed; retrying on a new connection.`);
      await session.reconnect();
      failed = await attempt(failed.map((f) => f.id));
    }
    for (const f of failed) sink.append({ kind: 'album_error', albumId: f.id, message: f.message });
  }
  return { complete: all.every((id) => sink.done.has(id) || sink.failed.has(id)) };
}

/** Albums with at least one file below a path that contains `fragment`, among `ids`. */
export async function albumsInFolder(session: CoreSession, ids: readonly string[], fragment: string, progress: Progress): Promise<string[]> {
  const needle = fragment.normalize('NFC').toLowerCase().replace(/\\/g, '/');
  const hits: string[] = [];
  const BATCH = 50;
  for (let i = 0; i < ids.length; i += BATCH) {
    if (i > 0 && i % 2000 === 0) await session.reconnect();
    const part = ids.slice(i, i + BATCH);
    // Wait for every read, also after a failure, so that nothing is left running when the connection is replaced.
    const read = async () => {
      const { reader } = session;
      const results = await Promise.allSettled(part.map((id) => reader.albumPaths(id)));
      return results.map((r) => { if (r.status === 'rejected') throw r.reason; return r.value; });
    };
    let paths: string[][];
    try {
      paths = await read();
    } catch (error) {
      progress(`Reconnecting: ${messageOf(error)}`);
      await session.reconnect();
      paths = await read();
    }
    paths.forEach((p, k) => { if (p.some((x) => x.normalize('NFC').toLowerCase().replace(/\\/g, '/').includes(needle))) hits.push(part[k]); });
    if ((i / BATCH) % 20 === 19) progress(`${i + part.length}/${ids.length} albums checked, ${hits.length} match.`);
  }
  return hits;
}
