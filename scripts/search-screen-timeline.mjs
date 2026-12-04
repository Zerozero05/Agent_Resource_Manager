import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { NativeUiaSession } from './native-uia-client.mjs';
import { ownedForeground, PERFORMANCE_POLICY as standard, percentile } from './performance-policy.mjs';
import { createPerformanceFixture } from './performance-fixture.mjs';
import { VisualSession, environment, protectedData, runtimeFiles } from './qa-visual-core.mjs';

const base = 'D:/03_github_projects/Agent_Management/Agent_Resource_Manager/validation/manager-data';
const root = join(base, 'native-visual-search-screen-timeline-8ea6521');
const executable = join(process.env.RUNNER_TEMP, 'arm-native-performance', 'agent-resource-manager.exe');
const receipt = JSON.parse(await readFile(join(dirname(executable), 'BUILD_INFO.native-validation.json'), 'utf8'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const table = '可横向滚动的 Skill 列表';
const search = '搜索 Skill';
const check = 'check_now';
const indices = [8, 9, 10, 11, 12, 13, 14, 15];
const policy = { measuredSamples: standard.localSamplesPerCategory, p95LimitMs: standard.localP95LimitMs,
  maxChecks: 96, maxAttempts: 200, burst: 5, deadlineMs: 400000 };
assert(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted');
assert.equal(process.env.GITHUB_REPOSITORY, 'Zerozero05/Agent_Resource_Manager');
assert.equal(process.env.GITHUB_REF_NAME, 'codex/qa-search-on-filter-visibility-20261204');
assert.equal(receipt.sourceCommit, process.env.PRODUCT_SOURCE);
assert.equal(receipt.workflowCommit, process.env.CANDIDATE_BUILD_COMMIT);
assert.equal(String(receipt.workflowRunId), process.env.CANDIDATE_BUILD_RUN);
assert.equal(receipt.buildMode, 'release');
assert.equal(receipt.executableSha256, process.env.CANDIDATE_SHA256);
assert.equal(hash(await readFile(executable)), receipt.executableSha256);
assert.deepEqual([policy.measuredSamples, policy.p95LimitMs], [100, 200]);

await mkdir(base, { recursive: true });
await mkdir(root);
await mkdir(join(root, 'temp'));
const frame = JSON.parse(await readFile('scripts/qa-input/manifest.json', 'utf8')).frame;
const timeline = {
  description: 'Physical keyboard search, exact pixels for the visible result list and result count, and enabled UI Automation target for the same input.',
  source: receipt.sourceCommit, candidateSha256: receipt.executableSha256,
  workflowCommit: process.env.GITHUB_SHA, machine: { image: process.env.ImageOS, version: process.env.ImageVersion },
  scope: { category: 'search', load: 'check', input: 'guarded Windows SendInput Unicode', backgroundLoadCompletionRequired: true },
  policy, status: 'incomplete', references: {}, checks: [], attempts: [],
};
const save = () => writeFile(join(root, 'search-screen-timeline.json'), JSON.stringify(timeline, null, 2) + '\n');
await save();
const dataset = await createPerformanceFixture(root, 'fixture', 100);
const originalFiles = await runtimeFiles(dataset);
const originalData = protectedData(dataset);
let app, visual;
const rows = value => value == null ? [] : Array.isArray(value) ? value : [value];
const suffix = index => String(index).padStart(4, '0');
const expected = index => 'perf-skill-' + suffix(index);
const title = index => 'Perf Skill ' + suffix(index);

async function until(milliseconds, probe, reason) {
  const deadline = performance.now() + milliseconds;
  do {
    const answer = await probe();
    if (answer) return answer;
    await sleep(25);
  } while (performance.now() < deadline);
  throw new Error(reason);
}
async function getElement(name, scope, type) {
  return until(4000, async () => {
    const found = rows(await app.call('readSearchElement', { name, scope })).filter(row => !row.offscreen && (!type || row.type === type));
    assert(found.length <= 1, 'The native selector is ambiguous for ' + name);
    return found[0];
  }, 'Expected one visible native element for ' + name);
}
function bounds(element) {
  const values = String(element.bounds).split(',').map(Number);
  assert(values.length === 4 && values.every(Number.isFinite) && values[2] > 0 && values[3] > 0);
  const [x,y,width,height] = values;
  return [Math.floor(x) - visual.identity.left, Math.floor(y) - visual.identity.top, Math.ceil(width), Math.ceil(height)];
}
function covers(outer, inner) {
  return inner[0] >= outer[0] && inner[1] >= outer[1] &&
    inner[0] + inner[2] <= outer[0] + outer[2] && inner[1] + inner[3] <= outer[1] + outer[3];
}
function visiblePart(box, viewport) {
  const left = Math.max(box[0], viewport[0]), top = Math.max(box[1], viewport[1]);
  const right = Math.min(box[0] + box[2], viewport[0] + viewport[2]);
  const bottom = Math.min(box[1] + box[3], viewport[1] + viewport[3]);
  assert(right > left && bottom > top, 'The result list has no visible extent.');
  return [left, top, right-left, bottom-top];
}
function enclosing(boxes) {
  const left = Math.min(...boxes.map(box => box[0])), top = Math.min(...boxes.map(box => box[1]));
  const right = Math.max(...boxes.map(box => box[0]+box[2])), bottom = Math.max(...boxes.map(box => box[1]+box[3]));
  return [left, top, right-left, bottom-top];
}
async function verifyResult(index) {
  await until(4000, async () => {
    const reply = await app.call('searchObservationProof');
    return reply?.value === expected(index) && reply.count === 1 && reply.targetFound;
  }, 'The exact search result did not become available.');
  const control = await getElement(title(index), table, 'ControlType.Button');
  assert(control.enabled);
  return control;
}
async function activateSearch() {
  const [x,y,width,height] = bounds(await getElement(search, undefined, 'ControlType.Edit'));
  await visual.call('click', { x: x + Math.floor(width/2), y: y + Math.floor(height/2) });
  const keyboard = await app.call('keyboardField', { name: search });
  assert(keyboard.keyboardFocusOwned && keyboard.value === '', 'Expected the real, empty search field to have keyboard focus.');
}
async function newCheck() {
  const known = new Set((await app.call('tasks')).tasks.map(task => task.id));
  await app.call('check');
  return until(20000, async () => {
    const next = (await app.call('tasks')).tasks.filter(task => task.action === check && !known.has(task.id));
    assert(next.length <= 1, 'One check click must create at most one task.');
    return next[0];
  }, 'The exact check task did not appear.');
}
async function task(id) {
  const found = (await app.call('task', { taskId: id })).task;
  assert(found?.id === id && found.action === check);
  return found;
}
function qualify(period, observed) {
  const start = Date.parse(period.startedAt), finish = Date.parse(period.finishedAt);
  return period.status === 'succeeded' && Number.isFinite(start) && Number.isFinite(finish) &&
    observed.before.status === 'running' && observed.before.startedAt === period.startedAt &&
    observed.beforeObservedAtMs >= start && observed.screen.dispatchUtcMs >= observed.beforeObservedAtMs &&
    Math.max(observed.screen.confirmedUtcMs, observed.uia.readyUtcMs) <= observed.afterObservedAtMs &&
    Math.max(observed.screen.confirmedUtcMs, observed.uia.readyUtcMs) <= finish &&
    (observed.after.status === 'running' ? observed.after.finishedAt == null :
      observed.after.status === 'succeeded' && observed.after.finishedAt === period.finishedAt);
}
function intervals(screen, uia, reference) {
  assert(screen.frequency === uia.frequency && screen.frequency > 0);
  assert(screen.matched && uia.ready);
  assert(screen.input === uia.value && screen.sequence === uia.sequence &&
    screen.baselineHash !== reference.hash && screen.expectedHash === reference.hash);
  assert.deepEqual(screen.box, reference.box);
  assert(uia.watchStartedQpc <= screen.dispatchQpc && screen.dispatchQpc <= screen.dispatchReturnedQpc &&
    screen.dispatchQpc <= uia.readyQpc);
  const last = screen.frames.at(-1), first = screen.frames.at(-2);
  assert(first?.pixelSha256 === reference.hash && last?.pixelSha256 === reference.hash &&
    first.endQpc === screen.firstMatchQpc && last.endQpc === screen.confirmedQpc);
  for (const [i,frame] of screen.frames.entries()) {
    assert(screen.dispatchReturnedQpc <= frame.startQpc && frame.startQpc <= frame.endQpc &&
      (!i || screen.frames[i-1].endQpc <= frame.startQpc));
  }
  const ms = tick => (tick - screen.dispatchQpc) * 1000 / screen.frequency;
  const visible = ms(first.endQpc), actionable = ms(uia.readyQpc);
  return { screenUpperMs: visible, uiaConfirmationMs: actionable, completeUpperMs: Math.max(visible, actionable),
    secondMatchingCaptureMs: ms(last.endQpc), dispatchMs: ms(screen.dispatchReturnedQpc) };
}
function stats(values) {
  const enough = values.length >= policy.measuredSamples;
  const p95 = percentile(values, .95);
  const above500 = values.filter(ms => ms > standard.limitedToleranceP95Ms).length;
  const max = values.length ? Math.max(...values) : null;
  return { count: values.length, p50Ms: percentile(values, .5), p95Ms: enough ? p95 : null, maxMs: max, above500,
    original: !enough ? 'incomplete' : p95 <= policy.p95LimitMs ? 'passed' : 'missed',
    limitedTolerance: !enough ? 'incomplete' : p95 <= standard.limitedToleranceP95Ms &&
      above500 / values.length <= standard.limitedToleranceSlowInputFraction && max < standard.limitedToleranceMaximumExclusiveMs ? 'passed' : 'missed' };
}

try {
  app = await NativeUiaSession.launch({ executable, dataDir: dataset.dataDir, sha256: receipt.executableSha256,
    accessibilityInput: true, keyboardInput: true, reportPath: join(root, 'search-screen-driver.json') });
  visual = await VisualSession.attach(app.identity, { root, dataset }, environment(root), frame);
  await visual.call('prepareForeground');
  await visual.call('park');
  timeline.identity = app.identity;
  timeline.frame = visual.identity;
  for (const key of ['pid', 'creationFileTime', 'windowHandle']) assert.equal(app.identity[key], visual.identity[key]);
  timeline.dataset = { skillCount: dataset.skillCount, toolCount: dataset.toolCount, fingerprint: dataset.dataFingerprint };
  assert.deepEqual([dataset.skillCount, dataset.toolCount], [1000, 100]);
  // The first real check reads the generated SKILL.md descriptions. Freeze
  // screen references after those already-expected updates finish.
  const initialCheck = await newCheck();
  const initialResult = await until(25000,async () => {
    const state = await task(initialCheck.id);
    return ['queued','running'].includes(state.status) ? null : state;
  },'The preparatory native check did not end.');
  assert.equal(initialResult.status,'succeeded');
  timeline.preflightCheck = { id:initialResult.id,status:initialResult.status,
    startedAt:initialResult.startedAt,finishedAt:initialResult.finishedAt };
  await sleep(200);
  await save();
  timeline.calibration = [];
  for (const index of indices) {
    await activateSearch();
    await visual.call('text', { value: expected(index) });
    const result = await verifyResult(index);
    const viewport = visual.identity.captureBounds;
    const tableBox = bounds(await getElement(table)), titleBox = bounds(result);
    const [x,y,width] = tableBox;
    const countStrip = [x, y-70, Math.min(440,width), 56];
    const geometry = { index, viewport, tableBox, titleBox, countStrip };
    timeline.calibration.push(geometry);
    if (index === indices[0]) {
      await visual.call('save', { path: join(root, 'search-calibration-window.png'), box: viewport });
    }
    await save();
    const visibleTable = visiblePart(tableBox, viewport);
    const crop = enclosing([visibleTable, countStrip, titleBox]);
    geometry.visibleTable = visibleTable;
    geometry.crop = crop;
    assert(covers(viewport, crop) && crop[2]*crop[3] <= 180000, 'The count and actionable result title must be fully visible together with the visible portion of the list.');
    await sleep(120);
    const file = 'search-reference-' + index + '.png';
    const observed = await visual.call('save', { path: join(root, file), box: crop });
    assert.equal(observed.saved, true);
    timeline.references[index] = { box: crop, hash: observed.pixelSha256, file };
    await app.call('clear');
  }
  assert.equal(new Set(Object.values(timeline.references).map(ref => ref.hash)).size, indices.length);
  await save();

  const deadline = performance.now() + policy.deadlineMs;
  let accepted = 0;
  while (accepted < policy.measuredSamples && timeline.attempts.length < policy.maxAttempts &&
         timeline.checks.length < policy.maxChecks && performance.now() < deadline) {
    assert(ownedForeground(await app.call('windowIdentity'), app.identity));
    const initial = await newCheck();
    const current = { id: initial.id, sequence: [] };
    timeline.checks.push(current);
    await until(10000, async () => {
      const next = await task(initial.id);
      return next.status === 'queued' ? null : next;
    }, 'The queued check did not start.');
    for (let step=0; step<policy.burst && accepted+current.sequence.length<policy.measuredSamples &&
         performance.now()<deadline && timeline.attempts.length<policy.maxAttempts; step++) {
      if ((await task(initial.id)).status !== 'running') break;
      await activateSearch();
      const before = await task(initial.id), beforeObservedAtMs = Date.now();
      if (before.status !== 'running') break;
      const sequence = timeline.attempts.length + 1;
      const index = indices[(sequence-1) % indices.length];
      const record = { sequence,index,taskId:initial.id, before: { status: before.status, startedAt: before.startedAt }, beforeObservedAtMs };
      timeline.attempts.push(record);
      current.sequence.push(sequence);
      await save();
      const reference = timeline.references[index];
      const pending = await Promise.allSettled([
        app.call('observePhysicalSearch', { index, sequence }),
        visual.call('searchScreen', { value: expected(index), sequence, box: reference.box, expectedHash: reference.hash }),
      ]);
      for (const [i,key] of ['uia','screen'].entries()) {
        const result = pending[i];
        if (result.status === 'fulfilled') record[key] = result.value;
        else record[key+'Error'] = String(result.reason);
      }
      await save();
      assert(record.uia && record.screen && record.uia.ready && record.screen.matched, 'The twin observers did not prove an actionable, painted result for this input.');
      const after = await task(initial.id), afterObservedAtMs = Date.now();
      record.after = { status: after.status, finishedAt: after.finishedAt };
      record.afterObservedAtMs = afterObservedAtMs;
      record.timings = intervals(record.screen, record.uia, reference);
      assert(ownedForeground(await app.call('windowIdentity'), app.identity));
      const result = await verifyResult(index);
      assert(covers(reference.box, bounds(result)), 'The exact target row left the observed region.');
      record.independentResultConfirmed = true;
      await save();
      await app.call('clear');
      if (after.status !== 'running') break;
    }
    const done = await until(25000, async () => {
      const last = await task(initial.id);
      return ['running','queued'].includes(last.status) ? null : last;
    }, 'The exact check did not end.');
    assert.equal(done.status, 'succeeded');
    current.status = done.status;
    current.startedAt = done.startedAt;
    current.finishedAt = done.finishedAt;
    for (const sequence of current.sequence) {
      const record = timeline.attempts[sequence-1];
      record.accepted = qualify(current, record);
      if (record.accepted) accepted++;
    }
    await save();
  }
  const measured = timeline.attempts.filter(record => record.accepted);
  assert.equal(measured.length, accepted);
  timeline.preliminary = Object.fromEntries(['screenUpperMs', 'uiaConfirmationMs', 'completeUpperMs'].map(key =>
    [key, stats(measured.map(record => record.timings[key]))]));
  if (accepted === policy.measuredSamples) timeline.status = 'observations-complete';
} catch (error) {
  timeline.error = String(error.stack || error);
} finally {
  if (visual) await visual.finish().catch(error => { timeline.visualExitError = error.message; });
  if (app) {
    try { timeline.normalExit = (await app.quit()).driverReport?.closedNormally === true; }
    catch (error) { timeline.quitError = error.message; }
  }
  timeline.managedDataUnchanged = isDeepStrictEqual(protectedData(dataset), originalData);
  timeline.runtimeFilesUnchanged = isDeepStrictEqual(await runtimeFiles(dataset), originalFiles);
  if (!timeline.normalExit || timeline.visualExitError || !timeline.managedDataUnchanged || !timeline.runtimeFilesUnchanged)
    timeline.status = 'incomplete';
  await save();
  console.log(JSON.stringify({ status:timeline.status, candidate:timeline.candidateSha256, checks:timeline.checks.length,
    attempts:timeline.attempts.length, qualified:timeline.attempts.filter(row=>row.accepted).length,
    preliminary:timeline.preliminary, normalExit:timeline.normalExit, protected:timeline.managedDataUnchanged && timeline.runtimeFilesUnchanged,
    error:timeline.error?.split('\n')[0] }));
}
process.exitCode = timeline.status === 'observations-complete' ? 0 : 1;
