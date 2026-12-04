import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { NativeUiaSession } from './native-uia-client.mjs';
import { ownedForeground, PERFORMANCE_POLICY, percentile } from './performance-policy.mjs';
import { createPerformanceFixture } from './performance-fixture.mjs';
import { VisualSession, environment, protectedData, runtimeFiles } from './qa-visual-core.mjs';

const base = 'D:/03_github_projects/Agent_Management/Agent_Resource_Manager/validation/manager-data';
const root = join(base, 'native-visual-search-observation-8ea6521');
const executable = join(process.env.RUNNER_TEMP, 'arm-native-performance', 'agent-resource-manager.exe');
const receipt = JSON.parse(await readFile(join(dirname(executable), 'BUILD_INFO.native-validation.json'), 'utf8'));
const digest = value => createHash('sha256').update(value).digest('hex');
const policy = { pairs: 12, maximumChecks: 18, taskTimeoutMs: 25000, totalMeasurementMs: 165000 };
const variant = { baseline: 'search', scoped: 'searchWithPairedObservation' };
const action = 'check_now';
const measurements = [];

assert(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted');
assert.equal(process.env.GITHUB_REPOSITORY, 'Zerozero05/Agent_Resource_Manager');
assert.equal(process.env.GITHUB_REF_NAME, 'codex/qa-search-observation-8ea6521-20261204');
assert.equal(receipt.sourceCommit, process.env.PRODUCT_SOURCE);
assert.equal(receipt.workflowCommit, process.env.CANDIDATE_BUILD_COMMIT);
assert.equal(String(receipt.workflowRunId), process.env.CANDIDATE_BUILD_RUN);
assert.equal(receipt.buildMode, 'release');
assert.equal(receipt.executableSha256, process.env.CANDIDATE_SHA256);
assert.equal(digest(await readFile(executable)), receipt.executableSha256);
assert.equal(PERFORMANCE_POLICY.localP95LimitMs, 200);
const frames = JSON.parse(await readFile('scripts/qa-input/manifest.json', 'utf8')).frame;
await mkdir(base, { recursive: true });
await mkdir(root);
await mkdir(join(root, 'temp'));
const path = join(root, 'paired-search-result.json');
const report = {
  scope: 'Paired instrumentation diagnostic only. Both observations include the identical native input dispatch and require the painted result.',
  source: receipt.sourceCommit, candidateSha256: receipt.executableSha256,
  workflowCommit: process.env.GITHUB_SHA, machine: { image: process.env.ImageOS, version: process.env.ImageVersion },
  policy, status: 'incomplete', attempts: measurements,
};
const save = () => writeFile(path, JSON.stringify(report, null, 2) + '\n');
await save();
const dataset = await createPerformanceFixture(root, 'fixture', 100);
const previousFiles = await runtimeFiles(dataset);
const previousData = protectedData(dataset);
const now = () => Date.now();
const date = value => typeof value === 'string' ? Date.parse(value) : NaN;
const rows = value => value == null ? [] : Array.isArray(value) ? value : [value];

async function until(limit, read, reason) {
  const deadline = performance.now() + limit;
  do {
    const result = await read();
    if (result) return result;
    await sleep(25);
  } while (performance.now() < deadline);
  throw new Error(reason);
}

async function startCheck(app) {
  const known = new Set((await app.call('tasks')).tasks.map(task => task.id));
  await app.call('check');
  return until(policy.taskTimeoutMs, async () => {
    const tasks = (await app.call('tasks')).tasks.filter(task => task.action === action && !known.has(task.id));
    assert(tasks.length <= 1, 'The UI created more than one check.');
    return tasks[0];
  }, 'The exact native check task was not observed.');
}

async function readTask(app, id) {
  const task = (await app.call('task', { taskId: id })).task;
  assert(task?.id === id && task.action === action, 'The exact check task identity changed.');
  return task;
}

async function assertOwned(app, visual) {
  assert(ownedForeground(await app.call('windowIdentity'), app.identity), 'The exact owned native window is no longer foreground.');
  await visual.call('identity');
}

async function resultMatches(app, index) {
  const suffix = String(index).padStart(4, '0');
  const value = await app.call('searchObservationProof');
  assert.deepEqual(value, { value: 'perf-skill-' + suffix, count: 1, targetFound: true });
  const target = rows(await app.call('state', { name: 'Perf Skill ' + suffix, scope: '可横向滚动的 Skill 列表' }));
  assert.equal(target.filter(row => row.type === 'ControlType.Button' && row.enabled && !row.offscreen).length, 1,
    'The independently observed exact result was not actionable.');
  return value;
}

function overlaps(arm, task) {
  const { sample, before, after, beforeObservedAtMs, afterObservedAtMs } = arm;
  const { startedAtUtcMs: start, finishedAtUtcMs: finish } = sample;
  return before.status === 'running' && before.id === task.id && after.id === task.id &&
    before.startedAt === task.startedAt && date(task.startedAt) <= beforeObservedAtMs &&
    beforeObservedAtMs <= start && start <= finish && finish <= afterObservedAtMs &&
    finish <= date(task.finishedAt) &&
    (after.status === 'running' ? after.finishedAt == null :
      after.status === 'succeeded' && after.finishedAt === task.finishedAt && date(after.finishedAt) <= afterObservedAtMs);
}

let app, visual;
try {
  app = await NativeUiaSession.launch({
    executable, sha256: receipt.executableSha256, dataDir: dataset.dataDir, accessibilityInput: true,
    reportPath: join(root, 'paired-search-driver.json'),
  });
  visual = await VisualSession.attach(app.identity, { root, dataset }, environment(root), frames);
  await visual.call('prepareForeground');
  report.identity = app.identity;
  report.dataset = { skillCount: dataset.skillCount, toolCount: dataset.toolCount, fingerprint: dataset.dataFingerprint };
  assert.deepEqual([dataset.skillCount, dataset.toolCount], [1000, 100]);
  for (const [i, op] of Object.values(variant).entries()) {
    await assertOwned(app, visual);
    await app.call(op, { index: 10 + i });
    await resultMatches(app, 10 + i);
    await app.call('clear');
  }

  const deadline = performance.now() + policy.totalMeasurementMs;
  let accepted = 0;
  for (let attempt = 0; attempt < policy.maximumChecks && accepted < policy.pairs && performance.now() < deadline; attempt++) {
    await assertOwned(app, visual);
    const index = 120 + attempt;
    const order = attempt % 2 ? ['scoped', 'baseline'] : ['baseline', 'scoped'];
    const task = await startCheck(app);
    assert(!measurements.some(item => item.taskId === task.id), 'A previously measured check was reused.');
    const pair = { attempt, index, order, taskId: task.id, arms: [] };
    measurements.push(pair);
    await save();
    await until(policy.taskTimeoutMs, async () => {
      const state = await readTask(app, task.id);
      return state.status === 'queued' ? null : state;
    }, 'A queued check did not start.');
    for (const mode of order) {
      await assertOwned(app, visual);
      const before = await readTask(app, task.id), beforeObservedAtMs = now();
      if (before.status !== 'running') break;
      const sample = await app.call(variant[mode], { index });
      const after = await readTask(app, before.id), afterObservedAtMs = now();
      await assertOwned(app, visual);
      assert(sample.foregroundBefore && sample.foregroundAfter && sample.pid === app.identity.pid &&
        sample.windowHandle === app.identity.windowHandle && sample.creationFileTime === app.identity.creationFileTime &&
        sample.condition === 'native-accessibility-input-to-painted-result' && sample.observationMode === 'synchronous-input-then-observation' &&
        sample.category === 'search' && Number.isFinite(sample.durationMs) && sample.durationMs > 0 && sample.dwmPresentationWaitMs > 0,
      'The sample lost the required native paint or foreground evidence.');
      const observed = await resultMatches(app, index);
      pair.arms.push({ mode, before: { id: before.id, status: before.status, startedAt: before.startedAt },
        after: { id: after.id, status: after.status, finishedAt: after.finishedAt },
        beforeObservedAtMs, afterObservedAtMs, sample, observed });
      await save();
      await app.call('clear');
    }
    const done = await until(policy.taskTimeoutMs, async () => {
      const state = await readTask(app, task.id);
      return ['running', 'queued'].includes(state.status) ? null : state;
    }, 'The exact check did not reach a terminal state.');
    assert.equal(done.status, 'succeeded', 'The real native task did not succeed.');
    pair.task = { id: done.id, action: done.action, status: done.status, startedAt: done.startedAt, finishedAt: done.finishedAt };
    pair.accepted = pair.arms.length === 2 && pair.arms.every(arm => overlaps(arm, pair.task));
    if (pair.accepted) accepted++;
    await save();
  }
  const paired = measurements.filter(row => row.accepted);
  report.acceptedPairs = paired.length;
  report.comparison = Object.fromEntries(Object.keys(variant).map(mode => {
    const items = paired.map(pair => pair.arms.find(arm => arm.mode === mode).sample);
    return [mode, { samples: items.length, p50Ms: percentile(items.map(sample => sample.durationMs), .5),
      maximumMs: items.length ? Math.max(...items.map(sample => sample.durationMs)) : null,
      queryP50Ms: percentile(items.map(sample => sample.uiaQueryMs), .5),
      inputDispatchP50Ms: percentile(items.map(sample => sample.inputDispatchMs), .5) }];
  }));
  assert.equal(paired.length, policy.pairs, 'Not enough pairs fit inside completed real checks.');
  report.status = 'measurements-collected';
} catch (error) {
  report.error = String(error.stack || error);
} finally {
  if (visual) await visual.finish().catch(error => { report.visualExitError = error.message; });
  if (app) {
    try { report.normalExit = (await app.quit()).driverReport?.closedNormally === true; }
    catch (error) { report.quitError = error.message; }
  }
  report.protectedDataUnchanged = isDeepStrictEqual(previousData, protectedData(dataset));
  report.runtimeFilesUnchanged = isDeepStrictEqual(previousFiles, await runtimeFiles(dataset));
  if (!report.normalExit || report.visualExitError || !report.protectedDataUnchanged || !report.runtimeFilesUnchanged) report.status = 'incomplete';
  await save();
  console.log(JSON.stringify({ status: report.status, candidateSha256: report.candidateSha256, pairs: report.acceptedPairs,
    attempts: measurements.length, pairedOrders: measurements.filter(item => item.accepted).map(item => item.order[0]),
    comparison: report.comparison, normalExit: report.normalExit, protectedData: report.protectedDataUnchanged,
    runtimeFiles: report.runtimeFilesUnchanged, error: report.error?.split('\n')[0], quitError: report.quitError }));
}
process.exitCode = report.status === 'measurements-collected' ? 0 : 1;
