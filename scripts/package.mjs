// Builds roon-cli-kit.tgz, the file that people install: the command with the SDK inside, so that npm has nothing else to
// download. Run "npm run build" first.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const target = join(root, 'roon-cli-kit.tgz');
const stage = mkdtempSync(join(tmpdir(), 'roon-cli-package-'));

/** Copies a workspace package with the files its package.json lists. */
const copy = (folder, to) => {
  const manifest = JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8'));
  mkdirSync(to, { recursive: true });
  for (const file of manifest.files) cpSync(join(root, folder, file), join(to, file), { recursive: true });
  delete manifest.scripts; // They need the source code, which is not part of the package.
  return manifest;
};
const save = (folder, manifest) => writeFileSync(join(folder, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);

try {
  const cli = copy('packages/cli', stage);
  cpSync(join(root, 'LICENSE'), join(stage, 'LICENSE'));
  const sdkFolder = join(stage, 'node_modules', '@roon-cli-kit', 'sdk');
  const sdk = copy('packages/sdk', sdkFolder);
  save(sdkFolder, sdk);
  save(stage, { ...cli, bundleDependencies: [sdk.name] });

  // npm is a script on Windows, so it needs a shell there; none of the arguments contain user input.
  const [pack] = Object.values(JSON.parse(execFileSync('npm', ['pack', '--json'], { cwd: stage, shell: process.platform === 'win32', encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })));
  rmSync(target, { force: true });
  cpSync(join(stage, pack.filename), target);
  console.log(`${target}: ${cli.name} ${cli.version}, ${pack.files.length} files, ${Math.round(pack.size / 1024)} KB`);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
