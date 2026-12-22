/** Titles for comparison: width and case folded, whitespace and punctuation removed. */
export function normalizeTitle(s: string | null | undefined): string {
  return (s ?? '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}~]/gu, '');
}

/** normalizeTitle without bracketed remarks such as "(Live)" or "【Remastered】". */
export function normalizeWithoutRemarks(s: string | null | undefined): string {
  return normalizeTitle((s ?? '').replace(/[[【(（][^\]】)）]*[\]】)）]/g, ' '));
}

/** Roon marks linked names as [[id|Name]] and escapes brackets; keep the readable text only. */
export function plainName(s: string | null): string | null {
  return s === null ? null : s.replace(/\[\[\d+\|([^\]]*)\]\]/g, '$1').replace(/\\([[\]|])/g, '$1');
}

export function within(a: number | null, b: number | null, seconds: number): boolean {
  return a !== null && b !== null && Math.abs(a - b) <= seconds;
}
