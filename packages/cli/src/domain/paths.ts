import { PathMapping } from './contracts';

/** Forward slashes, no duplicate or trailing separators. A leading double slash (UNC) is kept. */
export function normalizePath(p: string): string {
  const slashed = p.replace(/\\/g, '/');
  const unc = slashed.startsWith('//');
  const body = slashed.replace(/\/+/g, '/').replace(/(.)\/$/, '$1');
  return unc ? `/${body}` : body;
}

export const pathSegments = (p: string): string[] => normalizePath(p).split('/').filter((s) => s !== '');

const isWindowsPath = (p: string): boolean => /^[a-z]:(\/|$)/i.test(p) || p.startsWith('//');

/** The part of `path` below `prefix`, or null when it is not inside it. Whole segments only: /music does not contain /music2. */
export function relativeTo(path: string, prefix: string): string | null {
  const p = normalizePath(path);
  const pre = normalizePath(prefix);
  const fold = (s: string) => (isWindowsPath(pre) ? s.toLowerCase() : s);
  if (fold(p) === fold(pre)) return '';
  const base = pre.endsWith('/') ? pre : `${pre}/`;
  return fold(p).startsWith(fold(base)) ? p.slice(base.length) : null;
}

/** Translate a path reported by the Core to this machine; the longest matching prefix wins. */
export function toLocalPath(corePath: string, mappings: readonly PathMapping[]): string | null {
  const byLength = [...mappings].sort((a, b) => normalizePath(b.corePrefix).length - normalizePath(a.corePrefix).length);
  for (const m of byLength) {
    const rest = relativeTo(corePath, m.corePrefix);
    if (rest === null) continue;
    const separator = m.localRoot.includes('\\') ? '\\' : '/';
    const root = m.localRoot.replace(/[\\/]+$/, '');
    return rest === '' ? root || separator : `${root}${separator}${rest.split('/').join(separator)}`;
  }
  return null;
}

export function folderOf(path: string): string {
  const p = normalizePath(path);
  const i = p.lastIndexOf('/');
  return i <= 0 ? p.slice(0, i + 1) : p.slice(0, i);
}

export const baseName = (path: string): string => pathSegments(path).at(-1) ?? '';

/** True when any whole path segment equals one of the names. */
export function hasFolderNamed(path: string, names: readonly string[]): boolean {
  const wanted = new Set(names.map((n) => n.normalize('NFC').toLowerCase()));
  return pathSegments(path).some((s) => wanted.has(s.normalize('NFC').toLowerCase()));
}

/**
 * Git Bash and MSYS2 rewrite arguments that start with a slash into Windows paths below their own folder.
 * Returns the converted prefix when that happened to `value`, else null.
 */
export function msysPrefix(value: string, env: Record<string, string | undefined>): string | null {
  if (!env.MSYSTEM || !env.EXEPATH) return null;
  const root = normalizePath(env.EXEPATH).replace(/\/(usr\/)?bin$|\/cmd$/i, '');
  return relativeTo(value, root) === null ? null : root;
}
