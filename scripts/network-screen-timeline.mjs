import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { NativeUiaSession } from './native-uia-client.mjs';
import { ownedForeground, PERFORMANCE_POLICY as standard, percentile } from './performance-policy.mjs';
import { createPerformanceFixture } from './performance-fixture.mjs';
import { VisualSession, environment, protectedData, runtimeFiles } from './qa-visual-core.mjs';

import { beginUiaNativeDownload, beginUiaNativeStage } from './native-uia-loads.mjs';
import { MAX_NATIVE_UPDATE_FIXTURES, VALIDATION_RESOURCE_PARENT, attachNativeLoadResources, createNativeLoadFixture } from './performance-load-fixture.mjs';
const loadKind = process.env.ARM_NATIVE_NETWORK_LOAD;
assert(['download', 'update'].includes(loadKind));
assert(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted');
assert.equal(process.env.GITHUB_REPOSITORY, 'Zerozero05/Agent_Resource_Manager');
assert.equal(process.env.GITHUB_REF_NAME, 'codex/qa-download-final-150-20261204');
const base = 'D:/03_github_projects/Agent_Management/Agent_Resource_Manager/validation/manager-data';
const root = join(base, 'native-visual-network-timeline-20261204', loadKind);
const executable = join(process.env.RUNNER_TEMP, 'arm-native-performance', 'agent-resource-manager.exe');
const receipt = JSON.parse(await readFile(join(dirname(executable), 'BUILD_INFO.native-validation.json'), 'utf8'));
assert.equal(receipt.sourceCommit, process.env.PRODUCT_SOURCE);
assert.equal(receipt.workflowCommit, process.env.CANDIDATE_BUILD_COMMIT);
assert.equal(String(receipt.workflowRunId), process.env.CANDIDATE_BUILD_RUN);
assert.equal(receipt.buildMode, 'release');
assert.equal(receipt.executableSha256, process.env.CANDIDATE_SHA256);
assert.equal(createHash('sha256').update(await readFile(executable)).digest('hex'), receipt.executableSha256);

const policy = { measuredSamples: standard.localSamplesPerCategory, p95LimitMs: standard.localP95LimitMs,
  maxTasks: loadKind === 'download' ? 1 : MAX_NATIVE_UPDATE_FIXTURES, maxAttempts: 560, burst: loadKind === 'download' ? 25 : 5,
  deadlineMs: 12 * 60 * 1000 };
assert.deepEqual([policy.measuredSamples, policy.p95LimitMs], [100, 200]);
const timeline = {
  source: receipt.sourceCommit, candidateSha256: receipt.executableSha256, workflowCommit: process.env.GITHUB_SHA,
  machine: { image: process.env.ImageOS, version: process.env.ImageVersion },
  scope: { categories: ['search','filter','tab','document'], load: loadKind, input: 'owned Windows SendInput keyboard or mouse', backgroundLoadCompletionRequired: true },
  policy, status: 'incomplete', calibration: [], references: {}, loads: [], attempts: [],
};
await mkdir(dirname(root), { recursive: true });
await mkdir(root);
await mkdir(join(root, 'temp'));
const save = () => writeFile(join(root, 'network-screen-timeline.json'), JSON.stringify(timeline, null, 2) + '\n');
await save();
const dataset = await createPerformanceFixture(root, 'fixture', 100);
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

async function getElement(name, scope, type) {
  return until(4000, async () => {
    const found = array(await app.call('readSearchElement', { name, scope })).filter(row => !row.offscreen && (!type || row.type === type));
    assert(found.length <= 1, 'The native selector is ambiguous for ' + name);
    return found[0];
  }, 'Expected one visible native element for ' + name);
}
async function verifyResult(index) {
  await until(4000, async () => {
    const reply = await app.call('searchObservationProof');
    return reply?.value === searchToken(index) && reply.count === 1 && reply.targetFound;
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
function searchIntervals(screen, uia, reference) {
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

const categories = ['search', 'filter', 'tab', 'document'];
const action = { download: 'apply_resource_download', update: 'apply_resource_update_stage' }[loadKind];
const resourceParent = VALIDATION_RESOURCE_PARENT;
const asset = Object.freeze({ repository: 'Panniantong/Agent-Reach', tag: 'v1.6.0',
  releaseId: 421526768, assetId: 668240314, assetName: 'agent-reach.zip', assetBytes: 676536, bytesPerSecond: 1024 });
const assetSha256 = '59c37586e45e5e111a78686e98a9d11ae71a7b4b1a334c41aef82831ea5b0a05';
const counts = Object.fromEntries(categories.map(name => [name, 0]));
const priorDownload = loadKind === 'download' ? [
  { run: 47335178933, archiveSha256: '8253c22fce0e48d419321ae79ef27dd7c804ef4625a8e3956c825b7a8e74ceae',
    accepted: { search: 25, filter: 0, tab: 0, document: 0 } },
  { run: 47340193570, archiveSha256: '861312c98878eac90510d9c5b25987745384780716e45cc2bd83b6fa8a7cd121',
    accepted: { search: 75, filter: 50, tab: 50, document: 50 } },
] : null;
const required = Object.fromEntries(categories.map(name =>
  [name, policy.measuredSamples - (priorDownload?.reduce((total, row) => total + row.accepted[name], 0) ?? 0)]));
if (priorDownload) timeline.supplements = { previous: priorDownload, required };
const excludedCategories = new Set();
const indices = [8,9,10,11,12,13,14,15];
const search = '搜索 Skill';
const searchToken = index => 'perf-skill-' + String(index).padStart(4, '0');
const sha256 = data => createHash('sha256').update(data).digest('hex');
const samePath = (left, right) => typeof left === 'string' && typeof right === 'string' && resolve(left).toLowerCase() === resolve(right).toLowerCase();

async function selectFirstLibraryRow() {
  await prepareSearch(0);
  await visual.call('clickInteractionReference', await point('document', 0));
  await confirmState('document', 0);
  await visual.call('park');
  await app.call('closeDocument', { index: 0 });
  await app.call('clear');
}

async function calibrate() {
  for (const index of indices) {
    await activateSearch();
    await visual.call('text', { value: searchToken(index) });
    const result = await verifyResult(index);
    const viewport = visual.identity.captureBounds;
    const tableBox = bounds(await getElement(table)), titleBox = bounds(result);
    const [x,y,width] = tableBox;
    const countStrip = [x, y-70, Math.min(440,width), 56];
    const visibleTable = visible(tableBox, viewport);
    const crop = covering([visibleTable, countStrip, titleBox]);
    timeline.calibration.push({ index, viewport, tableBox, titleBox, countStrip, visibleTable, crop });
    assert(covers(viewport, crop) && crop[2]*crop[3] <= 180000, 'Expected the entire actionable result, count and visible list together.');
    await sleep(120);
    const file = 'search-reference-' + index + '.png';
    const observed = await visual.call('save', { path: join(root, file), box: crop });
    assert.equal(observed.saved, true);
    timeline.references[index] = { box: crop, hash: observed.pixelSha256, file };
    await app.call('clear');
  }
  assert.equal(new Set(indices.map(index => timeline.references[index].hash)).size, indices.length);

  await selectFirstLibraryRow();
  await reference('filter-github', 0);
  await reference('filter-all', 0);
  await prepareSearch(0);
  await app.call('openDocument', { index: 0 });
  await reference('tab-home', 0);
  await reference('tab-document', 0);
  await app.call('closeDocument', { index: 0 });
  await app.call('clear');
  for (const index of [0, 66]) {
    await prepareSearch(index);
    await reference('document', index);
    await app.call('closeDocument', { index });
    await app.call('clear');
  }
  await save();
}

async function loadTask(id) {
  const state = (await app.call('task', { taskId: id })).task;
  assert(state?.id === id && state.action === action);
  return state;
}

async function startDownload() {
  const directory = await mkdtemp(join(resourceParent, 'native-network-download-'));
  const specification = { ...asset, directory };
  const download = await beginUiaNativeDownload(app, dataset, specification);
  assert(download.downloadId &&
    download.bytesPerSecond === asset.bytesPerSecond && download.expectedBytes === asset.assetBytes);
  timeline.download = { specification, pinnedSha256: assetSha256, id: download.downloadId,
    confirmedDestination: download.targetPath, partialPath: download.partialPath };
  return { ...download, async finish() {
    const result = await download.finish();
    assert(result.downloadId === download.downloadId && samePath(result.archivePath, download.targetPath) &&
      samePath(result.archivePath, join(directory, download.downloadId + '-' + asset.assetName)));
    const file = await lstat(result.archivePath);
    const digest = sha256(await readFile(result.archivePath));
    assert(file.isFile() && !file.isSymbolicLink() && file.size === asset.assetBytes && digest === assetSha256);
    const finished = await loadTask(download.taskId);
    const durationMs = Date.parse(finished.finishedAt) - Date.parse(finished.startedAt);
    const minimumDurationMs = asset.assetBytes / asset.bytesPerSecond * 1000;
    assert(durationMs >= Math.floor(minimumDurationMs), 'The real download must sustain the selected native rate.');
    return { ...result, bytes: file.size, sha256: digest, durationMs, minimumDurationMs };
  } };
}

async function prepareStageSeeds() {
  const fixtures = [];
  for (let index = 0; index < MAX_NATIVE_UPDATE_FIXTURES; index++) {
    fixtures.push(await createNativeLoadFixture(resourceParent));
  }
  const seeds = await attachNativeLoadResources(dataset, fixtures);
  for (const seed of seeds) seed.manifestSha256 = sha256(await readFile(seed.fixturePath));
  timeline.stageSeeds = seeds.map(({resourceId, fixtureScopeId, archiveSha256, manifestSha256, fileCount, rootPath}) => ({
    resourceId, fixtureScopeId, archiveSha256, manifestSha256, fileCount, rootPath,
  }));
  return seeds;
}

async function startStage(seed) {
  assert.equal(sha256(await readFile(seed.fixturePath)), seed.manifestSha256);
  return beginUiaNativeStage(app, dataset, seed.fixturePath, seed);
}

function snapshot(prefix, row) {
  return prefix === 'before' ? { status: row.status, startedAt: row.startedAt }
    : { status: row.status, finishedAt: row.finishedAt };
}

async function attempt(period, category, target) {
  const before = await loadTask(period.id);
  const beforeObservedAtMs = Date.now();
  if (before.status !== 'running') return null;
  const sequence = timeline.attempts.length + 1;
  const item = { sequence, category, target, taskId: period.id, beforeObservedAtMs, before: snapshot('before', before) };
  timeline.attempts.push(item);
  period.sequence.push(sequence);
  const ref = timeline.references[category === 'search' ? target.index : target.action];
  const paired = category === 'search'
    ? [app.call('observePhysicalSearch', { index: target.index, sequence }),
      visual.call('searchScreen', { value: searchToken(target.index), sequence, box: ref.box, expectedHash: ref.hash })]
    : [app.call('observePhysicalInteraction', { ...target, sequence,
         screenX: target.x + visual.identity.left, screenY: target.y + visual.identity.top }),
      visual.call('clickInteractionScreen', { ...target, sequence, box: ref.box, hash: ref.hash })];
  const pending = await Promise.allSettled(paired);
  for (const [index, key] of ['uia', 'screen'].entries()) {
    const result = pending[index];
    if (result.status === 'fulfilled') item[key] = result.value;
    else item[key + 'Error'] = String(result.reason);
  }
  const after = await loadTask(period.id);
  item.after = snapshot('after', after);
  item.afterObservedAtMs = Date.now();
  if (category !== 'search' && item.uia?.ready && item.screen?.obscured === true && item.screen.matched === false) {
    item.discardedForOverlappingWindow = true;
    await save();
    assert(ownedForeground(await app.call('windowIdentity'), app.identity));
    // This input already reached the target. Move only the pointer away from it
    // before checking visibility again, so a tooltip can close on pointer leave.
    assert((await visual.call('park')).parked === true);
    item.pointerParkedAfterObstruction = true;
    await save();
    await until(5000, () => visual.call('readInteractionUnobscured', { action:target.action, box:ref.box }),
      'The native region stayed obscured after parking the pointer. No click was repeated.');
    assert(ownedForeground(await app.call('windowIdentity'), app.identity));
    await confirmState(target.action, target.index);
    return item;
  }
  if (item.uia?.ready && item.screen?.matched === false) {
    item.referenceMismatch = true;
    excludedCategories.add(category);
    await save();
    assert(ownedForeground(await app.call('windowIdentity'), app.identity));
    item.observedTargetBounds = category === 'search' ? bounds(await verifyResult(target.index)) :
      await destination(target.action, target.index);
    const fullFrame = 'interaction-mismatch-' + sequence + '.png';
    await visual.call('save', { path: join(root, fullFrame), box: visual.identity.captureBounds });
    item.observedWindowFile = fullFrame;
    await save();
    return item;
  }
  if (!item.uia?.ready || !item.screen?.matched) {
    await save();
    throw new Error('The native observers could not establish the painted and actionable ' + category + ' result.');
  }
  assert(ownedForeground(await app.call('windowIdentity'), app.identity));
  if (category === 'search') {
    item.timings = searchIntervals(item.screen, item.uia, ref);
    assert(covers(ref.box, bounds(await verifyResult(target.index))), 'The visible search title moved outside the observed result.');
  } else {
    item.timings = measure(item.screen, item.uia, ref, target);
    await visual.call('park');
    await confirmState(target.action, target.index);
    assert.deepEqual(await destination(target.action, target.index), ref.box);
  }
  item.independentResultConfirmed = true;
  return item;
}

async function measureBurst(period, category, limit, remaining) {
  let searchActive = false, github = false, home = false, openIndex = null, provisional = 0;
  try {
    if (category === 'filter') await selectFirstLibraryRow();
    if (category === 'tab') {
      await prepareSearch(0);
      searchActive = true;
      await app.call('openDocument', { index: 0 });
      openIndex = 0;
    }
    for (let step = 0; step < limit && remaining(); step++) {
      if ((await loadTask(period.id)).status !== 'running') break;
      let target;
      if (category === 'search') {
        await activateSearch();
        target = { action: 'search', index: indices[timeline.attempts.length % indices.length] };
      } else if (category === 'document') {
        const index = 100 + timeline.attempts.length;
        await prepareSearch(index);
        searchActive = true;
        target = await point('document', index);
      } else {
        target = await point(category === 'filter' ? (github ? 'filter-all' : 'filter-github')
          : (home ? 'tab-document' : 'tab-home'), 0);
      }
      const sample = await attempt(period, category, target);
      if (!sample) break;
      if (category === 'search') {
        await app.call('clear');
      } else if (category === 'document') {
        openIndex = target.index;
        await app.call('closeDocument', { index: openIndex });
        openIndex = null;
        await app.call('clear');
        searchActive = false;
      } else if (category === 'filter') {
        github = !github;
      } else {
        home = !home;
      }
      if (sample.referenceMismatch || sample.after.status !== 'running') break;
      if (!sample.discardedForOverlappingWindow) provisional++;
    }
  } finally {
    if (openIndex !== null) await app.call('closeDocument', { index: openIndex });
    if (github) await app.call('filter', { github: false });
    if (searchActive) await app.call('clear');
  }
  return provisional;
}

function protection(after) {
  const { resources: existingResources, ...appState } = originalData;
  const { resources: nextResources, ...nextState } = after;
  const receiptById = new Map(timeline.loads.filter(period => period.receipt?.staged)
    .map(period => [period.receipt.resourceId, period.receipt]));
  const resourcesProtected = nextResources.length === existingResources.length && existingResources.every((before, index) => {
    const row = nextResources[index];
    const done = receiptById.get(before.id);
    if (!done) return isDeepStrictEqual(before, row);
    const previous = JSON.parse(before.payload), current = JSON.parse(row.payload);
    const persisted = current.installation?.updateState?.candidate;
    if (row.id !== before.id || row.revision !== before.revision + 1 || previous.version !== 'v1' ||
      current.version !== 'v1' || !samePath(current.rootPath, previous.rootPath) ||
      persisted?.version !== 'v2' || persisted.complete !== true || persisted.validation != null ||
      !samePath(persisted.root, done.destination) || persisted.files?.length !== 4098) return false;
    const { installation: afterInstall, updatedAt: _, revision: __, ...restAfter } = current;
    const { installation: beforeInstall, updatedAt: ___, revision: ____, ...restBefore } = previous;
    const { updateState: afterUpdate, ...afterBase } = afterInstall;
    const { updateState: beforeUpdate, ...beforeBase } = beforeInstall;
    const { candidate: ignored, ...otherUpdate } = afterUpdate;
    const defaultUpdate = { previous: [], retainedCandidates: [], lastFailure: null, lastValidation: null, switchCheck: null };
    const recordDefaults = { sourceBinding: null, sourceHistory: [] };
    return isDeepStrictEqual({ ...recordDefaults, ...restBefore }, { ...recordDefaults, ...restAfter }) &&
      isDeepStrictEqual({ runtimePackage: null, ...beforeBase }, { runtimePackage: null, ...afterBase }) &&
      isDeepStrictEqual(beforeUpdate ?? defaultUpdate, otherUpdate);
  });
  return { settingsSkillsConnectionsUnchanged: isDeepStrictEqual(appState, nextState), resourcesProtected };
}

async function launchWithVerifiedOwnership() {
  const launchOptions = { executable, dataDir: dataset.dataDir, sha256: receipt.executableSha256,
    accessibilityInput: true, keyboardInput: true, reportPath: join(root, 'network-screen-driver.json') };
  timeline.launchPreflightTimeouts = 0;
  for (;;) {
    try { return await NativeUiaSession.launch(launchOptions); }
    catch (error) {
      // This specific error happens before the child process is spawned.
      if (error.message !== 'Could not verify manager process ownership before native launch.' ||
          timeline.launchPreflightTimeouts >= 2) throw error;
      timeline.launchPreflightTimeouts++;
      await save();
      await sleep(1500);
    }
  }
}

let originalData, originalFiles;
try {
  await mkdir(resourceParent, { recursive: true });
  const parent = await lstat(resourceParent);
  assert(parent.isDirectory() && !parent.isSymbolicLink() && samePath(await realpath(resourceParent), resourceParent));
  const seeds = loadKind === 'update' ? await prepareStageSeeds() : [];
  originalFiles = await runtimeFiles(dataset);
  originalData = protectedData(dataset);
  app = await launchWithVerifiedOwnership();
  app.popupComboSelection = true;
  timeline.identity = app.identity;
  assert.deepEqual([dataset.skillCount, dataset.toolCount], [1000, 100]);
  timeline.dataset = { skillCount: dataset.skillCount, toolCount: dataset.toolCount, fingerprint: dataset.dataFingerprint };
  const preflight = await finishCheck((await startCheck()).id);
  timeline.preflightCheck = { id: preflight.id, status: preflight.status, startedAt: preflight.startedAt, finishedAt: preflight.finishedAt };

  // Complete both guarded physical dropdown actions before the visual observer
  // generates any mouse/keyboard events. Calibration inputs are never scored.
  const download = loadKind === 'download' ? await startDownload() : null;
  if (download) timeline.downloadTaskStartedBeforeCalibration = download.taskId;
  await save();
  visual = await VisualSession.attach(app.identity, { root, dataset }, environment(root), frame);
  await visual.call('prepareForeground');
  await visual.call('park');
  timeline.frame = visual.identity;
  for (const key of ['pid', 'creationFileTime', 'windowHandle']) assert.equal(app.identity[key], visual.identity[key]);
  await sleep(200);
  await calibrate();

  const deadline = performance.now() + policy.deadlineMs;
  const remaining = () => timeline.attempts.length < policy.maxAttempts && performance.now() < deadline;
  const canCollect = () => categories.some(name => !excludedCategories.has(name) && counts[name] < required[name]);
  for (let taskIndex = 0; taskIndex < policy.maxTasks && remaining() && canCollect(); taskIndex++) {
    assert(ownedForeground(await app.call('windowIdentity'), app.identity));
    const load = download ?? await startStage(seeds[taskIndex]);
    assert(load.kind === loadKind && load.action === action && !timeline.loads.some(row => row.id === load.taskId));
    const period = { id: load.taskId, generatedScope: load.generatedScope, action, sequence: [] };
    timeline.loads.push(period);
    await save();
    await until(8000, async () => {
      const state = await loadTask(period.id);
      return state.status !== 'queued' ? state : null;
    }, 'The real native load remained queued.');
    let observationFailure;
    try {
      const during = { ...counts };
      while (remaining() && (await loadTask(period.id)).status === 'running') {
        const category = categories.filter(name => !excludedCategories.has(name) && during[name] < required[name])
          .sort((left, right) => during[left] - during[right])[0];
        if (!category) break;
        during[category] += await measureBurst(period, category,
          Math.min(policy.burst, required[category] - during[category]), remaining);
        await save();
      }
    } catch (error) {
      observationFailure = error;
      period.observationError = String(error.stack || error);
      await save();
    }
    try {
      period.receipt = await load.finish();
    } catch (error) {
      period.finishError = String(error.stack || error);
      await save();
      throw error;
    }
    const finished = await loadTask(period.id);
    assert.equal(finished.status, 'succeeded');
    Object.assign(period, { status: finished.status, startedAt: finished.startedAt, finishedAt: finished.finishedAt });
    for (const sequence of period.sequence) {
      const item = timeline.attempts[sequence - 1];
      item.accepted = item.independentResultConfirmed && qualifies(period, item);
      if (item.accepted) counts[item.category]++;
    }
    await save();
    console.log(JSON.stringify({ phase: 'native-network-timeline', load: loadKind, tasks: taskIndex + 1, counts }));
    if (observationFailure) throw observationFailure;
  }
  timeline.statistics = Object.fromEntries(categories.map(category =>
    [category, stats(timeline.attempts.filter(row => row.accepted && row.category === category), 'completeUpperMs')]));
  timeline.categoriesWithReferenceMismatch = [...excludedCategories];
  if (categories.every(name => counts[name] === required[name]))
    timeline.status = priorDownload ? 'final-supplement-coverage-complete' : 'observations-complete';
} catch (error) {
  timeline.error = String(error.stack || error);
} finally {
  if (visual) {
    await visual.finish().catch(error => { timeline.visualExitError = error.message; });
    timeline.visualDriver = { exit: await visual.closed, error: visual.error };
  }
  if (app) {
    try { timeline.normalExit = (await app.quit()).driverReport?.closedNormally === true; }
    catch (error) { timeline.quitError = error.message; }
  }
  if (originalData) {
    timeline.protection = protection(protectedData(dataset));
    timeline.protection.runtimeFilesUnchanged = isDeepStrictEqual(await runtimeFiles(dataset), originalFiles);
  }
  if (!timeline.normalExit || timeline.visualExitError || !timeline.protection ||
    !Object.values(timeline.protection).every(Boolean)) timeline.status = 'incomplete';
  await save();
  console.log(JSON.stringify({ status: timeline.status, candidate: timeline.candidateSha256,
    load: loadKind, attempts: timeline.attempts.length, counts, statistics: timeline.statistics,
    loads: timeline.loads.length, normalExit: timeline.normalExit, protection: timeline.protection,
    error: timeline.error?.split('\n')[0] }));
}
process.exitCode = ['observations-complete', 'final-supplement-coverage-complete'].includes(timeline.status) ? 0 : 1;
