import { OptionSpec, PositionalSpec } from './args';
import { Command } from './command';
import { COMMANDS, GROUPS, groupOf } from './registry';
import { table } from './render/table';

export const GLOBAL_OPTIONS = {
  json: { type: 'flag', description: 'Print JSON on stdout; messages go to stderr' },
  config: { type: 'path', value: '<file>', description: 'Configuration file (default ./roon-cli.json, then %APPDATA%\\roon-cli\\roon-cli.json or ~/.config/roon-cli/roon-cli.json)' },
  'data-dir': { type: 'path', value: '<folder>', description: 'Where run logs and locks are kept (default roon-cli-data next to the configuration file)' },
  help: { type: 'flag', description: 'Show help for a command or group' },
  version: { type: 'flag', description: 'Show the version' },
} as const satisfies Record<string, OptionSpec>;

const EXIT_CODES = [
  ['0', 'done, or nothing to do'],
  ['1', 'failed; nothing was changed'],
  ['2', 'wrong usage or invalid input; nothing was sent'],
  ['3', 'the Core may have changed; look at its state before trying again'],
];

const optionLabel = (name: string, s: OptionSpec): string => `--${name}${s.type === 'flag' ? '' : s.type === 'choice' ? ` <${s.choices.join('|')}>` : ` ${s.value}`}`;
const positionalLabel = (p: PositionalSpec): string => { const n = `<${p.name}${p.variadic ? '...' : ''}>`; return p.required ? n : `[${n}]`; };

/** Commands that change something count as verified only after a change was made and read back. */
export const isExperimental = (c: Command): boolean => (c.access === 'write' || c.access === 'control' ? c.verified !== 'L2' : c.access === 'read' && c.verified === 'L0');

export function usageLine(c: Command): string {
  if (c.usage !== undefined) return `roon-cli ${c.usage}${'dry-run' in c.options ? ' [--dry-run]' : ''}`;
  const required = Object.entries(c.options).filter(([, s]) => s.required).map(([n, s]) => optionLabel(n, s));
  const optional = Object.values(c.options).some((s) => !s.required) ? ['[options]'] : [];
  return ['roon-cli', c.path, ...c.positionals.map(positionalLabel), ...required, ...optional].join(' ');
}

/** Arguments and options of a command as label and meaning. */
export const parameters = (c: Command): [string, string][] => [
  ...c.positionals.map((p): [string, string] => [`<${p.name}>`, p.description]),
  ...Object.entries(c.options).map(([n, s]): [string, string] => [optionLabel(n, s), `${s.description}${s.required ? ' (required)' : ''}`]),
];

const DOCS = 'Workflows and data formats: https://github.com/Iansung8/roon-cli-kit/tree/main/docs';
const plain = (markdown: string) => markdown.replace(/\[([^[\]]+)\]\(([^)]+)\)/g, '$1').replaceAll('`', '');
const indent = (s: string) => s.split('\n').map((l) => (l ? `  ${l}` : l)).join('\n');
const wrap = (s: string, width = 100): string => s.split(' ').reduce<string[]>((lines, word) => {
  const last = lines.at(-1);
  if (last === undefined || last.length + word.length + 1 > width) return [...lines, word];
  return [...lines.slice(0, -1), `${last} ${word}`];
}, []).join('\n');
const globalOptions = () => indent(table(Object.entries(GLOBAL_OPTIONS).map(([n, s]) => [optionLabel(n, s), s.description])));

export function commandHelp(c: Command): string {
  const rows = parameters(c);
  const experimental = isExperimental(c) ? ['Experimental: not yet verified against a live Core.'] : [];
  return [
    `${c.summary}.`, '', `Usage: ${usageLine(c)}`,
    ...[...(c.details ?? []), ...experimental].flatMap((d) => ['', wrap(plain(d))]),
    ...(rows.length ? ['', 'Arguments and options:', indent(table(rows))] : []),
    '', 'Examples:', ...c.examples.map((e) => `  roon-cli ${e.run}\n      ${e.note}`),
    '', 'With --json:', indent(wrap(plain(c.returns ?? 'an execution record: status, before, after, error and more'))),
    '', 'Global options:', globalOptions(), '', DOCS,
  ].join('\n');
}

const mark = (c: Command) => (c.access === 'write' ? '*' : c.access === 'control' ? '!' : ' ');
const MARKS = '* changes the library or the Core; --dry-run shows what would change   ! controls playback';
const list = (commands: readonly Command[]) => indent(table(commands.map((c) => [`${c.path}${mark(c)}`, c.summary])));

export function groupHelp(group: keyof typeof GROUPS): string {
  return [GROUPS[group], '', `Usage: roon-cli ${group} <command> [options]`, '', list(COMMANDS.filter((c) => groupOf(c) === group)), '', MARKS, '', `Run "roon-cli ${group} <command> --help" for details and examples.`].join('\n');
}

export function overview(): string {
  return [
    'Edit your Roon library, manage playlists and control playback.', '', 'Usage: roon-cli <command> [options]', '', 'Commands:', list(COMMANDS), '',
    MARKS, '', 'Global options:', globalOptions(), '', 'Exit codes:', indent(table(EXIT_CODES)), '',
    'Run "roon-cli <command> --help" for details and examples.', DOCS,
  ].join('\n');
}
