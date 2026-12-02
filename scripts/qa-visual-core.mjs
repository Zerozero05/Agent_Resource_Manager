import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, mkdtemp, lstat, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { cpus } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { createPerformanceFixture } from './performance-fixture.mjs';
import { PERFORMANCE_POLICY, freezeConvergenceBounds, stabilityVerdict } from './performance-policy.mjs';
import { IDLE_OBSERVER, idleObservation } from './diagnose-native-idle-memory.mjs';
import { assertNoUserManager } from './native-uia-client.mjs';
const approved = 'D:/03_github_projects/Agent_Management/Agent_Resource_Manager/validation/manager-data';
const sourceRoot = fileURLToPath(new URL('../', import.meta.url));
const executable = join(process.env.RUNNER_TEMP, 'arm-native-performance','agent-resource-manager.exe');
const buildInfo = join(dirname(executable), 'candidate-build-info.json');
const candidateSha256 = '9436a75a4cf40316f80702e43c7b4da35067ec9e16a0ce592846599433e9b1aa';
const buildInfoSha256 = '0bdcc16ff13fffa08045b791abcb93897b24c91153675127c6fddd8dbc1c0028';
const transportSha256 = 'f9dfe387f6900925808cdd16b9785f29b96e90c40b554b828b17557f99bd846f';
const helper = fileURLToPath(new URL('native-content-input.ps1', import.meta.url));
const sourceFiles = ['verify-native-visual-stability.mjs', 'native-visual-input.ps1', 'performance-policy.mjs', 'performance-fixture.mjs', 'diagnose-native-idle-memory.mjs', 'native-uia-client.mjs', 'verify-native-uia.ps1'].map(name => fileURLToPath(new URL(name, import.meta.url)));
const format = 'agent-resource-manager-native-visual-stability-v1';
const execute = promisify(execFile), json = value => JSON.stringify(value, null, 2) + '\n';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = async (path) => hash(await readFile(path));
const same = (left, right) => resolve(left).toLowerCase() === resolve(right).toLowerCase();
const sleep = milliseconds => new Promise(done => setTimeout(done, Math.max(0, milliseconds)));
const sources = async () => Promise.all(sourceFiles.map(async (path) => ({ path, sha256: await digest(path) })));
const requiredControls = ['search', 'clear', 'github', 'all', 'openDocument', 'homeTab', 'documentTab', 'closeDocument', 'check'];
export const requiredStates = Object.freeze([...Array.from({ length: 66 }, (_, index) => `search-${String(index).padStart(4, '0')}`), 'all', 'github', 'document', 'homeDocument', 'documentTab', 'closed']);
export const visualPolicy = Object.freeze({ match: 'exact-normalized-BGRA', matchTimeoutMs: 15000, stableObservations: 2, observationGapMs: 50, referenceSettleMs: 250, preparationIdleMs: 120000, normalQuitWaitMs: 180000 });
const tableName = '可横向滚动的 Skill 列表';
const documentParagraph = '仅用于隔离的本地性能验收，不调用外部程序，不连接远端。';
export function requiredRegions(state) {
    assert.ok(requiredStates.includes(state), 'Unknown visual reference state.');
    const table = { role: 'result-table', source: { kind: 'native-element', name: tableName } };
    const counter = { role: 'result-count', source: { kind: 'relative-to-native-element', name: tableName, topOffset: -70, widthLimit: 440, height: 56 } };
    const paragraph = { role: 'document-paragraph', source: { kind: 'native-element', name: documentParagraph, type: 'ControlType.Text' } };
    if (state.startsWith('search-')) {
        return [{ role: 'result-title', source: { kind: 'native-element', name: `Perf Skill ${state.slice(7)}`, scope: tableName, type: 'ControlType.Button' } }, table, counter];
    }
    if (state === 'all' || state === 'homeDocument') return [table, counter];
    if (state === 'github') return [{ role: 'empty-filter-title', source: { kind: 'native-element', name: '当前筛选无结果' } }];
    if (state === 'document' || state === 'documentTab') {
        return [{ role: 'active-document-tab', source: { kind: 'native-element', name: 'Perf Skill 0000', scope: '工作区标签', type: 'ControlType.TabItem', selected: true } }, paragraph];
    }
    return [table, counter, { role: 'closed-tab-slot', source: { kind: 'native-element-before-close', name: 'Perf Skill 0000', scope: '工作区标签', type: 'ControlType.TabItem' } }];
}
export function visualObserverSource() {
    const modes = "[ValidateSet('status','sample','compile')]", branch = "  if($Mode -eq 'status') {";
    assert.equal(IDLE_OBSERVER.split(modes).length, 2);
    assert.equal(IDLE_OBSERVER.split(branch).length, 2);
    return IDLE_OBSERVER.replace(modes, "[ValidateSet('status','sample','compile','tasks')]").replace(branch, "  if($Mode -eq 'tasks') { $tasks=([IdleMemoryRead]::Read($Spec,'task_list')|ConvertFrom-Json).value; [pscustomobject]@{ok=$true;identity=@{pid=$status.pid;creationFileTime=$status.creationFileTime};tasks=@($tasks.tasks)}|ConvertTo-Json -Depth 8 -Compress; exit 0 }\n" + branch);
}
export function options(args) {
    assert.ok(['--prepare', '--references', '--pilot', '--run', '--help'].includes(args[0]));
    assert.equal(args.length, ['--prepare', '--help'].includes(args[0]) ? 1 : 2);
    return { mode: args[0], path: args[1] };
}
export function inside(path, root) { const part = relative(resolve(root), resolve(path)); return part === '' || !isAbsolute(part) && part !== '..' && !part.startsWith('..' + (process.platform === 'win32' ? '\\' : '/')); }
async function ordinary(path) {
    let current = resolve(path);
    while (current !== dirname(current)) {
        const stat = await lstat(current);
        assert.equal(stat.isSymbolicLink(), false, 'A visual input is a reparse/symbolic path.');
        if (stat.isFile())
            assert.equal(stat.nlink, 1, 'Visual inputs must be ordinary single-link files.');
        assert.ok(same(await realpath(current), current));
        current = dirname(current);
    }
}
export function validBox(box, frame) {
    return Array.isArray(box) && box.length === 4 && box.every(Number.isSafeInteger) && box[0] >= 0 && box[1] >= 0 && box[2] >= 2 && box[3] >= 2 && box[0] + box[2] <= frame.width && box[1] + box[3] <= frame.height && box[2] * box[3] <= 2000000;
}
export function validateReferences(ref, descriptor) {
    assert.equal(ref.format, format);
    assert.equal(ref.candidateSha256, candidateSha256);
    assert.equal(ref.semanticReferencePhaseCompleted, true);
    assert.ok(same(ref.root, descriptor.root));
    assert.equal(ref.datasetFingerprint, descriptor.dataset.dataFingerprint);
    assert.ok(Number.isSafeInteger(ref.frame.left) && Number.isSafeInteger(ref.frame.top));
    assert.ok(Number.isSafeInteger(ref.frame.width) && ref.frame.width >= 600 && Number.isSafeInteger(ref.frame.height) && ref.frame.height >= 400 && Number.isSafeInteger(ref.frame.dpi) && ref.frame.dpi > 0);
    assert.deepEqual(Object.keys(ref.states).sort(), [...requiredStates].sort());
    assert.deepEqual(Object.keys(ref.controls).sort(), [...requiredControls].sort());
    for (const point of Object.values(ref.controls))
        assert.ok(Number.isSafeInteger(point.x) && Number.isSafeInteger(point.y) && point.x >= 0 && point.y >= 0 && point.x < ref.frame.width && point.y < ref.frame.height);
    for (const [name, state] of Object.entries(ref.states)) {
        assert.equal(state.semanticConfirmedByNativeDriver, true, name);
        assert.ok(Array.isArray(state.rois));
        assert.deepEqual(state.rois.map(({ role, source }) => ({ role, source })), requiredRegions(name), `Missing, replaced or reordered reference ROI in ${name}.`);
        for (const roi of state.rois) {
            assert.ok(validBox(roi.box, ref.frame));
            assert.ok(inside(roi.path, ref.root) && roi.path.endsWith('.png'));
            assert.match(roi.sha256, /^[a-f0-9]{64}$/);
        }
        const table = state.rois.find(roi => roi.role === 'result-table');
        const counter = state.rois.find(roi => roi.role === 'result-count');
        if (counter) {
            assert.deepEqual(counter.box, [table.box[0], Math.max(0, table.box[1] - 70), Math.min(440, table.box[2]), 56], `Result count lost its frozen table-relative geometry in ${name}.`);
        }
        const title = state.rois.find(roi => roi.role === 'result-title');
        if (title) {
            assert.ok(title.box[0] >= table.box[0] && title.box[1] >= table.box[1] &&
                title.box[0] + title.box[2] <= table.box[0] + table.box[2] &&
                title.box[1] + title.box[3] <= table.box[1] + table.box[3], `Result title escaped its confirmed table in ${name}.`);
        }
    }
    assert.deepEqual(ref.policy, visualPolicy);
    assert.equal(ref.capture, 'foreground-owned-CopyFromScreen');
    return true;
}
export function cycleActions(index) {
    assert.ok(Number.isSafeInteger(index) && index >= 0 && index <= 65);
    return [['search', index], ['clear'], ['filter', true], ['filter', false], ['search', 0], ['document'], ['tab', true], ['tab', false], ['close'], ['clear']];
}
async function runtimeFiles(dataset) {
    const records = [];
    for (const [root, count, prefix, digits, filename] of [[dataset.skillsRoot, 1000, 'perf-skill-', 4, 'SKILL.md'], [dataset.toolsRoot, 100, 'perf-tool-', 3, 'README.md']]) {
        for (let index = 0; index < count; index++) {
            const path = join(root, prefix + String(index).padStart(digits, '0'), filename);
            await ordinary(path);
            records.push({ path, sha256: await digest(path) });
        }
    }
    return records;
}
function protectedData(dataset) {
    const db = new DatabaseSync(dataset.dbPath, { readOnly: true });
    try {
        const state = JSON.parse(db.prepare('SELECT payload FROM app_state WHERE id=1').get().payload);
        return { settings: state.settings, sources: state.sources, connections: state.connections, localRoots: state.localRoots, ignoredLocalPaths: state.ignoredLocalPaths, checkMode: state.checkMode,
            skills: state.skills.map(skill => Object.fromEntries(['id', 'name', 'displayName', 'localPath', 'version', 'favorite', 'categoryId', 'runtimeFiles'].map(key => [key, skill[key]]))),
            resources: db.prepare('SELECT id,revision,payload FROM resource_catalog ORDER BY id').all() };
    }
    finally {
        db.close();
    }
}
async function candidate() { const bytes = await readFile(buildInfo); assert.equal(hash(bytes), buildInfoSha256); const info = JSON.parse(bytes.toString('utf8')); assert.equal(info.buildMode, 'release'); assert.equal(info.executableSha256, candidateSha256); assert.equal(info.diagnosticOnly === true, false); assert.equal(await digest(executable), candidateSha256); }
async function prepare() {
    await candidate();
    await ordinary(approved);
    const root = await mkdtemp(join(approved, 'native-visual-'));
    const dataset = await createPerformanceFixture(root, 'fixture', 100), observer = join(root, 'memory-observer.ps1');
    const observerSource = visualObserverSource();
    await writeFile(observer, observerSource, { flag: 'wx' });
    const descriptor = { format, root, dataset, candidateSha256, transportSha256, buildInfoSha256: await digest(buildInfo), observer, observerSha256: hash(observerSource), sources: await sources(), runtimeFiles: await runtimeFiles(dataset), createdAt: new Date().toISOString() };
    const path = join(root, 'visual-dataset.json');
    await writeFile(path, json(descriptor), { flag: 'wx' });
    console.log(json({ status: 'prepared-no-gui-run', descriptor: path, referencesRequired: true, visualReviewAndPilotRequired: true }));
}
async function descriptorAt(path) {
    path = resolve(path);
    await ordinary(path);
    const descriptor = JSON.parse(await readFile(path, 'utf8'));
    assert.equal(descriptor.format, format);
    assert.equal(descriptor.candidateSha256, candidateSha256);
    assert.equal(descriptor.transportSha256, transportSha256);
    assert.ok(inside(descriptor.root, approved) && basename(descriptor.root).startsWith('native-visual-') && same(path, join(descriptor.root, 'visual-dataset.json')));
    assert.equal(descriptor.dataset.skillCount, 1000);
    assert.equal(descriptor.dataset.toolCount, 100);
    for (const [field, suffix] of [['root', ''], ['dataDir', 'data'], ['dbPath', 'data/manager.sqlite3'], ['skillsRoot', 'skills'], ['toolsRoot', 'tools']]) {
        assert.ok(same(descriptor.dataset[field], join(descriptor.root, 'fixture', suffix)), 'A fixture path escaped its generated directory.');
        await ordinary(descriptor.dataset[field]);
    }
    assert.deepEqual(JSON.parse(await readFile(join(descriptor.dataset.root, 'dataset.json'), 'utf8')), descriptor.dataset);
    assert.equal(await digest(buildInfo), descriptor.buildInfoSha256);
    await candidate();
    assert.deepEqual(await sources(), descriptor.sources);
    assert.deepEqual(await runtimeFiles(descriptor.dataset), descriptor.runtimeFiles);
    assert.ok(same(descriptor.observer, join(descriptor.root, 'memory-observer.ps1')));
    assert.equal(await digest(descriptor.observer), descriptor.observerSha256);
    return descriptor;
}
export class VisualSession {
    constructor(child) {
        this.child = child;
        this.pending = new Map();
        this.nextId = 1;
        this.error = '';
        this.ready = new Promise((done, reject) => { this.readyResolve = done; this.readyReject = reject; });
        this.closed = new Promise(done => child.once('exit', (code, signal) => { this.exited = true; this.readyReject(new Error('Visual driver exited before readiness.')); for (const request of this.pending.values()) {
            clearTimeout(request.timer);
            request.reject(new Error('Visual driver exited.'));
        } this.pending.clear(); done({ code, signal }); }));
        createInterface({ input: child.stdout }).on('line', line => { let value; try {
            value = JSON.parse(line);
        }
        catch {
            return;
        } if (value.event === 'ready') {
            this.identity = value.identity;
            this.readyResolve(value.identity);
        }
        else {
            const request = this.pending.get(value.id);
            if (request) {
                this.pending.delete(value.id);
                clearTimeout(request.timer);
                value.ok ? request.resolve(value.value) : request.reject(new Error(value.error));
            }
        } });
        child.stderr.on('data', chunk => { this.error = (this.error + chunk).slice(-2000); });
        child.once('error', error => this.readyReject(error));
    }
    static async attach(identity, descriptor, environment, frame) {
        const spec = Buffer.from(JSON.stringify({ pid: identity.pid, creationFileTime: identity.creationFileTime, executable, root: descriptor.root,
            ...(frame ? { frame: [frame.left, frame.top, frame.width, frame.height] } : {}) })).toString('base64');
        const child = spawn('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', helper, '-Spec', spec], { env: environment, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
        const session = new VisualSession(child), deadline = setTimeout(() => { session.readyReject(new Error('Visual driver readiness exceeded thirty seconds.')); child.stdin.end(); }, 30000);
        try {
            await session.ready;
            return session;
        }
        finally {
            clearTimeout(deadline);
        }
    }
    call(op, fields = {}) {
        assert.ok(!this.exited, 'Visual driver has exited.');
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error('Visual operation timed out. No input was replayed.'));
                this.child.stdin.end();
            }, 20000);
            this.pending.set(id, { resolve, reject, timer });
            this.child.stdin.write(JSON.stringify({ id, op, ...fields }) + '\n');
        });
    }
    async finish() { if (!this.exited) {
        try {
            await this.call('finish');
        }
        finally {
            this.child.stdin.end();
        }
    } const result = await this.closed; assert.equal(result.code, 0, this.error); }
}
function environment(root) {
    const env = { ...process.env, TEMP: join(root, 'temp'), TMP: join(root, 'temp') };
    for (const key of Object.keys(env))
        if (/^(SKILL_MANAGER_DATA_DIR|WEBVIEW2_(USER_DATA_FOLDER|ADDITIONAL_BROWSER_ARGUMENTS|WAIT_FOR_SCRIPT_DEBUGGER|PIPE_FOR_SCRIPT_DEBUGGER))$/i.test(key))
            delete env[key];
    return env;
}
async function observe(descriptor, identity, env, mode) {
    const spec = Buffer.from(JSON.stringify({ ...identity, executable, dataDir: descriptor.dataset.dataDir })).toString('base64');
    const pending = execute('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', descriptor.observer, '-Mode', mode, '-Spec', spec], { env, windowsHide: true, timeout: 20000, maxBuffer: 256 * 1024 });
    pending.child.stdin.end();
    const { stdout } = await pending, result = JSON.parse(stdout.trim());
    if (!result.ok) {
        const error = new Error('Owner-checked observation failed: ' + result.errorType);
        error.observationType = result.errorType;
        throw error;
    }
    return result;
}

export { observe, environment, protectedData, runtimeFiles };
