import assert from 'node:assert/strict';
import test from 'node:test';
import { isStaleReadSnapshot, readWorkspaceSnapshot, reuseSkillRows } from '../src/snapshot-clock.ts';

test('a partial or malformed clock response is discarded and read once in full', async () => {
  const skills = Array.from({ length: 512 }, (_, i) => ({ id: String(i) }));
  const base = { skills, skillRowsDigest: 'a' };
  const times = skills.map(row => [row.id, 'local', 'now']);
  for (const invalid of [
    { skillRowsDigest: 'b', skillTimes: times },
    { skillRowsDigest: 'a', skillTimes: times.slice(1) },
    { skillRowsDigest: 'a', skillTimes: [...times.slice(0, -1), ['511', null, 'now']] },
  ]) {
    const calls: unknown[] = [];
    const value = await readWorkspaceSnapshot(base, async args => {
      calls.push(args);
      return calls.length === 1 ? invalid : base;
    });
    assert.equal(value, base);
    assert.deepEqual(calls, [{ skillRowsDigest: 'a' }, {}]);
  }
});

test('a late same-revision reply cannot restore an older credential cache namespace', () => {
  assert.equal(isStaleReadSnapshot({ stateRevision: 10, readGeneration: 2 }, 10, 3), true);
  assert.equal(isStaleReadSnapshot({ stateRevision: 11, readGeneration: 2 }, 10, 3), true);
  assert.equal(isStaleReadSnapshot({ stateRevision: 10, readGeneration: 4 }, 10, 3), false);
});

test('unknown read generations are not zero and do not erase the accepted watermark', () => {
  assert.equal(isStaleReadSnapshot({ stateRevision: 10, readGeneration: null }, 10, 3), false);
  assert.equal(isStaleReadSnapshot({ stateRevision: 10 }, 10, 3), false);
  assert.equal(isStaleReadSnapshot({ stateRevision: 10, readGeneration: 2 }, 10, 3), true);
});

test('state revision ordering remains authoritative across independent read-generation changes', () => {
  assert.equal(isStaleReadSnapshot({ stateRevision: 9, readGeneration: 4 }, 10, 3), true);
  assert.equal(isStaleReadSnapshot({ stateRevision: 11, readGeneration: 3 }, 10, 3), false);
  assert.equal(isStaleReadSnapshot({ stateRevision: 0, readGeneration: 0 }, -1), false);
});

test('a check shares unchanged Skill data without hiding new evidence or modifying either read', () => {
  const a = { id: 'a', lastChecked: 'now', hashes: { entry: '1' }, issues: [{ file: 'a', missing: true }] };
  const b = { id: 'b', version: '1', name: 'Beta' };
  const previous = [a, b];
  assert.equal(reuseSkillRows(previous, structuredClone(previous)), previous);
  const fresh = [Object.freeze({ ...structuredClone(a), lastChecked: 'later' }), { ...b }];
  const result = reuseSkillRows(previous, fresh) as typeof previous;
  assert.deepEqual(result, fresh);
  assert.equal(result[1], b);
  assert.notEqual(result[0], a);
  assert.equal(result[0].hashes, a.hashes);
  assert.equal(result[0].issues, a.issues);
  assert.notEqual(fresh[0].hashes, a.hashes);
  assert.equal(a.lastChecked, 'now');
  for (const changed of [
    [{ ...a, issues: [{ file: 'a', missing: false }] }, { ...b, version: '2' }],
    [{ ...a, hashes: { other: '1' }, issues: [] }, { ...b, alias: 'new' }],
    [{ ...a, hashes: null }, { id: 'b', version: null }], [b, a], [b], [],
  ]) assert.deepEqual(reuseSkillRows(previous, structuredClone(changed)), changed);
});
