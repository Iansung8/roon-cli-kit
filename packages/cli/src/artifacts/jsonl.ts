import * as fs from 'fs';
import * as path from 'path';
import { CliError, messageOf } from '../domain/errors';
import { JsonValue } from '../domain/json';
import { parseJson, readText, toJson } from './files';

export type JsonLine = { value: unknown; at: string };

/**
 * Parse JSONL text. A last line without a newline that does not parse is an interrupted write and is left
 * out; a broken line anywhere else is an error.
 */
export function parseJsonl(text: string, name: string): { lines: JsonLine[]; truncated: boolean } {
  const rows = text.split(/\r?\n/);
  const terminated = text.endsWith('\n');
  const lines: JsonLine[] = [];
  for (const [i, row] of rows.entries()) {
    if (row.trim() === '') continue;
    const at = `${name}:${i + 1}`;
    try {
      lines.push({ value: parseJson(row, at), at });
    } catch (error) {
      if (i === rows.length - 1 && !terminated) return { lines, truncated: true };
      throw error;
    }
  }
  return { lines, truncated: false };
}

export const readJsonl = (file: string): { lines: JsonLine[]; truncated: boolean } => parseJsonl(readText(file), file);

const isJson = (text: string): boolean => {
  try { JSON.parse(text); return true; } catch { return false; }
};

/** Appends lines to an open file. `durable` flushes every line to disk before returning. */
export class JsonlWriter {
  private constructor(readonly file: string, private readonly fd: number, private position: number, private readonly durable: boolean) {}

  /** Append to a file, creating it and its folder when needed. */
  static open(file: string, durable: boolean): JsonlWriter {
    try {
      fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
      const fd = fs.openSync(file, fs.existsSync(file) ? 'r+' : 'wx+');
      return new JsonlWriter(file, fd, fs.fstatSync(fd).size, durable);
    } catch (error) {
      throw new CliError('write_failed', `Cannot write ${file}: ${messageOf(error)}`);
    }
  }

  /**
   * Continue a file through a descriptor whose content was already checked. An interrupted last line is cut off, a
   * complete one only gets its missing newline.
   */
  static resume(file: string, fd: number, data: Buffer): JsonlWriter {
    const writer = new JsonlWriter(file, fd, data.length, false);
    if (data.length === 0 || data[data.length - 1] === 0x0a) return writer;
    const start = data.lastIndexOf(0x0a) + 1;
    if (isJson(data.subarray(start).toString('utf8'))) {
      writer.write('\n');
    } else {
      fs.ftruncateSync(fd, start);
      writer.position = start;
    }
    return writer;
  }

  append(value: JsonValue | object): void {
    this.write(`${toJson(value)}\n`);
    if (this.durable) fs.fsyncSync(this.fd);
  }

  close(): void {
    fs.closeSync(this.fd);
  }

  private write(text: string): void {
    // writeSync may write less than asked for, for example on a disk that is almost full.
    const line = Buffer.from(text);
    for (let done = 0; done < line.length;) {
      const written = fs.writeSync(this.fd, line, done, line.length - done, this.position);
      if (written === 0) throw new CliError('write_failed', `Cannot write ${this.file}.`);
      done += written;
      this.position += written;
    }
  }
}
