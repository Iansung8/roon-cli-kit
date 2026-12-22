import * as fs from 'fs';
import { SnapshotSink } from '../application/ports';
import { AlbumInfo, FindingV1, FindingsHeaderV1, SnapshotHeaderV1, SnapshotLineV1 } from '../domain/contracts';
import { UsageError } from '../domain/errors';
import { parseFinding, parseFindingsHeader, parseSnapshotHeader, parseSnapshotLine } from '../domain/validate';
import { toJson, writeFile } from './files';
import { JsonLine, JsonlWriter, parseJsonl, readJsonl } from './jsonl';

export type LoadedSnapshot = { header: SnapshotHeaderV1; albums: AlbumInfo[]; failedIds: string[]; complete: boolean };

/** Later lines of the same album win, so an album that failed and was read on resume counts as read. */
export function readSnapshot(file: string): LoadedSnapshot {
  return parseSnapshot(readJsonl(file).lines, file);
}

function parseSnapshot(lines: readonly JsonLine[], file: string): LoadedSnapshot {
  if (!lines.length) throw new UsageError(`${file} is empty.`, 'invalid_input');
  const albums = new Map<string, AlbumInfo>();
  const header = parseSnapshotHeader(lines[0].value, lines[0].at);
  const failed = new Set<string>();
  let complete = false;
  for (const { value, at } of lines.slice(1)) {
    const line = parseSnapshotLine(value, at);
    if (line.kind === 'snapshot_header') throw new UsageError(`${at}: a second snapshot_header.`, 'invalid_input');
    complete = line.kind === 'snapshot_end';
    if (line.kind === 'album_error') { failed.delete(line.albumId); failed.add(line.albumId); }
    if (line.kind === 'album_removed') { failed.delete(line.albumId); albums.delete(line.albumId); }
    if (line.kind === 'album') {
      const album: AlbumInfo = { ...line };
      delete (album as Partial<typeof line>).kind;
      failed.delete(album.albumId);
      albums.set(album.albumId, album);
    }
  }
  return { header, albums: [...albums.values()], failedIds: [...failed], complete };
}

/**
 * A snapshot file being written. An unfinished snapshot of the same Core is continued; any other existing file is
 * refused without touching it. All of this is checked before connecting, and the file stays open from then on, so that
 * what is continued is what was checked.
 */
export class SnapshotFile implements SnapshotSink {
  readonly done = new Set<string>();
  readonly failed = new Set<string>();
  readonly resumed: boolean;
  private existing: { fd: number; data: Buffer } | undefined;
  private writer: JsonlWriter | undefined;

  constructor(private readonly file: string, coreId: string) {
    this.resumed = fs.existsSync(file) && fs.statSync(file).size > 0;
    if (!this.resumed) return;
    const fd = fs.openSync(file, 'r+');
    try {
      const data = fs.readFileSync(fd);
      let header: SnapshotHeaderV1;
      try {
        header = parseSnapshotHeader(JSON.parse(data.toString('utf8').split('\n')[0]), file);
      } catch {
        throw new UsageError(`${file} already exists and is not a snapshot; choose another file.`, 'output_exists');
      }
      if (header.coreId !== coreId) throw new UsageError(`${file} belongs to Core ${header.coreId}.`, 'core_mismatch');
      const known = parseSnapshot(parseJsonl(data.toString('utf8'), file).lines, file);
      if (known.complete && !known.failedIds.length) throw new UsageError(`${file} is already complete; choose another file for a new snapshot.`, 'output_exists');
      for (const a of known.albums) this.done.add(a.albumId);
      for (const id of known.failedIds) this.failed.add(id);
      this.existing = { fd, data };
    } catch (error) {
      fs.closeSync(fd);
      throw error;
    }
  }

  /** Start appending. The header is only written to a new file. */
  start(header: SnapshotHeaderV1): void {
    if (!this.existing) {
      if (fs.existsSync(this.file) && fs.statSync(this.file).size > 0) throw new UsageError(`${this.file} was created by something else in the meantime.`, 'output_exists');
      this.writer = JsonlWriter.open(this.file, false);
      this.writer.append(header);
      return;
    }
    const { fd, data } = this.existing;
    const [open, now] = [fs.fstatSync(fd), fs.existsSync(this.file) ? fs.statSync(this.file) : undefined];
    const current = Buffer.alloc(open.size);
    fs.readSync(fd, current, 0, open.size, 0);
    if (now?.ino !== open.ino || !current.equals(data)) throw new UsageError(`${this.file} was changed by something else in the meantime.`, 'output_exists');
    this.writer = JsonlWriter.resume(this.file, fd, data);
    this.existing = undefined;
  }

  append(line: Exclude<SnapshotLineV1, SnapshotHeaderV1>): void {
    if (!this.writer) throw new Error('snapshot file is not started');
    this.writer.append(line);
    if (line.kind === 'album') { this.done.add(line.albumId); this.failed.delete(line.albumId); }
    // Added again at the end: the order says which album was tried last.
    if (line.kind === 'album_error') { this.failed.delete(line.albumId); this.failed.add(line.albumId); }
    if (line.kind === 'album_removed') { this.done.delete(line.albumId); this.failed.delete(line.albumId); }
  }

  keep(albumIds: ReadonlySet<string>): void {
    for (const albumId of [...this.done, ...this.failed]) if (!albumIds.has(albumId)) this.append({ kind: 'album_removed', albumId });
  }

  /** Albums in the file and albums that could not be read, over all runs that wrote to it. */
  get totals(): { albums: number; errors: number } {
    return { albums: this.done.size, errors: this.failed.size };
  }

  close(): void {
    this.writer?.close();
    if (this.existing) fs.closeSync(this.existing.fd);
    this.writer = undefined;
    this.existing = undefined;
  }
}

export function writeFindings(file: string, header: FindingsHeaderV1, findings: readonly FindingV1[]): void {
  writeFile(file, [header, ...findings].map((x) => `${toJson(x)}\n`).join(''));
}

export function readFindings(file: string): { header: FindingsHeaderV1; findings: FindingV1[] } {
  const { lines, truncated } = readJsonl(file);
  if (!lines.length || truncated) throw new UsageError(`${file} is empty or incomplete.`, 'invalid_input');
  return { header: parseFindingsHeader(lines[0].value, lines[0].at), findings: lines.slice(1).map((l) => parseFinding(l.value, l.at)) };
}
