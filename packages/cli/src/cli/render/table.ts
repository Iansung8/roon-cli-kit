/** Display width: East Asian wide and full-width characters take two columns. */
export function displayWidth(s: string): number {
  let width = 0;
  for (const c of s) width += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u.test(c) ? 2 : 1;
  return width;
}

/** Left-aligned columns separated by two spaces. The last column is not padded. */
export function table(rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  const cells = rows.map((r) => r.map((c) => (c === null || c === undefined ? '-' : String(c))));
  const widths: number[] = [];
  for (const r of cells) r.forEach((c, i) => { widths[i] = Math.max(widths.at(i) ?? 0, displayWidth(c)); });
  return cells.map((r) => r.map((c, i) => (i === r.length - 1 ? c : c + ' '.repeat(widths[i] - displayWidth(c)))).join('  ')).join('\n');
}

/** A table with a heading for every column. */
export const listing = (headings: readonly string[], rows: Parameters<typeof table>[0]): string => table([headings.map((h) => h.toUpperCase()), ...rows]);

/** Local time for people; machine output keeps ISO-8601 UTC. */
export function localTime(iso: string | null): string {
  if (iso === null) return 'never';
  const d = new Date(iso);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

export function duration(seconds: number | null): string {
  if (seconds === null) return '-';
  return `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;
}
