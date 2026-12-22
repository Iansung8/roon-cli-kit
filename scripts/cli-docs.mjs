// Rewrites the generated part of docs/cli.md from the command registry, with the output of the commands on the
// library in docs/examples. Needs a build of the SDK first.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

process.env.TZ = 'UTC';
const root = resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
require('ts-node').register({ transpileOnly: true, project: join(root, 'packages/cli/tsconfig.json') });
const { COMMANDS, GROUPS, groupOf } = require(join(root, 'packages/cli/src/cli/registry.ts'));
const { isExperimental, parameters, usageLine } = require(join(root, 'packages/cli/src/cli/help.ts'));
const { exampleSession, prepareExamples, words } = require(join(root, 'packages/cli/test/support/example-core.ts'));

/** What to run to show the output of a command. Without an entry it is the first example. */
const SHOWN = {
  'album find-in-folder': ['album find-in-folder "Harbor Lights"'],
  'album unhide': ['album set-primary 1201 1202', 'album unhide 1202'],
  'track rename': ['track rename 2101 "Low Tide (Demo)"'],
  'track clear-edits': ['track rename 2101 "Low Tide (Demo)"', 'track clear-edits 1101'],
  'playlist remove': ['playlist remove "Evening" 1 3 --dry-run'],
  'playlist play': ['playlist play "Evening" --output "Desk" --from 2 --volume -30'],
  'zone pause': ['zone pause --output "Kitchen"'],
  'storage ignore remove': ['storage ignore add "/Incoming/"', 'storage ignore remove "/Incoming/"'],
  'audit library': ['audit library --out new.jsonl'],
  'audit plan': ['audit duplicates --snapshot snapshot.jsonl --out findings.jsonl', 'audit plan --findings findings.jsonl --kinds hide_safe --out plan.json'],
  'batch run': ['batch run --input rename.json --dry-run'],
  'log list': ['track rename 2101 "Low Tide (Demo)"', 'log list'],
  'log undo': ['track rename 2101 "Low Tide (Demo)"', 'log undo 00000000-0000-4000-8000-000000000001'],
  'log export': ['track rename 2101 "Low Tide (Demo)"', 'log export --out changes.csv --bom'],
};
/** Commands whose output on the example library would say nothing. */
const SILENT = ['library export', 'zone play', 'zone resume', 'zone stop', 'zone next', 'zone previous'];

async function output(c) {
  if (SILENT.includes(c.path)) return [];
  const run = exampleSession();
  let text = '';
  for (const line of SHOWN[c.path] ?? [c.examples[0].run]) text += `$ roon-cli ${line}\n${await run(words(line))}\n`;
  return [`\`\`\`console\n${text}\`\`\``];
}

const START = '<!-- commands:start -->';
const END = '<!-- commands:end -->';
const cell = (s) => s.replaceAll('|', '\\|');
const anchor = (path) => path.replaceAll(' ', '-');
const title = (group) => group[0].toUpperCase() + group.slice(1);
const KIND = { offline: 'local files', read: 'reads', write: 'changes', control: 'playback' };

const table = (headings, rows) => [`| ${headings.join(' | ')} |`, `|${headings.map(() => '---|').join('')}`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');

/** Mark options and link the commands that a text mentions in quotes. */
const rich = (s) => s
  .replace(/(?<![`\w-])--[a-z][a-z-]*/g, (o) => `\`${o}\``)
  .replace(/"([a-z][a-z -]*)"/g, (quoted, path) => (COMMANDS.some((c) => c.path === path) ? `[\`${path}\`](#${anchor(path)})` : quoted));

const command = async (c) => [
  `### ${c.path}`,
  `${c.summary}.`,
  `\`\`\`text\n${usageLine(c)}\n\`\`\``,
  ...(c.details ?? []).map(rich),
  ...(isExperimental(c) ? ['Experimental: not yet verified against a live Core.'] : []),
  ...(parameters(c).length ? [table(['Argument or option', 'Meaning'], parameters(c).map(([label, meaning]) => [`\`${label}\``, rich(meaning)]))] : []),
  `\`\`\`bash\n${c.examples.map((e) => `# ${e.note}\nroon-cli ${e.run}`).join('\n')}\n\`\`\``,
  ...await output(c),
  `With \`--json\`: ${c.returns ?? 'an [execution record](data-formats.md#execution-record)'}.`,
].join('\n\n');

const overview = table(['Command', 'What it does', 'Kind'], COMMANDS.map((c) => [`[\`${c.path}\`](#${anchor(c.path)})`, c.summary, KIND[c.access]]));
const groups = [];
const home = process.cwd();
const work = mkdtempSync(join(tmpdir(), 'roon-cli-docs-'));
try {
  prepareExamples(work);
  for (const [g, about] of Object.entries(GROUPS)) {
    groups.push(`## ${title(g)}`, rich(about));
    for (const c of COMMANDS.filter((x) => groupOf(x) === g)) groups.push(await command(c));
  }
} finally {
  process.chdir(home);
  rmSync(work, { recursive: true, force: true });
}

const file = join(root, 'docs/cli.md');
const [head, rest] = readFileSync(file, 'utf8').split(START);
if (!rest?.includes(END)) throw new Error(`${file} has no command markers`);
writeFileSync(file, `${head}${START}\n\n## All commands\n\n${overview}\n\n${groups.join('\n\n')}\n\n${END}${rest.split(END)[1]}`);
