import { takeSnapshot } from '../../application/snapshot';
import { runsToCsv } from '../../artifacts/csv';
import { assertDistinct, assertOutside, toJson, writeFile } from '../../artifacts/files';
import { readRun, readRuns, runsDir } from '../../artifacts/runs';
import { SnapshotFile, readFindings, readSnapshot, writeFindings } from '../../artifacts/snapshots';
import { FindingKind } from '../../domain/contracts';
import { classifyDuplicates } from '../../domain/duplicates';
import { ExitCode, PreconditionError, UsageError } from '../../domain/errors';
import { PLANNABLE_KINDS, PlannableKind, planFromFindings } from '../../domain/plans';
import { plural } from '../../domain/text';
import { undoPlan } from '../../domain/undo';
import { DRY_RUN, command } from '../command';
import { recordRow } from '../render/records';
import { listing, table } from '../render/table';

const outOption = (value: string) => ({ type: 'path', value, required: true, description: 'File to write' }) as const;

function parseKinds(raw: string): PlannableKind[] {
  const kinds = raw.split(',').map((k) => k.trim()).filter((k) => k !== '');
  const wrong = kinds.filter((k) => !(PLANNABLE_KINDS as readonly string[]).includes(k));
  if (!kinds.length || wrong.length) throw new UsageError(`--kinds takes a list of ${PLANNABLE_KINDS.join(', ')}${wrong.length ? `; got ${wrong.join(', ')}` : ''}.`);
  return kinds as PlannableKind[];
}

