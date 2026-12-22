// Installs the command the way the README describes, into a temporary prefix, and runs it from another folder.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const work = mkdtempSync(join(tmpdir(), 'roon-cli-smoke-'));
const prefix = join(work, 'prefix');
const windows = process.platform === 'win32';
// npm is a script on Windows, so it needs a shell there; none of the arguments contain user input.
const npm = (args, cwd) => execFileSync('npm', args, { cwd, shell: windows, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const quote = (s) => (windows ? `"${s}"` : s);

let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : `\n${detail}`}`);
  if (!ok) failed++;
};

try {
  npm(['install', '--global', '--prefix', quote(prefix), quote('./packages/cli')], root);
  const bin = windows ? join(prefix, 'roon-cli.cmd') : join(prefix, 'bin', 'roon-cli');
  check('command is installed', existsSync(bin), bin);
  const env = { ...process.env, ROON_HOST: '', ROON_SERVER_BROKER_ID: '', ROON_CLI_CONFIG: '' };
  const run = (...args) => spawnSync(windows ? quote(bin) : bin, args, { cwd: work, env, encoding: 'utf8', shell: windows });

  const version = run('--version');
  check('--version', version.status === 0 && /^\d+\.\d+\.\d+/.test(version.stdout), version.stderr);
  const help = run('--help');
  check('--help', help.status === 0 && help.stdout.includes('Exit codes:'), help.stderr);
  const usage = run('album', 'show', 'not-an-id');
  check('invalid arguments exit with 2', usage.status === 2, `status ${usage.status}`);
  const example = join(root, 'docs', 'examples', 'snapshot.jsonl');
  const audit = run('audit', 'duplicates', '--snapshot', quote(example), '--out', 'new-folder/findings.jsonl', '--json');
  check('offline audit creates its output folder', audit.status === 0 && existsSync(join(work, 'new-folder', 'findings.jsonl')), audit.stderr);

  for (const [name, wanted] of [['cli', ['dist/cli/index.js', 'package.json']], ['sdk', ['dist/index.js', 'LICENSE', 'UPSTREAM_DIFF.md']]]) {
    const [pack] = Object.values(JSON.parse(npm(['pack', '--dry-run', '--json'], join(root, 'packages', name))));
    const files = pack.files.map((f) => f.path);
    check(`${name} package has its files`, wanted.every((w) => files.includes(w)), files.join('\n'));
    check(`${name} package has no sources or tests`, !files.some((f) => /^(src|test)\//.test(f) || f.includes('.test.')), files.join('\n'));
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
