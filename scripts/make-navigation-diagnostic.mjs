import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function makeDiagnostic(source) {
  let text = source.replaceAll('\r\n', '\n');
  function once(before, after) {
    assert.equal(text.split(before).length, 2, 'The pinned visual harness changed at ' + before.slice(0, 70));
    text = text.replace(before, () => after);
  }
  // Create a sibling entry point. The approval-bound originals remain available for their own integrity checks.
  once("const name = pilot ? 'pilot' : 'stability'", "assert.ok(pilot, 'Short diagnostic only'); const name = 'navigation-phases'");
  once('const waitState = (name, role) => waitForFrozenState(visual, ref, name, role);', `
        let currentCycle = -1;
        report.diagnosticOnly = true;
        report.convergenceClaim = false;
        report.phaseSamples = [];
        async function mark(stage) {
          const at = new Date().toISOString(), started = performance.now();
          const {stdout} = await execute('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File',
            fileURLToPath(new URL('navigation-process-counters.ps1', import.meta.url)), '-ManagerPid', String(identity.pid),
            '-Birth', identity.creationFileTime, '-Executable', executable], {env, windowsHide:true, timeout:15000});
          const owned = JSON.parse(stdout);
          assert.ok(owned.some(row => row.pid === identity.pid && row.birth === identity.creationFileTime && row.role === 'manager'));
          report.phaseSamples.push({cycle: currentCycle, stage, at, observationMs: performance.now()-started, owned});
        }
        const waitState = async (name, role) => {
          await waitForFrozenState(visual, ref, name, role);
        };`);
  once('async function cycle(index) { for (const [action, value] of cycleActions(index)) {',
    'async function cycle(index) { for (const [step, [action, value]] of cycleActions(index).entries()) {');
  once('        } report.cycles.push({ index, completedAt: new Date().toISOString() }); }', `
            const stages = ['search-entered','search-cleared','filter-github','filter-all','document-search','document'];
            if (step < stages.length) await mark(stages[step]);
            if (step === 4) {
                await waitState('search-0000');
                await mark('document-search-repeat');
            }
        } report.cycles.push({ index, completedAt: new Date().toISOString() }); }`);
  const start = '            for (let index = 0; index < 2; index++) {';
  const end = "            report.status = 'pilot-operations-completed';";
  const earlier = text.indexOf('        if (pilot) {\n' + start);
  assert.ok(earlier >= 0);
  const first = text.indexOf(start, earlier), last = text.indexOf(end, first);
  assert.ok(last > first);
  once(text.slice(first, last+end.length), `
            const withCheck = [false, true, false, true, true, false];
            report.checkSchedule = withCheck;
            for (let i = 0; i < withCheck.length; i++) {
                currentCycle = i;
                await waitState('all');
                await mark('list-before');
                await waitState('all');
                await mark('list-noop');
                if (withCheck[i]) await check();
                await mark(withCheck[i] ? 'check-observed' : 'list-repeat');
                await cycle(i);
                await mark('list-restored');
                const idle = await sample(0);
                report.samples.push({...idle, cycle:i});
                await save();
            }
            const tasks = (await observe(descriptor, identity, env, 'tasks')).tasks;
            report.terminalCheckStatuses = report.checks.map(c => ({id:c.taskId, status:tasks.find(t=>t.id===c.taskId)?.status}));
            assert.equal(report.checks.length, 3);
            assert.ok(report.terminalCheckStatuses.every(c=>c.status === 'succeeded'));
            assert.equal(report.phaseSamples.length, withCheck.length * 11);
            report.status = 'navigation-diagnostic-completed';`);
  once("if (pilot && report.status === 'pilot-operations-completed' && report.normalExit && report.runtimeAndSourcesPreserved)\n            report.status = 'pilot-passed';",
    "if (report.status === 'navigation-diagnostic-completed' && report.normalExit && report.managementDataPreserved && report.runtimeAndSourcesPreserved)\n            report.status = 'navigation-diagnostic-recorded';");
  return text;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [src, dest] = process.argv.slice(2);
  await writeFile(dest, makeDiagnostic(await readFile(src,'utf8')), {flag:'wx'});
}
