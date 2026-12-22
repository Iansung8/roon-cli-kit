import { randomUUID } from 'crypto';
import * as fs from 'fs';
import { Executor, RunRequest, Step, exitCodeFor } from '../application/executor';
import { Clock, CoreSession } from '../application/ports';
import { DiscoveredCore, discoverCores } from '../adapters/roon/discovery';
import { RoonSession } from '../adapters/roon/session';
import { parseJson, readText, toJson, writeFile } from '../artifacts/files';
import { FileRunLog, FileWriteLock } from '../artifacts/runs';
import { ConfigV1, ExecutionRecordV1, PlanV1 } from '../domain/contracts';
import { Environment, ResolvedConfig, configCandidates, resolveConfig, resolveDataDir } from '../domain/config';
import { ExitCode, PreconditionError, UsageError, messageOf } from '../domain/errors';
import { msysPrefix } from '../domain/paths';
import { parseAction, parseConfig, parsePlan } from '../domain/validate';
import { renderRecord } from './render/records';

export type Io = {
  out(text: string): void;
  err(text: string): void;
  readStdin(): string;
};

export type GlobalOptions = { json: boolean; config?: string; dataDir?: string };

/** Large exports and structural edits can take the Core longer than an ordinary read. */
const SLOW_TIMEOUT_MS = 180_000;

