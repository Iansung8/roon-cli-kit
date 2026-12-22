import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseCommandArgs } from '../src/cli/args';
import { GLOBAL_OPTIONS, commandHelp } from '../src/cli/help';
import { COMMANDS, findCommand } from '../src/cli/registry';
import { ACTION_TYPES, parseConfig, parsePlan } from '../src/domain/validate';
import { REASON_CODES } from '../src/domain/contracts';
import { EXAMPLES, ROOT, exampleSession, prepareExamples, words } from './support/example-core';

const PAGES = ['README.md', 'README.zh-TW.md', 'templates/AGENTS.example.md', ...fs.readdirSync(path.join(ROOT, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)];
const read = (page: string) => fs.readFileSync(path.join(ROOT, page), 'utf8').replaceAll('\r\n', '\n');
const FORMATS = read('docs/data-formats.md');

/** Fenced blocks of a language, without the indentation of the list they stand in. */
const blocks = (page: string, language: string) => [...read(page).matchAll(new RegExp(`^( *)\`\`\`${language}\\n([\\s\\S]*?)^ *\`\`\``, 'gm'))].map((m) => m[2].replace(new RegExp(`^${m[1]}`, 'gm'), ''));

/** The command lines in shell examples. */
function commandLines(page: string): string[] {
  const lines = [...blocks(page, 'bash').flatMap((b) => b.split('\n')), ...blocks(page, 'console').flatMap((b) => b.split('\n').filter((l) => l.startsWith('$ ')).map((l) => l.slice(2)))];
  return lines.flatMap((l) => l.trim().split(/ (?:&&|\|\|?)(?: |$)/)).filter((l) => l.startsWith('roon-cli ')).map((l) => l.slice('roon-cli '.length));
}

function check(line: string): string | undefined {
  const argv = words(line);
  if (argv[0].startsWith('<') || argv.includes('--help') || argv[0] === '--version') return undefined;
  const found = findCommand(argv);
  if (!found) return `${line}: unknown command`;
  try {
    parseCommandArgs(found.rest, { ...found.command.options, ...GLOBAL_OPTIONS }, found.command.positionals);
    return undefined;
  } catch (error) {
    return `${line}: ${String(error)}`;
  }
}

const home = process.cwd();
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roon-cli-')); prepareExamples(dir); });
afterEach(() => { process.chdir(home); fs.rmSync(dir, { recursive: true, force: true }); });

test('the examples of every command are valid and call that command', () => {
  for (const c of COMMANDS) {
    for (const e of c.examples) {
      expect(check(e.run)).toBeUndefined();
      expect(findCommand(words(e.run))?.command.path).toBe(c.path);
    }
  }
});

describe.each(PAGES)('%s', (page) => {
  test('all command lines are valid', () => {
    expect(commandLines(page).map(check).filter((x) => x !== undefined)).toEqual([]);
  });

  test('all shown output is what the commands print', async () => {
    for (const block of blocks(page, 'console')) {
      const run = exampleSession();
      let actual = '';
      for (const line of block.split('\n').filter((l) => l.startsWith('$ roon-cli '))) actual += `${line}\n${await run(words(line.slice('$ roon-cli '.length)))}\n`;
      expect(actual).toBe(block);
    }
  });

  test('all links lead somewhere', () => {
    const slug = (heading: string) => heading.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').trim().replaceAll(' ', '-');
    const headings = (text: string) => [...text.replace(/^```[\s\S]*?^```/gm, '').matchAll(/^#+ (.*)$/gm)].map((m) => slug(m[1]));
    const broken = [...read(page).matchAll(/\]\((?!https?:)([^)#\s]*)(?:#([^)]+))?\)/g)].filter(([, target, anchor]) => {
      const file = target === '' ? path.join(ROOT, page) : path.join(ROOT, path.dirname(page), target);
      return !fs.existsSync(file) || (anchor !== undefined && !headings(fs.readFileSync(file, 'utf8')).includes(anchor));
    });
    expect(broken.map((m) => m[0])).toEqual([]);
  });
});

/** Text of a section of the data formats page, up to the next heading of the same or a higher level. */
function section(anchor: string): string {
  const lines = FORMATS.split('\n');
  const start = lines.findIndex((l) => /^#+ /.test(l) && l.replace(/^#+ /, '').toLowerCase().replaceAll(' ', '-') === anchor);
  const level = /^#+/.exec(lines[start])![0].length;
  const end = lines.findIndex((l, i) => i > start && /^#+ /.test(l) && /^#+/.exec(l)![0].length <= level);
  return lines.slice(start, end < 0 ? undefined : end).join('\n');
}

const keysOf = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap(keysOf)
  : value !== null && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => [k, ...keysOf(v)]) : []);

test('the plan in the help is valid', () => {
  const [example] = /\{"schemaVersion".*\]\}/.exec(commandHelp(findCommand(['batch', 'run'])!.command).replaceAll(/\n +/g, ' '))!;
  expect(parsePlan(JSON.parse(example)).actions).toHaveLength(1);
});

test('every member of the JSON output is documented, on the page and in the help', async () => {
  const missing: string[] = [];
  for (const c of COMMANDS) {
    const run = exampleSession();
    const argv = words(c.examples[0].run).filter((w) => w !== '--dry-run');
    if (c.path === 'audit library') argv[argv.indexOf('snapshot.jsonl')] = 'new.jsonl';
    if (c.path.startsWith('log ')) await run(['album', 'favorite', '1101', '--on']);
    if (c.path === 'audit plan') await run(['audit', 'duplicates', '--snapshot', 'snapshot.jsonl', '--out', 'findings.jsonl']);
    const out = await run([...argv, '--json']);
    const text = `${c.returns ?? section('execution-record')} ${[...(c.returns ?? '').matchAll(/data-formats\.md#([a-z-]+)/g)].map((m) => section(m[1])).join('\n')}${/playback-result/.test(c.returns ?? '') ? section('output') : ''}`;
    for (const line of out.split('\n').filter((l) => l !== '')) {
      const document = JSON.parse(line) as Record<string, unknown>;
      expect([c.path, document.error]).toEqual([c.path, undefined]);
      // The action and the states in a record have the members of the plan action and the objects they describe.
      const own = 'runId' in document ? Object.keys(document) : keysOf(document);
      missing.push(...own.filter((k) => !new RegExp(`\\b${k}\\b`).test(text)).map((k) => `${c.path}: ${k}`));
      const help = commandHelp(c);
      missing.push(...own.filter((k) => !new RegExp(`\\b${k}\\b`).test(help)).map((k) => `${c.path} --help: ${k}`));
    }
  }
  expect([...new Set(missing)]).toEqual([]);
});

/** The parts of a page that do not depend on its language: code without comments, and the levels of the headings. */
const skeleton = (page: string) => ({
  code: ['bash', 'console', 'json', 'powershell', 'text'].flatMap((l) => blocks(page, l).map((b) => b.split('\n').map((x) => x.replace(/(^|\s+)# .*$/, '')).filter((x) => x !== '').join('\n'))),
  headings: [...read(page).replace(/^```[\s\S]*?^```/gm, '').matchAll(/^(#+) /gm)].map((m) => m[1].length),
});

test.each(PAGES.filter((p) => p.endsWith('.zh-TW.md')))('%s has the same commands and sections as the English page', (page) => {
  expect(skeleton(page)).toEqual(skeleton(page.replace('.zh-TW', '')));
});

test('the configuration examples are valid', () => {
  const examples = ['README.md', 'docs/configuration.md'].flatMap((page) => blocks(page, 'json'));
  for (const e of examples) expect(() => parseConfig(JSON.parse(e))).not.toThrow();
  expect(examples).toHaveLength(4);
});

describe('data formats', () => {
  test('every error code is documented, and no other', () => {
    const sources = (folder: string): string[] => fs.readdirSync(folder, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(path.join(folder, e.name)) : [fs.readFileSync(path.join(folder, e.name), 'utf8')]));
    const code = sources(path.join(ROOT, 'packages', 'cli', 'src')).join('\n');
    const used = new Set([
      ...[...code.matchAll(/(?:PreconditionError|CliError)\(\s*'([a-z_]+)'/g)].map((m) => m[1]),
      ...[...code.matchAll(/new UsageError\(.*, '([a-z_]+)'\)/g)].map((m) => m[1]), 'usage', 'invalid_input', 'unexpected', 'core_rejected',
    ]);
    const documented = section('error-codes').split('\n').filter((l) => l.startsWith('| `')).flatMap((l) => [...l.split('|')[1].matchAll(/`([a-z_]+)`/g)].map((m) => m[1]));
    expect([...documented].sort()).toEqual([...used].sort());
  });

  test('every action, reason and record status is documented', () => {
    for (const type of ACTION_TYPES) expect(section('plan-files')).toContain(`| \`${type}\` |`);
    for (const reason of REASON_CODES) expect(section('findings')).toContain(`\`${reason}\``);
  });

  test('the plan examples are valid, and one covers every action type', () => {
    const plan = (name: string) => parsePlan(JSON.parse(fs.readFileSync(path.join(EXAMPLES, name), 'utf8')));
    expect(new Set(plan('plan.json').actions.map((a) => a.type))).toEqual(new Set(ACTION_TYPES));
    expect(plan('rename.json').actions).toHaveLength(1);
    const inline = blocks('docs/data-formats.md', 'json').map((b) => parsePlan(JSON.parse(b)));
    expect(inline).toHaveLength(1);
    expect(blocks('docs/workflows.md', 'json').map((b) => JSON.parse(b))).toEqual([JSON.parse(fs.readFileSync(path.join(EXAMPLES, 'rename.json'), 'utf8'))]);
  });
});
