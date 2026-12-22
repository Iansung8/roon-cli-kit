import { Action, ExecutionRecordV1 } from '../domain/contracts';

const cell = (v: string | number | null | undefined): string => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** The album, playlist or location an action is about, and how many tracks or albums it touches. */
function subject(action: ExecutionRecordV1['action']): { target: string; count: number | null } {
  if (action.type === 'backup.create') return { target: '', count: null };
  if (action.type === 'storage.rescan') return { target: action.locationIds.join(' '), count: action.locationIds.length };
  const a: Action = action;
  switch (a.type) {
    case 'album.favorite':
    case 'album.addToLibrary':
    case 'track.clearEdits': return { target: a.albumId, count: null };
    case 'album.unhide': return { target: a.albumIds.join(' '), count: a.albumIds.length };
    case 'album.setPrimary': return { target: a.primaryAlbumId, count: a.otherAlbumIds.length };
    case 'album.merge': return { target: a.targetAlbumId ?? 'new', count: a.assignments.length };
    case 'album.identify': return { target: a.albumId, count: a.trackMappings.length };
    case 'track.rename': return { target: a.items.map((i) => i.trackId).join(' '), count: a.items.length };
    case 'playlist.create': return { target: a.name, count: a.trackIds.length };
    case 'playlist.addTracks': return { target: a.playlistId, count: a.trackIds.length };
    case 'playlist.removeEntries': return { target: a.playlistId, count: a.itemIds.length };
    case 'playlist.delete':
    case 'playlist.replaceWithLibrary': return { target: a.playlistId, count: null };
    case 'storage.ignore': return { target: `${a.op} ${a.pattern}`, count: null };
  }
}

const COLUMNS = [
  'startedAt', 'finishedAt', 'command', 'action', 'target', 'items', 'status', 'verification', 'rpcStatus', 'reversible',
  'error', 'runId', 'planId', 'actionIndex', 'coreId', 'coreBuild', 'details',
] as const;

/** One row per action. `details` holds the full action as JSON. */
export function runsToCsv(records: readonly ExecutionRecordV1[]): string {
  const rows = records.map((r) => {
    const { target, count } = subject(r.action);
    const row: Record<typeof COLUMNS[number], string | number | null | undefined> = {
      startedAt: r.startedAt, finishedAt: r.finishedAt, command: r.command, action: r.action.type, target, items: count,
      status: r.status, verification: r.verification, rpcStatus: r.rpcStatus, reversible: r.inverse ? 'yes' : 'no',
      error: r.error && `${r.error.code}: ${r.error.message}`, runId: r.runId, planId: r.planId, actionIndex: r.actionIndex,
      coreId: r.coreId, coreBuild: r.coreBuild, details: JSON.stringify(r.action),
    };
    return COLUMNS.map((c) => cell(row[c])).join(',');
  });
  return `${[COLUMNS.join(','), ...rows].join('\r\n')}\r\n`;
}
