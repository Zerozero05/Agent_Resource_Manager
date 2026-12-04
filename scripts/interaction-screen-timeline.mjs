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

const category = process.env.ARM_NATIVE_INTERACTION;
assert(['filter', 'tab', 'document'].includes(category));
assert(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted');
assert.equal(process.env.GITHUB_REPOSITORY, 'Zerozero05/Agent_Resource_Manager');
assert.equal(process.env.GITHUB_REF_NAME, 'codex/qa-tab-response-readback-20261204');
const base = 'D:/03_github_projects/Agent_Management/Agent_Resource_Manager/validation/manager-data';
const root = join(base, 'native-visual-interaction-timeline-20261204', category);
const executable = join(process.env.RUNNER_TEMP, 'arm-native-performance', 'agent-resource-manager.exe');
const receipt = JSON.parse(await readFile(join(dirname(executable), 'BUILD_INFO.native-validation.json'), 'utf8'));
assert.equal(receipt.sourceCommit, process.env.PRODUCT_SOURCE);
assert.equal(receipt.workflowCommit, process.env.CANDIDATE_BUILD_COMMIT);
assert.equal(String(receipt.workflowRunId), process.env.CANDIDATE_BUILD_RUN);
assert.equal(receipt.buildMode, 'release');
assert.equal(receipt.executableSha256, process.env.CANDIDATE_SHA256);
assert.equal(createHash('sha256').update(await readFile(executable)).digest('hex'), receipt.executableSha256);

const policy = { measuredSamples: standard.localSamplesPerCategory, p95LimitMs: standard.localP95LimitMs,
  maxChecks: category === 'document' ? 120 : 96, maxAttempts: 200, burst: 5, deadlineMs: 400000 };
assert.deepEqual([policy.measuredSamples, policy.p95LimitMs], [100, 200]);
const timeline = {
  source: receipt.sourceCommit, candidateSha256: receipt.executableSha256, workflowCommit: process.env.GITHUB_SHA,
  machine: { image: process.env.ImageOS, version: process.env.ImageVersion },
  scope: { category, load: 'check', input: 'owned Windows SendInput mouse click', backgroundLoadCompletionRequired: true },
  policy, status: 'incomplete', calibration: [], references: {}, checks: [], attempts: [],
};
await mkdir(dirname(root), { recursive: true });
await mkdir(root);
await mkdir(join(root, 'temp'));
const save = () => writeFile(join(root, 'interaction-screen-timeline.json'), JSON.stringify(timeline, null, 2) + '\n');
await save();
const dataset = await createPerformanceFixture(root, 'fixture', 100);
const originalFiles = await runtimeFiles(dataset);
const originalData = protectedData(dataset);
const frame = JSON.parse(await readFile('scripts/qa-input/manifest.json', 'utf8')).frame;
const table = '可横向滚动的 Skill 列表';
const workspace = '工作区标签';
const emptyTitle = '当前筛选无结果';
const paragraph = '仅用于隔离的本地性能验收，不调用外部程序，不连接远端。';
const check = 'check_now';
const part = /^(?:filter-(?:github|all)|tab-(?:home|document)|document)$/;
const title = index => 'Perf Skill ' + String(index).padStart(4, '0');
const array = value => value == null ? [] : Array.isArray(value) ? value : [value];
let app, visual;
let nextDocument = 100;

async function until(ms, probe, error) {
  const deadline = performance.now() + ms;
  do {
    const value = await probe();
    if (value) return value;
    await sleep(25);
  } while (performance.now() < deadline);
  throw new Error(error);
}

async function element(name, type, scope, headingLevel = 0) {
  return until(4000, async () => {
    const matches = array(await app.call('interactionElement', { name, scope, headingLevel }))
      .filter(item => !item.offscreen && (!type || item.type === type));
    assert(matches.length <= 1, 'Ambiguous native element: ' + name);
    return matches[0];
  }, 'The native element did not become visible: ' + name);
}

function bounds(item) {
  const [left, top, width, height] = String(item.bounds).split(',').map(Number);
  assert([left, top, width, height].every(Number.isFinite) && width > 0 && height > 0);
  return [Math.floor(left) - visual.identity.left, Math.floor(top) - visual.identity.top, Math.ceil(width), Math.ceil(height)];
}

function covers(outer, inner) {
  return inner[0] >= outer[0] && inner[1] >= outer[1] &&
    inner[0] + inner[2] <= outer[0] + outer[2] && inner[1] + inner[3] <= outer[1] + outer[3];
}

function covering(boxes) {
  const x = Math.min(...boxes.map(box => box[0]));
  const y = Math.min(...boxes.map(box => box[1]));
  return [x, y, Math.max(...boxes.map(box => box[0] + box[2])) - x,
    Math.max(...boxes.map(box => box[1] + box[3])) - y];
}

function visible(box, viewport) {
  const x = Math.max(box[0], viewport[0]), y = Math.max(box[1], viewport[1]);
  return [x, y, Math.min(box[0] + box[2], viewport[0] + viewport[2]) - x,
    Math.min(box[1] + box[3], viewport[1] + viewport[3]) - y];
}

async function readInteractionNames() {
  const result = await app.call('interactionNames');
  assert(Array.isArray(result.names) && Number.isSafeInteger(result.staleReadRetries) && result.staleReadRetries >= 0);
  timeline.staleReadRetries = (timeline.staleReadRetries || 0) + result.staleReadRetries;
  return result.names;
}

async function homeName() {
  const names = await readInteractionNames();
  const buttons = names.filter(item => item.type === 'ControlType.TabItem' && (item.name === '工作台' || item.name.startsWith('工作台 ')));
  assert.equal(buttons.length, 1, 'Exactly one accessible workbench tab is required.');
  return buttons[0].name;
}

async function point(action, index) {
  assert(part.test(action));
  const name = { 'filter-github': 'GitHub', 'filter-all': '全部', 'tab-document': title(0) }[action]
    ?? (action === 'tab-home' ? await homeName() : title(index));
  const scope = action.startsWith('filter-') ? '来源筛选' : action.startsWith('tab-') ? workspace : table;
  const type = scope === workspace ? 'ControlType.TabItem' : 'ControlType.Button';
  const control = await element(name, type, scope);
  assert(control.enabled, 'The actual input target must be enabled.');
  const box = bounds(control);
  assert(covers(visual.identity.captureBounds, box), 'The actual input control must be fully visible: ' + name);
  return { action, index, name, box, x: box[0] + Math.floor(box[2] / 2), y: box[1] + Math.floor(box[3] / 2) };
}

async function prepareSearch(index) {
  const edit = await element('搜索 Skill', 'ControlType.Edit');
  const box = bounds(edit);
  assert(edit.enabled && covers(visual.identity.captureBounds, box), 'Expected the actual visible search input.');
  await visual.call('click', { x: box[0] + Math.floor(box[2] / 2), y: box[1] + Math.floor(box[3] / 2) });
  await app.call('search', { index });
}

async function awaitState(action, index) {
  return until(4000, () => app.call('interactionState', { action, index }),
    'The exact native state and usable control did not appear: ' + action);
}

async function documentGeometry(index) {
  const body = bounds(await element(paragraph, 'ControlType.Text'));
  const section = bounds(await element('作用与适用范围', 'ControlType.Text'));
  assert(section[1] + section[3] <= body[1], "The first document section must precede its real paragraph.");
  const candidates = array(await app.call('interactionElement', {name: title(index)}))
    .filter(node => node.type === 'ControlType.Text' && !node.offscreen).map(bounds);
  const matching = candidates.filter(([x, y, width, height]) =>
    Math.abs(x - section[0]) <= 2 && y + height <= section[1] && section[1] - (y + height) <= 4 * body[3]);
  assert.equal(matching.length, 1, "Expected the exact Skill title adjacent to the first real section. Observed: " + JSON.stringify(candidates));
  return {heading: matching[0], section, body};
}

async function confirmState(action, index) {
  await awaitState(action, index);
  const name = action === 'tab-home' ? await homeName() : title(index);
  if (action === 'filter-github' || action === 'filter-all' || action === 'tab-home') {
    const all = await readInteractionNames();
    const count = all.filter(row => row.type === 'ControlType.Button' && /^Perf Skill \d{4}$/.test(row.name)).length;
    assert.equal(count, action === 'filter-github' ? 0 : action === 'filter-all' ? 20 : 1);
    if (action === 'tab-home') assert.equal((await element(name, 'ControlType.TabItem', workspace)).selected, true);
    return;
  }
  assert.equal((await element(title(index), 'ControlType.TabItem', workspace)).selected, true);
  assert.equal((await element('说明', 'ControlType.TabItem', 'Skill 详情')).selected, true);
  const geometry = await documentGeometry(index);
  assert(Object.values(geometry).every(box => covers(visual.identity.captureBounds, box)),
    'The exact document title, first section heading and actual body must be fully visible.');
}

async function destination(action, index) {
  const viewport = visual.identity.captureBounds;
  if (action === 'filter-github') {
    const status = bounds(await element(emptyTitle));
    const clear = bounds(await element('清除筛选', 'ControlType.Button'));
    assert(covers(viewport, status) && covers(viewport, clear), 'The empty result and its reset control must be fully visible.');
    return covering([status, clear]);
  }
  if (action === 'filter-all' || action === 'tab-home') {
    const tableBox = bounds(await element(table));
    const firstTitle = bounds(await element(title(0), 'ControlType.Button', table));
    const [x, y, width] = tableBox;
    const crop = covering([visible(tableBox, viewport), [x, y - 70, Math.min(width, 440), 56]]);
    const [titleLeft, titleTop, titleWidth, titleHeight] = firstTitle;
    const firstTitleCenter = [titleLeft + Math.floor(titleWidth / 2), titleTop + Math.floor(titleHeight / 2), 1, 1];
    assert(covers(crop, firstTitleCenter), 'The rendered result list must expose an actionable first title.');
    return crop;
  }
  const {heading, section, body} = await documentGeometry(index);
  // Every fixture document has this same real first section. Keep the
  // changing Skill title and selected description tab in the native proof.
  return action === 'document' ? covering([section, body]) :
    covering([heading, section, body]);
}

async function reference(action, index) {
  const target = await point(action, index);
  await visual.call('clickInteractionReference', target);
  await visual.call('save', {
    path: join(root, 'interaction-calibration-' + action + '-' + index + '.png'), box: visual.identity.captureBounds,
  });
  try {
    await confirmState(action, index);
  } catch (error) {
    const names = [title(index), '说明', '作用与适用范围', paragraph];
    const detail = {action,index};
    for (const name of names) {
      detail[name] = await app.call('interactionElement', {name}).catch(failure => String(failure));
    }
    timeline.calibrationFailure = detail;
    await visual.call('save', {path: join(root,'interaction-calibration-failed-'+action+'-'+index+'.png'),box:visual.identity.captureBounds}).catch(() => {});
    await save();
    throw error;
  }
  const box = await destination(action, index);
  const geometry = { action, index, target, box, viewport: visual.identity.captureBounds };
  timeline.calibration.push(geometry);
  await save();
  assert(covers(geometry.viewport, box) && box.every(Number.isSafeInteger) && box[2] > 1 && box[3] > 1 &&
    box[2] * box[3] <= 195000, 'The complete destination crop must fit the owned viewport: ' + action);
  const file = 'interaction-reference-' + action + '-' + index + '.png';
  const secondFile = 'interaction-confirm-reference-' + action + '-' + index + '.png';
  await sleep(90);
  const initial = await visual.call('save', { path: join(root, file), box });
  await sleep(30);
  const confirmed = await visual.call('save', { path: join(root, secondFile), box });
  assert(initial.saved && confirmed.saved && initial.pixelSha256 === confirmed.pixelSha256,
    'The target pixels are not stable before measuring ' + action);
  if (timeline.references[action]) {
    assert.deepEqual([box, initial.pixelSha256], [timeline.references[action].box, timeline.references[action].hash],
      'Different synthetic Skill names must paint an identical first-section reference.');
  } else {
    timeline.references[action] = { action, box, hash: initial.pixelSha256, file, secondFile };
  }
  await visual.call('park');
  await save();
}

async function startCheck() {
  const known = new Set((await app.call('tasks')).tasks.map(task => task.id));
  await app.call('check');
  return until(20000, async () => {
    const added = (await app.call('tasks')).tasks.filter(task => task.action === check && !known.has(task.id));
    assert(added.length <= 1, 'One check control must create at most one new actual task.');
    return added[0];
  }, 'The exact real local check was not recorded.');
}

async function task(id) {
  const result = (await app.call('task', { taskId: id })).task;
  assert(result?.id === id && result.action === check);
  return result;
}

async function finishCheck(id) {
  const result = await until(25000, async () => {
    const state = await task(id);
    return ['queued', 'running'].includes(state.status) ? null : state;
  }, 'The exact real local check did not finish.');
  assert.equal(result.status, 'succeeded');
  return result;
}

function qualifies(period, item) {
  const start = Date.parse(period.startedAt), finish = Date.parse(period.finishedAt);
  const endpoint = Math.max(item.screen.confirmedUtcMs, item.uia.readyUtcMs);
  return period.status === 'succeeded' && Number.isFinite(start) && Number.isFinite(finish) &&
    item.before.status === 'running' && item.before.startedAt === period.startedAt &&
    item.beforeObservedAtMs >= start && item.screen.dispatchUtcMs >= item.beforeObservedAtMs &&
    endpoint <= item.afterObservedAtMs && endpoint <= finish &&
    (item.after.status === 'running' ? item.after.finishedAt == null :
      item.after.status === 'succeeded' && item.after.finishedAt === period.finishedAt);
}

function measure(screen, uia, ref, target) {
  assert(screen.matched && uia.ready && screen.frequency === uia.frequency && screen.frequency > 0);
  assert.equal(screen.sequence, uia.sequence);
  assert.equal(screen.action, target.action);
  assert.deepEqual([uia.action, uia.index, uia.targetName], [target.action, target.index, target.name]);
  assert.deepEqual([screen.x, screen.y, screen.box, screen.expectedHash], [target.x, target.y, ref.box, ref.hash]);
  assert(screen.baselineHash !== ref.hash && uia.watchStartedQpc <= screen.dispatchQpc &&
    screen.dispatchQpc <= screen.dispatchReturnedQpc && uia.readyQpc >= screen.dispatchQpc);
  const last = screen.frames.at(-1), first = screen.frames.at(-2);
  assert(first?.pixelSha256 === ref.hash && last?.pixelSha256 === ref.hash &&
    first.endQpc === screen.firstMatchQpc && last.endQpc === screen.confirmedQpc);
  let lastEnd = screen.dispatchReturnedQpc;
  for (const frame of screen.frames) {
    assert(lastEnd <= frame.startQpc && frame.startQpc <= frame.endQpc);
    lastEnd = frame.endQpc;
  }
  const ms = tick => (tick - screen.dispatchQpc) * 1000 / screen.frequency;
  return { visibleUpperMs: ms(first.endQpc), usableMs: ms(uia.readyQpc),
    completeUpperMs: Math.max(ms(first.endQpc), ms(uia.readyQpc)) };
}

function stats(rows, metric) {
  const values = rows.map(row => row.timings[metric]);
  const enough = values.length === policy.measuredSamples;
  const p95Ms = enough ? percentile(values, .95) : null;
  const maxMs = values.length ? Math.max(...values) : null;
  const above500 = values.filter(ms => ms > standard.limitedToleranceP95Ms).length;
  return { count: values.length, p50Ms: percentile(values, .5), p95Ms, maxMs, above500,
    original: !enough ? 'incomplete' : p95Ms <= policy.p95LimitMs ? 'passed' : 'missed',
    limitedTolerance: !enough ? 'incomplete' : p95Ms <= standard.limitedToleranceP95Ms &&
      above500 / values.length <= standard.limitedToleranceSlowInputFraction &&
      maxMs < standard.limitedToleranceMaximumExclusiveMs ? 'passed' : 'missed' };
}

let nextAction = category === 'filter' ? 'filter-github' : category === 'tab' ? 'tab-home' : 'document';
let prepared;
async function readyInput() {
  if (prepared) return prepared;
  const index = category === 'document' ? nextDocument : 0;
  if (category === 'document') await prepareSearch(index);
  prepared = await point(nextAction, index);
  return prepared;
}

async function advance(target) {
  prepared = null;
  if (category === 'document') {
    await app.call('closeDocument', { index: target.index });
    nextDocument++;
  } else {
    nextAction = { 'filter-all': 'filter-github', 'filter-github': 'filter-all',
      'tab-home': 'tab-document', 'tab-document': 'tab-home' }[target.action];
  }
}

try {
  app = await NativeUiaSession.launch({ executable, dataDir: dataset.dataDir, sha256: receipt.executableSha256,
    accessibilityInput: true, keyboardInput: true, reportPath: join(root, 'interaction-screen-driver.json') });
  visual = await VisualSession.attach(app.identity, { root, dataset }, environment(root), frame);
  await visual.call('prepareForeground');
  await visual.call('park');
  timeline.identity = app.identity;
  timeline.frame = visual.identity;
  for (const key of ['pid', 'creationFileTime', 'windowHandle']) assert.equal(app.identity[key], visual.identity[key]);
  assert.deepEqual([dataset.skillCount, dataset.toolCount], [1000, 100]);
  timeline.dataset = { skillCount: dataset.skillCount, toolCount: dataset.toolCount, fingerprint: dataset.dataFingerprint };
  const preflight = await finishCheck((await startCheck()).id);
  timeline.preflightCheck = { id: preflight.id, status: preflight.status, startedAt: preflight.startedAt, finishedAt: preflight.finishedAt };
  await sleep(200);
  await visual.call('save', { path: join(root, 'interaction-calibration-window.png'), box: visual.identity.captureBounds });
  await save();

  if (category === 'filter') {
    await reference('filter-github', 0);
    await reference('filter-all', 0);
  } else if (category === 'tab') {
    await prepareSearch(0);
    await app.call('openDocument', { index: 0 });
    await reference('tab-home', 0);
    await reference('tab-document', 0);
  } else {
    for (const index of [0, 66]) {
      await prepareSearch(index);
      await reference('document', index);
      await app.call('closeDocument', { index });
    }
  }

  const deadline = performance.now() + policy.deadlineMs;
  let qualified = 0;
  const remaining = () => timeline.attempts.length < policy.maxAttempts && performance.now() < deadline;
  while (qualified < policy.measuredSamples && timeline.checks.length < policy.maxChecks && remaining()) {
    assert(ownedForeground(await app.call('windowIdentity'), app.identity));
    await readyInput();
    const checkTask = await startCheck();
    const period = { id: checkTask.id, sequence: [] };
    timeline.checks.push(period);
    await until(10000, async () => {
      const state = await task(period.id);
      return state.status !== 'queued' ? state : null;
    }, 'The real local check remained queued.');
    for (let step = 0; step < policy.burst && qualified + period.sequence.length < policy.measuredSamples && remaining(); step++) {
      if ((await task(period.id)).status !== 'running') break;
      const target = await readyInput();
      const before = await task(period.id), beforeObservedAtMs = Date.now();
      if (before.status !== 'running') break;
      const sequence = timeline.attempts.length + 1;
      const item = { sequence, target, before: { status: before.status, startedAt: before.startedAt },
        beforeObservedAtMs, taskId: period.id };
      timeline.attempts.push(item);
      period.sequence.push(sequence);
      await save();
      const ref = timeline.references[target.action];
      const pending = await Promise.allSettled([
        app.call('observePhysicalInteraction', { ...target, sequence,
          screenX: target.x + visual.identity.left, screenY: target.y + visual.identity.top }),
        visual.call('clickInteractionScreen', { ...target, sequence, box: ref.box, hash: ref.hash }),
      ]);
      for (const [index, key] of ['uia', 'screen'].entries()) {
        const result = pending[index];
        if (result.status === 'fulfilled') item[key] = result.value;
        else item[key + 'Error'] = String(result.reason);
      }
      await save();
      assert(item.uia?.ready && item.screen?.matched, 'The twin native observers did not reach the exact target: ' + target.action);
      const after = await task(period.id);
      item.after = { status: after.status, finishedAt: after.finishedAt };
      item.afterObservedAtMs = Date.now();
      item.timings = measure(item.screen, item.uia, ref, target);
      await visual.call('park');
      assert(ownedForeground(await app.call('windowIdentity'), app.identity));
      await confirmState(target.action, target.index);
      const region = await destination(target.action, target.index);
      assert.deepEqual(region, ref.box, 'The exact destination moved outside its calibrated region.');
      item.independentResultConfirmed = true;
      await save();
      await advance(target);
      if (after.status !== 'running') break;
    }
    const finished = await finishCheck(period.id);
    Object.assign(period, { status: finished.status, startedAt: finished.startedAt, finishedAt: finished.finishedAt });
    for (const sequence of period.sequence) {
      const item = timeline.attempts[sequence - 1];
      item.accepted = qualifies(period, item);
      if (item.accepted) qualified++;
    }
    await save();
  }
  const measured = timeline.attempts.filter(item => item.accepted);
  assert.equal(measured.length, qualified);
  timeline.statistics = Object.fromEntries(['visibleUpperMs','usableMs','completeUpperMs'].map(metric => [metric, stats(measured, metric)]));
  if (qualified === policy.measuredSamples) timeline.status = 'observations-complete';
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
  await save();
  console.log(JSON.stringify({ category, status: timeline.status, candidate: timeline.candidateSha256,
    checks: timeline.checks.length, attempts: timeline.attempts.length, qualified: timeline.attempts.filter(item => item.accepted).length,
    statistics: timeline.statistics, error: timeline.error, normalExit: timeline.normalExit,
    protected: timeline.managedDataUnchanged && timeline.runtimeFilesUnchanged }));
}
if (timeline.status !== 'observations-complete' || timeline.error || timeline.visualExitError || !timeline.normalExit ||
    !timeline.managedDataUnchanged || !timeline.runtimeFilesUnchanged) process.exitCode = 1;
