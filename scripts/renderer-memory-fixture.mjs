import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { SourceMap } from 'node:module';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createPerformanceFixture } from './performance-fixture.mjs';

const [action, group, report] = process.argv.slice(2);
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.GITHUB_REPOSITORY, 'Zerozero05/Agent_Resource_Manager');
assert.equal(process.env.RUNNER_OS, 'Windows');
assert.ok(['prepare', 'verify'].includes(action));
assert.ok(['search-first', 'check-first'].includes(group));
const root = 'D:/arm-renderer-phases-279abf1';
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
const hash = value => createHash('sha256').update(value).digest('hex');
const fixture = action === 'prepare'
  ? await createPerformanceFixture(root, group, 100)
  : await readJson(join(root, group, 'dataset.json'));
assert.equal(fixture.syntheticOnly, true);
const db = new DatabaseSync(fixture.dbPath, { readOnly: true });
try {
  const state = JSON.parse(db.prepare('select payload from app_state where id=1').get().payload);
  const tools = db.prepare('select id,revision,payload from resource_catalog order by id').all();
  assert.equal(state.skills.length, 1000);
  assert.equal(tools.length, 100);
  assert.equal(state.sources.length, 0);
  assert.equal(state.connections.length, 0);
  assert.equal(state.checkMode, 'manual');
  const categories = state.settings.categories.map(category =>
    Object.fromEntries(Object.entries(category).sort(([left], [right]) => left.localeCompare(right))));
  const files = [];
  for (const skill of state.skills) {
    assert.match(skill.id, /^perf-skill-\d{4}$/);
    const path = join(fixture.skillsRoot, skill.id, 'SKILL.md');
    files.push([skill.id, skill.localPath, skill.favorite, skill.categoryId, skill.version, hash(await readFile(path))]);
  }
  files.sort(([left], [right]) => left.localeCompare(right));
  for (const tool of tools) {
    assert.match(tool.id, /^perf-tool-\d{3}$/);
    files.push([tool.id, tool.revision, tool.payload, hash(await readFile(join(fixture.toolsRoot, tool.id, 'README.md')))]);
  }
  const fingerprint = hash(JSON.stringify({ categories, files }));
  const before = join(fixture.root, 'before.txt');
  if (action === 'prepare') {
    await writeFile(before, fingerprint, { flag: 'wx' });
  } else {
    assert.equal(await readFile(before, 'utf8'), fingerprint);
    const receipts = db.prepare("select json_extract(payload,'$.id') id,json_extract(payload,'$.status') status from task_history where json_extract(payload,'$.action')='check_now' order by id").all();
    assert.equal(receipts.length, 7, 'one warmup plus six measured real checks');
    assert.ok(receipts.every(receipt => receipt.status === 'succeeded'));
    assert.equal(new Set(receipts.map(receipt => receipt.id)).size, 7);
    const phaseOrder = group === 'search-first' ? ['search', 'document', 'check'] : ['check', 'document', 'search'];
    const operations = { search: 0, document: 0, check: 0 };
    const increments = { search: 12, document: 12, check: 6 };
    let previousTime = -1;
    let renderer = null;
    const profiles = {};
    const maps = new Map();
    for (const phase of ['baseline', 'idle', ...phaseOrder]) {
      if (phase in operations) operations[phase] = increments[phase];
      for (const boundary of ['natural', 'collected']) {
        const stage = phase + '-' + boundary;
        const page = await readJson(join(report, 'probe-' + stage + '.json'));
        const native = await readJson(join(report, 'native-' + stage + '.json'));
        assert.ok(page.elapsedMs > previousTime);
        previousTime = page.elapsedMs;
        assert.deepEqual(page.operations, operations);
        assert.ok(native.startAfterPageMs >= 0 && native.finishAfterPageMs >= native.startAfterPageMs && native.finishAfterPageMs < 10_000);
        const owners = native.processes.filter(process => process.role === 'renderer');
        assert.equal(owners.length, 1);
        const identity = owners[0].pid + ':' + owners[0].born;
        renderer ??= identity;
        assert.equal(identity, renderer);
      }
      if (phase === 'baseline') continue;
      const stage = 'probe-' + phase + '-profile.json';
      const { profile } = await readJson(join(fixture.root, stage));
      assert.ok(Number.isInteger(profile.sampleCount) && Number.isFinite(profile.sampledBytes));
      for (const row of profile.stacks) {
        for (const frame of row.stack) {
          const asset = /(?:^|\/)assets\/([A-Za-z0-9_.-]+\.js)$/.exec(frame.url)?.[1];
          if (!asset || frame.lineNumber < 0 || frame.columnNumber < 0) continue;
          if (!maps.has(asset)) maps.set(asset, new SourceMap(await readJson(join('dist', 'assets', asset + '.map'))));
          const mapped = maps.get(asset).findEntry(frame.lineNumber, frame.columnNumber);
          if (mapped.originalSource) frame.source = mapped.originalSource + ':' + (mapped.originalLine + 1) + ':' + (mapped.originalColumn + 1);
          if (mapped.name) frame.name = mapped.name;
        }
      }
      profiles[phase] = profile;
    }
    await writeFile(join(report, 'verified-phases.json'), JSON.stringify({
      syntheticOnly: true, checkedSkillCount: state.skills.length, checkedToolCount: tools.length,
      protectedFieldsAndRuntimeSha256: fingerprint, fixtureFingerprint: fixture.dataFingerprint,
      checkReceiptCount: receipts.length, renderer, phaseOrder, operations, profiles,
    }, null, 2), { flag: 'wx' });
  }
} finally {
  db.close();
}
