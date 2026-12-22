import { parseArgs } from 'util';
import { UsageError } from '../domain/errors';
import { isDecimalId } from '../domain/validate';

type OptionBase = { description: string; required?: boolean };
export type OptionSpec = OptionBase & (
  | { type: 'flag' }
  | { type: 'string' | 'path' | 'id' | 'number' | 'integer' | 'duration'; value: string }
  | { type: 'choice'; choices: readonly string[] }
);
export type PositionalSpec = { name: string; type: 'string' | 'id' | 'number' | 'integer'; required: boolean; variadic?: boolean; description: string };

type OptionValue<S extends OptionSpec> =
  S extends { type: 'flag' } ? boolean
    : S extends { type: 'number' | 'integer' | 'duration' } ? (S extends { required: true } ? number : number | undefined)
      : S extends { type: 'choice'; choices: readonly (infer C)[] } ? (S extends { required: true } ? C : C | undefined)
        : S extends { required: true } ? string : string | undefined;
export type OptionValues<O extends Record<string, OptionSpec>> = { [K in keyof O]: OptionValue<O[K]> };

const UNITS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000 };

function convert(spec: OptionSpec | PositionalSpec, raw: string, label: string): string | number {
  const bad = (expected: string): never => { throw new UsageError(`${label}: expected ${expected}, got "${raw}".`); };
  switch (spec.type) {
    case 'number': return raw.trim() !== '' && Number.isFinite(Number(raw)) ? Number(raw) : bad('a number');
    case 'integer': return /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) && Number(raw) > 0 ? Number(raw) : bad('a positive integer');
    case 'duration': {
      const m = /^(\d+)(s|m|h)$/.exec(raw);
      return m && Number(m[1]) > 0 ? Number(m[1]) * UNITS[m[2]] : bad('a duration such as 90s, 15m or 1h');
    }
    case 'id': return isDecimalId(raw) ? raw : bad('a numeric id');
    case 'choice': return spec.choices.includes(raw) ? raw : bad(`one of ${spec.choices.join(', ')}`);
    default: return raw === '' ? bad('a value') : raw;
  }
}

const NEGATIVE = /^-\d+(\.\d+)?$/;
const MARK = '\u0000';

/**
 * parseArgs reads "-16" as short options. Attach a negative number to the value option before it, or mark it
 * so that it is recognised as a positional.
 */
function protectNegatives(argv: readonly string[], options: Record<string, OptionSpec>): string[] {
  const out: string[] = [];
  for (const [i, a] of argv.entries()) {
    const previous = argv.at(i - 1) ?? '';
    const spec = i > 0 && previous.startsWith('--') ? options[previous.slice(2)] : undefined;
    if (!NEGATIVE.test(a)) out.push(a);
    else if (spec && spec.type !== 'flag') out[out.length - 1] = `${previous}=${a}`;
    else out.push(`${MARK}${a}`);
  }
  return out;
}

export type ParsedArgs = { options: Record<string, string | number | boolean | undefined>; positionals: (string | number)[] };

/** Parse and convert the arguments of one command. Every mistake is a UsageError, so nothing connects before this succeeds. */
export function parseCommandArgs(argv: readonly string[], options: Record<string, OptionSpec>, positionals: readonly PositionalSpec[]): ParsedArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: protectNegatives(argv, options), allowPositionals: true, strict: true, tokens: true,
      options: Object.fromEntries(Object.entries(options).map(([k, s]) => [k, { type: s.type === 'flag' ? 'boolean' as const : 'string' as const }])),
    });
  } catch (error) {
    throw new UsageError((error instanceof Error ? error.message : String(error)).replaceAll(MARK, '').split('. To specify')[0]);
  }
  const seen = new Set<string>();
  for (const t of parsed.tokens) {
    if (t.kind !== 'option') continue;
    if (seen.has(t.name)) throw new UsageError(`--${t.name} is given more than once.`);
    seen.add(t.name);
  }
  const values: ParsedArgs['options'] = {};
  for (const [name, spec] of Object.entries(options)) {
    const raw = parsed.values[name];
    if (raw === undefined) {
      if (spec.required) throw new UsageError(`--${name} is required.`);
      values[name] = spec.type === 'flag' ? false : undefined;
    } else {
      values[name] = typeof raw === 'string' ? convert(spec, raw, `--${name}`) : raw === true;
    }
  }
  const given = parsed.positionals.map((p) => p.replaceAll(MARK, ''));
  const last = positionals.at(-1);
  const required = positionals.filter((p) => p.required);
  if (given.length < required.length) throw new UsageError(`Missing <${required[given.length].name}>.`);
  if (!last?.variadic && given.length > positionals.length) throw new UsageError(`Unexpected argument "${given[positionals.length]}".`);
  const converted = given.map((g, i) => {
    const spec = positionals[Math.min(i, positionals.length - 1)];
    return convert(spec, g, `<${spec.name}>`);
  });
  return { options: values, positionals: converted };
}
