import { BinaryReader, RoonObject, isRef } from '@roon-cli-kit/sdk';
import { AlbumSource } from '../../domain/contracts';

export type Struct = Record<string, unknown>;

/** Member of a pushed object or inline struct by its short name; wire names are `<type> <owner>::<name>`. */
export function member(o: RoonObject | Struct | null | undefined, name: string): unknown {
  if (!o) return undefined;
  const fields = 'fields' in o && typeof o.fields === 'object' && o.fields !== null ? o.fields as Struct : o as Struct;
  for (const [k, v] of Object.entries(fields)) if (k.endsWith(`::${name}`)) return v;
  return undefined;
}

export const asStruct = (v: unknown): Struct | undefined => (v !== null && typeof v === 'object' && !isRef(v) && !Buffer.isBuffer(v) ? v as Struct : undefined);
export const asText = (v: unknown): string | null => (typeof v === 'string' ? v : null);
export const asNumber = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** 64-bit ids become decimal strings. Zero is the wire default for "none". */
export const asId = (v: unknown): string | null => (typeof v === 'bigint' && v > 0n ? v.toString() : typeof v === 'number' && v > 0 ? String(v) : null);
export const asHex = (v: unknown): string | null => (v instanceof Uint8Array && v.length > 0 ? Buffer.from(v).toString('hex') : null);

/** Numeric members at their default are left out of a push, so for these a missing member means 0. */
export const numberOrZero = (v: unknown): number => asNumber(v) ?? 0;

/** Per-profile flags such as IsFavorite: count, then for each profile its id and the value (1 is set). */
export function profileFlag(v: unknown, profileId: Uint8Array): boolean {
  if (!(v instanceof Uint8Array)) return false;
  const r = new BinaryReader(v);
  const count = r.flexInt();
  for (let i = 0; i < count && r.remaining > 0; i++) {
    const id = r.sooid();
    const value = r.flexInt();
    if (id.equals(profileId)) return value === 1;
  }
  return false;
}

const TICKS_MASK = (1n << 62n) - 1n;
const UNIX_EPOCH_TICKS = 621355968000000000n;

/** .NET DateTime.ToBinary (kind in the top two bits, 100 ns ticks) to ISO-8601. Only valid for UTC members. */
export function asTimestamp(v: unknown): string | null {
  if (typeof v !== 'bigint') return null;
  const ticks = v & TICKS_MASK;
  return ticks <= UNIX_EPOCH_TICKS ? null : new Date(Number((ticks - UNIX_EPOCH_TICKS) / 10000n)).toISOString();
}

/** Length-prefixed string list. Returns null when the member is missing or malformed. */
export function decodeStringList(v: unknown): string[] | null {
  if (!(v instanceof Uint8Array)) return null;
  const r = new BinaryReader(v);
  const count = r.flexInt();
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    if (r.remaining <= 0) return null;
    out.push(r.string() ?? '');
  }
  return r.remaining === 0 ? out : null;
}

export type Edit = { field: string; value: unknown; added: unknown; removed: unknown; type: string };

/** The user's edits in an edit-info struct. HasEditLayer alone does not mean that there is one. */
export function editsIn(info: Struct): Edit[] {
  const listChanged = (v: unknown) => v instanceof Uint8Array && v.length > 0 && v[0] !== 0;
  return Object.entries(info).flatMap(([key, content]) => {
    const wrapper = asStruct(content);
    const name = key.split('::').pop() ?? key;
    if (!wrapper || name.startsWith('$')) return [];
    const [value, added, removed] = [member(wrapper, 'EditValue'), member(wrapper, 'AddValues'), member(wrapper, 'RemoveValues')];
    const edited = (value !== undefined && value !== null) || listChanged(added) || listChanged(removed);
    return edited ? [{ field: name, value, added, removed, type: asText(wrapper.$type) ?? '' }] : [];
  });
}

const SOURCES: Record<number, AlbumSource> = { 1: 'local', 128: 'tidal', 256: 'qobuz', 2048: 'kkbox', 4096: 'nugs' };
export const sourceOf = (v: unknown): AlbumSource => SOURCES[numberOrZero(v)] ?? 'other';