const systemClock: Clock = { now: () => new Date(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

export type Connector = (config: ResolvedConfig, minTimeoutMs: number) => Promise<CoreSession>;
const connectToRoon: Connector = (config, minTimeoutMs) => RoonSession.open({
  host: config.core.host, brokerId: config.core.brokerId, requestTimeoutMs: Math.max(config.core.requestTimeoutMs, minTimeoutMs), profileId: config.core.profileId,
});

/** Replacements for the outside world in tests. */
export type Overrides = { connect?: Connector; clock?: Clock; newId?: () => string; discover?: typeof discoverCores };

/** What a command may use: configuration, output, a Core session and the write engine. */
export class Context {
  exitCode: ExitCode = ExitCode.Ok;
  readonly clock: Clock;
  private file: { path: string; config: ConfigV1 } | null | undefined;

  constructor(
    readonly environment: Environment, readonly globals: GlobalOptions, readonly io: Io,
    private readonly overrides: Overrides = {},
  ) {
    this.clock = overrides.clock ?? systemClock;
  }

  // ---------- configuration ----------

  private configFile(): { path: string; config: ConfigV1 } | null {
    if (this.file !== undefined) return this.file;
    for (const c of configCandidates(this.environment, this.globals.config)) {
      if (!fs.existsSync(c.path)) {
        if (c.explicit) throw new UsageError(`Configuration file ${c.path} does not exist.`, 'no_config');
        continue;
      }
      return this.file = { path: c.path, config: parseConfig(parseJson(readText(c.path), c.path), c.path) };
    }
    return this.file = null;
  }

  get config(): ResolvedConfig {
    return resolveConfig(this.environment, this.configFile(), this.globals.dataDir);
  }

  /**
   * Put the address of a Core into the configuration file in use, or into a new one in the configuration folder of the
   * user. Everything else in the file stays. Returns the path.
   */
  saveCore({ host, brokerId }: { host: string; brokerId: string }): string {
    const candidates = configCandidates(this.environment, this.globals.config);
    const existing = candidates.find((c) => fs.existsSync(c.path));
    const file = (existing ?? candidates[candidates.length - 1]).path;
    let content: object = { schemaVersion: 1, core: { host, brokerId } };
    if (existing) {
      const old = parseJson(readText(file), file) as ConfigV1;
      if (parseConfig(old, file).core.brokerId !== brokerId) {
        throw new PreconditionError('config_exists', `${file} is for another Core. Name a new file with --config, or delete this one first.`);
      }
      content = { ...old, core: { ...old.core, host } };
    }
    writeFile(file, `${toJson(content, 2)}\n`);
    return file;
  }

  /** The configuration if there is one; offline commands work without. */
  get optionalConfig(): ResolvedConfig | null {
    const { env } = this.environment;
    return this.configFile() || (env.ROON_HOST && env.ROON_SERVER_BROKER_ID) ? this.config : null;
  }

  get dataDir(): string {
    return resolveDataDir(this.environment, this.globals.dataDir, this.configFile());
  }

  // ---------- output ----------

  readonly progress = (message: string): void => { this.io.err(message); };

  /** One JSON document with --json, otherwise the text built by `render`. */
  result(data: object, render: () => string): void {
    this.io.out(this.globals.json ? toJson(data) : render());
  }

  /** A JSONL stream with --json, otherwise text. */
  stream(rows: readonly object[], render: () => string): void {
    if (!this.globals.json) this.io.out(render());
    else for (const r of rows) this.io.out(toJson(r));
  }

  // ---------- input ----------

  readPlan(source: string): PlanV1 {
    const at = source === '-' ? 'stdin' : source;
    return parsePlan(parseJson(source === '-' ? this.stdin() : readText(source), at), at);
  }

  /**
   * Text from stdin. Windows PowerShell replaces every character outside of ASCII with a question mark when it pipes text to a
   * program, and a title damaged like this must not get into the library. A real question mark looks the same, so a plan that
   * has one and nothing but ASCII has to come from a file there.
   */
  private stdin(): string {
    const text = this.io.readStdin().replace(/^\uFEFF/, '');
    // eslint-disable-next-line no-control-regex
    if (this.environment.platform === 'win32' && text.includes('?') && /^[\x00-\x7f]*$/.test(text)) {
      throw new UsageError('The text from stdin contains a question mark. Windows PowerShell puts one in place of letters such as é or 夜 in a pipe. Save the plan as a UTF-8 file and name it with --input.', 'invalid_input');
    }
    return text;
  }

  /** A path fragment meant for the Core, unless the shell has already rewritten it. */
  corePath(value: string): string {
    const root = msysPrefix(value, this.environment.env);
    if (root !== null) {
      throw new UsageError(`The shell changed the path to "${value}". Run the command with MSYS_NO_PATHCONV=1, or from PowerShell or cmd.`, 'path_rewritten');
    }
    return value;
  }

  newId(): string {
    return (this.overrides.newId ?? randomUUID)();
  }

  // ---------- Core ----------

  discover(options: { waitMs: number; host?: string }): Promise<DiscoveredCore[]> {
    return (this.overrides.discover ?? discoverCores)(options);
  }

  async withCore<T>(run: (session: CoreSession) => Promise<T>, options: { slow?: boolean } = {}): Promise<T> {
    const { config } = this;
    const session = await (this.overrides.connect ?? connectToRoon)(config, options.slow ? SLOW_TIMEOUT_MS : 0);
    try {
      return await run(session);
    } finally {
      // What the command did is settled; a problem while closing must not replace it.
      try { session.close(); } catch (error) { this.progress(`Problem while closing the connection: ${messageOf(error)}`); }
    }
  }

  /** Run steps through the write engine and report every record. */
  async execute(request: RunRequest): Promise<void> {
    const { config } = this;
    // Actions built from arguments obey the same rules as those from a plan file.
    const check = (s: Step): Step => (s.type === 'backup.create' || s.type === 'storage.rescan' ? s : parseAction(s));
    const { steps: given } = request;
    const steps = typeof given === 'function' ? async (session: CoreSession) => (await given(session)).map(check) : given.map(check);
    const log = new FileRunLog(config.dataDir);
    const executor = new Executor({
      coreId: config.core.brokerId, log, lock: new FileWriteLock(config.dataDir, this.environment.hostname),
      connect: () => (this.overrides.connect ?? connectToRoon)(config, SLOW_TIMEOUT_MS),
      clock: this.clock, newId: () => this.newId(), progress: this.progress,
    });
    const report = (r: ExecutionRecordV1) => { this.io.out(this.globals.json ? toJson(r) : renderRecord(r)); };
    try {
      const records = await executor.run({ ...request, steps }, report);
      this.exitCode = exitCodeFor(records);
      const last = records.at(-1);
      if (Array.isArray(given) && given.length > 1 && last && exitCodeFor([last]) !== ExitCode.Ok) this.progress(`Stopped at action ${last.actionIndex + 1} of ${given.length}.`);
    } finally {
      try { log.close(); } catch (error) { this.progress(`Problem while closing the run log: ${messageOf(error)}`); }
    }
  }
}
