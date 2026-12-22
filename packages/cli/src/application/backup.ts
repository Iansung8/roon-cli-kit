import { CliError } from '../domain/errors';
import { BackupStatus, Clock, CoreSession, Progress, RpcOutcome } from './ports';

export const BACKUP_TIMEOUT_MS = 15 * 60_000;
const POLL_MS = 15_000;
/** The clocks of the Core and of this machine may differ by this much. */
const CLOCK_SKEW_MS = 60 * 60_000;

/**
 * Start a one-off backup and wait for its result. The Core drops every client while it backs up, so
 * progress is observed over new connections and the session ends up on a fresh one.
 */
export async function createBackup(
  session: CoreSession, onDispatch: () => void, deps: { clock: Clock; progress: Progress; timeoutMs?: number },
): Promise<RpcOutcome> {
  const { clock, progress } = deps;
  const before = await session.reader.backupStatus();
  const startedAt = clock.now().getTime();
  /**
   * Whether a result belongs to this backup. An older result can show up late and a clock can be wrong, so the time has to
   * lie between the start and now, and a previous time only counts when it is possible at all.
   */
  const isNew = (time: string | null, previous: string | null): time is string => {
    if (time === null) return false;
    const at = Date.parse(time);
    const known = previous !== null && Date.parse(previous) <= startedAt + CLOCK_SKEW_MS;
    return at >= startedAt - CLOCK_SKEW_MS && at <= clock.now().getTime() + CLOCK_SKEW_MS && (!known || time > previous);
  };
  const sent = await session.writer(onDispatch).startBackup();
  if (!sent.ok) return sent;
  progress('Backup started; the Core disconnects its clients until it is done.');
  const deadline = startedAt + (deps.timeoutMs ?? BACKUP_TIMEOUT_MS);
  while (clock.now().getTime() < deadline) {
    await clock.sleep(POLL_MS);
    let status: BackupStatus;
    try {
      await session.reconnect();
      status = await session.reader.backupStatus();
    } catch {
      continue; // Unreachable while the backup runs.
    }
    if (status.running) {
      progress(`Backup: ${status.running.stage}${status.running.percent === null ? '' : ` ${status.running.percent}%`}`);
      continue;
    }
    const failed = isNew(status.lastFailureAt, before.lastFailureAt);
    if (isNew(status.lastSuccessAt, before.lastSuccessAt) && !(failed && (status.lastFailureAt ?? '') > status.lastSuccessAt)) return { ok: true, status: 'Success' };
    if (failed) return { ok: false, status: 'BackupFailed' };
    progress('Waiting for the backup.');
  }
  throw new CliError('backup_timeout', 'The backup did not finish in time. It may still be running.');
}
