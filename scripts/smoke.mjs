// Builds the file that people install, installs it into a temporary prefix, and runs the command from another folder.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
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
  execFileSync(process.execPath, [join(root, 'scripts', 'package.mjs')], { stdio: ['ignore', 'ignore', 'inherit'] });
  // Offline with an empty cache: the file has to contain everything.
  npm(['install', '--global', '--offline', '--cache', quote(join(work, 'cache')), '--prefix', quote(prefix), quote(join(root, 'roon-cli-kit.tgz'))], work);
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

  const installed = join(prefix, ...(windows ? [] : ['lib']), 'node_modules', 'roon-cli-kit');
  check('it does not depend on this folder', !lstatSync(installed).isSymbolicLink(), installed);
  const files = readdirSync(installed, { recursive: true }).map((f) => f.replaceAll('\\', '/'));
  const sdk = 'node_modules/@roon-cli-kit/sdk';
  check('package has its files', ['LICENSE', 'dist/cli/index.js', `${sdk}/dist/index.js`, `${sdk}/LICENSE`, `${sdk}/UPSTREAM_DIFF.md`].every((f) => files.includes(f)), files.join('\n'));
  check('package has no sources or tests', !files.some((f) => /(^|\/)(src|test)\//.test(f) || f.includes('.test.')), files.join('\n'));
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
