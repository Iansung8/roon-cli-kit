import * as fs from 'fs';
import * as path from 'path';
import { CliError, UsageError, messageOf } from '../domain/errors';
import { JsonValue } from '../domain/json';

export function readText(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    throw new UsageError(missing ? `${file} does not exist.` : `Cannot read ${file}: ${messageOf(error)}`, 'unreadable_file');
  }
}

export function parseJson(text: string, at: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new UsageError(`${at} is not valid JSON: ${messageOf(error)}`, 'invalid_input');
  }
}

/** Write a whole file, creating its folder. The target is replaced only after the new content is complete. */
export function writeFile(file: string, data: string | Buffer): void {
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    fs.writeFileSync(temporary, data);
    fs.renameSync(temporary, file);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw new CliError('write_failed', `Cannot write ${file}: ${messageOf(error)}`);
  }
}

/** One spelling per file: links resolved as far as the path exists, and case ignored on Windows. */
function canonical(p: string): string {
  const full = path.resolve(p);
  const parent = path.dirname(full);
  const real = fs.existsSync(full) ? fs.realpathSync.native(full) : parent === full ? full : path.join(canonical(parent), path.basename(full));
  return process.platform === 'win32' ? real.toLowerCase() : real;
}

/** Refuse an output path inside a folder that this program reads from. */
export function assertOutside(output: string, folder: string): void {
  const relative = path.relative(canonical(folder), canonical(output));
  const outside = relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
  if (!outside) throw new UsageError(`${output} is inside ${folder}, which holds the run logs; choose another place.`, 'output_is_input');
}

/** Refuse an output path that would overwrite one of the inputs. */
export function assertDistinct(output: string, inputs: readonly string[]): void {
  if (inputs.some((i) => canonical(i) === canonical(output))) throw new UsageError(`The output file ${output} is also an input.`, 'output_is_input');
}

const FORBIDDEN_MEMBERS = new Set(['oid', '$ref', 'generation']);

/**
 * Serialize for disk or stdout. The type already excludes bigint; the check catches untyped data that would
 * carry a connection-scoped object id into a file.
 */
export function toJson(value: JsonValue | object, indent?: number): string {
  return JSON.stringify(value, (key, v: unknown) => {
    if (typeof v === 'bigint' || FORBIDDEN_MEMBERS.has(key)) throw new Error(`refusing to serialize connection-scoped value "${key}"`);
    return v;
  }, indent);
}
