#!/usr/bin/env node
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { main } from './main';
import { lineWriter } from './output';

const { version } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')) as { version: string };

void main(process.argv.slice(2), { cwd: process.cwd(), home: os.homedir(), hostname: os.hostname(), platform: process.platform, env: process.env }, {
  out: lineWriter(process.stdout),
  err: lineWriter(process.stderr),
  readStdin: () => fs.readFileSync(0, 'utf8'),
}, version).then((code) => { process.exitCode = code; });