export const auditCommands = [
  command({
    path: 'audit library', summary: 'Read every album into a snapshot file', access: 'read', verified: 'L1', positionals: [],
    details: [
      'The snapshot holds tracks, folders, formats and versions of all albums, one JSON document per line. "audit duplicates" works on this file.',
      'It takes several minutes for thousands of albums. After an interruption, the same command continues where it stopped. Albums that were already read are not read again, so use a new file when the library has changed.',
    ],
    examples: [{ run: 'audit library --out snapshot.jsonl', note: 'Read the whole library, or continue an interrupted snapshot' }],
    returns: '`{ file, albums, errors, complete, resumed }`',
    options: { out: outOption('<file.jsonl>'), limit: { type: 'integer', value: '<n>', description: 'Read at most this many albums now' } },
  }, async (ctx, o) => {
    const file = new SnapshotFile(o.out, ctx.config.core.brokerId);
    const now = () => ctx.clock.now().toISOString();
    const read = async () => {
      try {
        return await ctx.withCore(async (s) => {
          file.start({ schemaVersion: 1, kind: 'snapshot_header', snapshotId: ctx.newId(), coreId: s.identity.coreId, coreBuild: s.identity.build, createdAt: now() });
          const { complete } = await takeSnapshot(s, file, ctx.progress, o.limit);
          if (complete) file.append({ kind: 'snapshot_end', ...file.totals, finishedAt: now() });
          return { file: o.out, ...file.totals, complete, resumed: file.resumed };
        });
      } finally {
        file.close();
      }
    };
    const result = await read();
    if (result.errors) ctx.exitCode = ExitCode.Failed;
    ctx.result(result, () => `${result.albums} albums in ${o.out}${result.errors ? `, ${result.errors} could not be read; run the command again to retry them` : ''}${result.complete ? '' : ' (not complete yet)'}.`);
  }),
  command({
    path: 'audit duplicates', summary: 'Find split albums and duplicate copies in a snapshot', access: 'offline', verified: 'L0', positionals: [],
    details: [
      'Sorts what it finds into four kinds. `merge_safe`: parts of one album whose track numbers complete each other. `merge_partial`: the same, with gaps in the numbering. `hide_safe`: a copy whose tracks are all in another version that sounds at least as good. `review`: looks related, but needs a decision; `reasonCodes` says why.',
      '`versions.preferFolders` and `versions.avoidFolders` in the configuration decide which copy stays.',
    ],
    examples: [{ run: 'audit duplicates --snapshot snapshot.jsonl --out findings.jsonl', note: 'Compare all albums of the snapshot' }],
    returns: '`{ file, albums, counts: { merge_safe, merge_partial, hide_safe, review } }`. The file has one [finding](data-formats.md#findings) per line',
    options: { snapshot: { type: 'path', value: '<file.jsonl>', required: true, description: 'File from "audit library"' }, out: outOption('<file.jsonl>') },
  }, (ctx, o) => {
    assertDistinct(o.out, [o.snapshot]);
    const createdAt = ctx.clock.now().toISOString();
    const config = ctx.optionalConfig;
    const snapshot = readSnapshot(o.snapshot);
    if (!snapshot.complete || snapshot.failedIds.length) ctx.progress('The snapshot is incomplete, so some duplicates may be missing.');
    const findings = classifyDuplicates(snapshot.albums, { preferFolders: config?.preferFolders ?? [], avoidFolders: config?.avoidFolders ?? [] });
    const { snapshotId, coreId, coreBuild } = snapshot.header;
    writeFindings(o.out, { schemaVersion: 1, kind: 'findings_header', findingsId: ctx.newId(), sourceSnapshotId: snapshotId, coreId, coreBuild, createdAt }, findings);
    const counts: Record<FindingKind, number> = { merge_safe: 0, merge_partial: 0, hide_safe: 0, review: 0 };
    for (const f of findings) counts[f.kind]++;
    ctx.result({ file: o.out, albums: snapshot.albums.length, counts }, () => [`${snapshot.albums.length} albums compared, findings in ${o.out}`, table(Object.entries(counts))].join('\n'));
  }),
  command({
    path: 'audit plan', summary: 'Turn findings into a plan for "batch run"', access: 'offline', verified: 'L0', positionals: [],
    details: ['Merges become album.merge actions, copies become album.setPrimary actions. Edit the plan before running it if you want to leave something out.'],
    examples: [{ run: 'audit plan --findings findings.jsonl --kinds hide_safe --out plan.json', note: 'Hide the copies, leave split albums alone' }],
    returns: '`{ file, planId, actions }`',
    options: {
      findings: { type: 'path', value: '<file.jsonl>', required: true, description: 'File from "audit duplicates"' },
      kinds: { type: 'string', value: '<kind,...>', required: true, description: `What to put into the plan, separated by commas: ${PLANNABLE_KINDS.join(', ')}` }, out: outOption('<plan.json>'),
    },
  }, (ctx, o) => {
    const kinds = parseKinds(o.kinds);
    assertDistinct(o.out, [o.findings]);
    const { header, findings } = readFindings(o.findings);
    const plan = planFromFindings(header, findings, kinds, { planId: ctx.newId(), createdAt: ctx.clock.now().toISOString() });
    writeFile(o.out, `${toJson(plan, 2)}\n`);
    ctx.result({ file: o.out, planId: plan.planId, actions: plan.actions.length }, () => `${plural(plan.actions.length, 'action')} in ${o.out}. See what they do with: roon-cli batch run --input ${o.out} --dry-run`);
  }),
  command({
    path: 'batch run', summary: 'Run many changes from a plan file', access: 'write', verified: 'L2', positionals: [],
    details: [
      'Checks all actions of the plan first. If one of them cannot run, nothing is changed. Then the actions run in order, and the first one that fails or whose outcome is unknown stops the rest.',
      '"audit plan" writes such files, and you can write them yourself: see [plan files](data-formats.md#plan-files). A plan is JSON, for example:',
      '`{"schemaVersion":1,"actions":[{"type":"track.rename","items":[{"trackId":"2101","title":"Renamed"}]}]}`',
      'To get the action for another change to the library or a playlist, run its command with `--dry-run --json` and copy `action` from the output into `actions`.',
    ],
    examples: [{ run: 'batch run --input plan.json --dry-run', note: 'See what every action would change' }, { run: 'batch run --input plan.json', note: 'Run them' }],
    returns: 'one [execution record](data-formats.md#execution-record) per line, for every action that was reached',
    options: { input: { type: 'path', value: '<file|->', required: true, description: 'Plan file, or - to read it from stdin' }, ...DRY_RUN },
  }, async (ctx, o) => {
    const plan = ctx.readPlan(o.input);
    await ctx.execute({ command: 'batch run', steps: plan.actions, plan: { planId: plan.planId, coreId: plan.coreId }, dryRun: o['dry-run'] });
  }),
  command({
    path: 'log list', summary: 'List the changes made with roon-cli, newest first', access: 'offline', verified: 'L0', positionals: [],
    details: ['Reads the run logs in the data directory of this machine. Each line has the time, the result, what was changed, and the run that "log undo" takes.'],
    options: { limit: { type: 'integer', value: '<n>', description: 'Number of changes (default 20)' } },
    examples: [{ run: 'log list', note: 'The last 20 changes' }],
    returns: 'one [execution record](data-formats.md#execution-record) per line',
  }, (ctx, o) => {
    const records = readRuns(ctx.dataDir, ctx.progress).reverse().slice(0, o.limit ?? 20);
    ctx.stream(records, () => (records.length ? listing(['time', 'result', 'change', 'run'], records.map(recordRow)) : 'Nothing was changed yet.'));
  }),
  command({
    path: 'log undo', summary: 'Undo the changes of a run', access: 'write', verified: 'L2',
    details: [
      'Restores the state that the run log recorded before the change. If the run contains a change that cannot be undone, the command changes nothing and names it. [Undo a change](workflows.md#undo-a-change) lists what can be undone, and what to do about the rest.',
      'What was changed again since the run is left alone: the command then stops with `state_changed` before it changes anything. If something else changes a target while a run with several changes is being undone, it stops there with exit code 3, and the steps before stay undone.',
    ],
    positionals: [{ name: 'run', type: 'string', required: true, description: 'Run from "log list", or from the output of the command that made the change' }], options: DRY_RUN,
    examples: [
      { run: 'log undo 00000000-0000-4000-8000-000000000001 --dry-run', note: 'See what would be restored' },
      { run: 'log undo 00000000-0000-4000-8000-000000000001', note: 'Restore it' },
    ],
    returns: 'one [execution record](data-formats.md#execution-record) per line',
  }, async (ctx, o, [run]) => {
    const records = readRun(ctx.dataDir, run);
    if (!records) throw new PreconditionError('run_not_found', `There is no run ${run} in the run logs (see "log list").`);
    const { coreId, actions, startFrom } = undoPlan(run, records);
    await ctx.execute({ command: 'log undo', steps: actions, startFrom, plan: { planId: `undo ${run}`, coreId }, dryRun: o['dry-run'] });
  }),
  command({
    path: 'log export', summary: 'Write the changes made with roon-cli to a CSV file', access: 'offline', verified: 'L0', positionals: [],
    details: ['One row per change, with its time, target and result. Reads the run logs in the data directory of this machine.'],
    examples: [{ run: 'log export --out changes.csv --bom', note: 'A file that Excel opens with the right characters' }],
    returns: '`{ file, records, problems }`',
    options: { out: outOption('<file.csv>'), bom: { type: 'flag', description: 'Write a byte order mark, which Excel needs to detect UTF-8' } },
  }, (ctx, o) => {
    assertOutside(o.out, runsDir(ctx.dataDir));
    let problems = 0;
    const records = readRuns(ctx.dataDir, (m) => { problems++; ctx.progress(m); });
    writeFile(o.out, `${o.bom ? '\uFEFF' : ''}${runsToCsv(records)}`);
    ctx.result({ file: o.out, records: records.length, problems }, () => `${plural(records.length, 'change')} written to ${o.out}.`);
  }),
];
