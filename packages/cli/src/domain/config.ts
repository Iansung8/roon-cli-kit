import * as path from 'path';
import { ConfigV1, PathMapping } from './contracts';
import { UsageError } from './errors';
import { coreId } from './validate';

export const CONFIG_FILE = 'roon-cli.json';
export const DATA_DIR = 'roon-cli-data';
export const DEFAULT_TIMEOUT_MS = 15_000;

export type Environment = {
  cwd: string;
  home: string;
  hostname: string;
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
};

export type ResolvedConfig = {
  core: { host: string; brokerId: string; requestTimeoutMs: number; profileId: string | null };
  dataDir: string;
  pathMappings: PathMapping[];
  preferFolders: string[];
  avoidFolders: string[];
};

const pathsFor = (platform: NodeJS.Platform) => (platform === 'win32' ? path.win32 : path.posix);

/**
 * Where to look for the configuration file, in order. An explicit path (flag or ROON_CLI_CONFIG) is the
 * only candidate, so a typo there is reported instead of silently using another Core.
 */
export function configCandidates(e: Environment, flag?: string): { path: string; explicit: boolean }[] {
  const p = pathsFor(e.platform);
  const explicit = flag ?? (e.env.ROON_CLI_CONFIG || undefined);
  if (explicit !== undefined) return [{ path: p.resolve(e.cwd, explicit), explicit: true }];
  const userDir = e.platform === 'win32'
    ? p.join(e.env.APPDATA || p.join(e.home, 'AppData', 'Roaming'), 'roon-cli')
    : p.join(e.env.XDG_CONFIG_HOME || p.join(e.home, '.config'), 'roon-cli');
  return [p.join(e.cwd, CONFIG_FILE), p.join(userDir, CONFIG_FILE)].map((x) => ({ path: x, explicit: false }));
}

/** Data directory: flag, then `dataDir` of the file (relative to the file), then next to the file, then the working directory. */
export function resolveDataDir(e: Environment, flag: string | undefined, file: { path: string; config: ConfigV1 } | null): string {
  const p = pathsFor(e.platform);
  if (flag !== undefined) return p.resolve(e.cwd, flag);
  if (file) return p.resolve(p.dirname(file.path), file.config.dataDir ?? DATA_DIR);
  return p.join(e.cwd, DATA_DIR);
}

/** Merge the file (if any) with ROON_HOST and ROON_SERVER_BROKER_ID; both variables together replace the file. */
export function resolveConfig(e: Environment, file: { path: string; config: ConfigV1 } | null, dataDirFlag?: string): ResolvedConfig {
  const host = e.env.ROON_HOST || file?.config.core.host;
  const broker = e.env.ROON_SERVER_BROKER_ID || file?.config.core.brokerId;
  if (!host || !broker) {
    throw new UsageError(
      `No Core configured. Create ${CONFIG_FILE} (see "roon-cli core discover") or set ROON_HOST and ROON_SERVER_BROKER_ID.`,
      'no_config',
    );
  }
  return {
    core: {
      host,
      brokerId: coreId(broker, e.env.ROON_SERVER_BROKER_ID ? 'ROON_SERVER_BROKER_ID' : 'config.core.brokerId'),
      requestTimeoutMs: file?.config.core.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS,
      profileId: file?.config.core.profileId ?? null,
    },
    dataDir: resolveDataDir(e, dataDirFlag, file),
    pathMappings: file?.config.pathMappings ?? [],
    preferFolders: file?.config.versions?.preferFolders ?? [],
    avoidFolders: file?.config.versions?.avoidFolders ?? [],
  };
}
