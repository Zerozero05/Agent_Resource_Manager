import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify, isDeepStrictEqual } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { createPerformanceFixture } from './performance-fixture.mjs';
import { PERFORMANCE_POLICY as policy, freezeConvergenceBounds, stabilityVerdict } from './performance-policy.mjs';
import { idleObservation } from './diagnose-native-idle-memory.mjs';
import { VisualSession, visualObserverSource, protectedData, runtimeFiles, observe, environment, cycleActions, requiredStates } from './qa-visual-core.mjs';
import { NativeUiaSession } from './native-uia-client.mjs';

assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.RUNNER_OS, 'Windows');
assert.equal(process.env.GITHUB_REPOSITORY, 'Zerozero05/Agent_Resource_Manager');
const root = 'D:/03_github_projects/Agent_Management/Agent_Resource_Manager/validation/manager-data';
const packageDir = join(process.env.RUNNER_TEMP, 'arm-native-performance');
const executable = join(packageDir, 'agent-resource-manager.exe');
const source = process.env.PRODUCT_SOURCE;
const executableDigest = process.env.ARM_NATIVE_SHA256;
assert.match(source, /^[a-f0-9]{40}$/);
assert.match(executableDigest, /^[a-f0-9]{64}$/);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => JSON.stringify(value, null, 2);
assert.equal(hash(await readFile(executable)), executableDigest);
const buildInfo = JSON.parse(await readFile(join(packageDir, 'BUILD_INFO.native-validation.json')));
assert.equal(buildInfo.sourceCommit, source);
assert.equal(buildInfo.buildMode, 'release');
const { frame } = JSON.parse(await readFile('scripts/qa-input/manifest.json'));
const evidence = join(root, 'native-visual-pixel-memory');
await mkdir(evidence);
const exec = promisify(execFile);
const names = { search: '搜索 Skill', list: '可横向滚动的 Skill 列表', detail: 'Perf Skill 0000', tabs: '工作区标签',
  paragraph: '仅用于隔离的本地性能验收，不调用外部程序，不连接远端。' };
const title = index => 'Perf Skill '+String(index).padStart(4,'0');
const searchText = index => 'perf-skill-'+String(index).padStart(4,'0');
const engineFiles = [
  'pixel-memory.mjs','qa-visual-core.mjs','native-content-input.ps1','qa-owned-quit.ps1',
  'native-uia-client.mjs','verify-native-uia.ps1','performance-fixture.mjs','performance-policy.mjs','diagnose-native-idle-memory.mjs',
];
const digestList = async () => Object.fromEntries(await Promise.all(engineFiles.map(async x => [x, hash(await readFile('scripts/'+x))])));
const report = { source, executableDigest, workflowRun: process.env.GITHUB_RUN_ID, machine: { cpu: cpus()[0]?.model, cores: cpus().length,
    image: process.env.ImageOS, imageVersion: process.env.ImageVersion },
  purpose: 'Compare the real Windows operation and memory sequence with the UI Automation client closed during sampling.',
  policy, scriptDigests: await digestList(), references: {}, warmup: [], checks: [], cycles: [], calibration: [], samples: [] };
const save = () => writeFile(join(evidence, 'report.json'), json(report));
const wait = async (read, message, timeout = 12000) => {
  const limit = performance.now()+timeout;
  do {
    const found = await read();
    if (found) return found;
    await sleep(70);
  } while (performance.now()<limit);
  throw new Error(message);
};

async function fixture(label) {
  const dir = join(evidence, label);
  await mkdir(dir);
  await mkdir(join(dir,'temp'));
  const dataset = await createPerformanceFixture(dir,'fixture',100);
  const observer = join(dir,'observer.ps1');
  await writeFile(observer, visualObserverSource(), {flag:'wx'});
  return {descriptor:{root:evidence,dataset,observer}, env:environment(dir), before:protectedData(dataset), files:await runtimeFiles(dataset)};
}

function rectangle(text) {
  const [x,y,w,h] = text.split(',').map(Number);
  assert.ok([x,y,w,h].every(Number.isFinite));
  const [left,top,width,height] = frame.captureBounds;
  const l = Math.max(left,Math.ceil(x-frame.left)), t = Math.max(top,Math.ceil(y-frame.top));
  const r = Math.min(left+width,Math.floor(x+w-frame.left)), b = Math.min(top+height,Math.floor(y+h-frame.top));
  assert.ok(r-l>=5 && b-t>=5, 'Reference element is clipped out of the window.');
  return [l,t,r-l,b-t];
}

function clipText(box, maxWidth) {
  const [x,y,w,h] = box;
  return [x,y,Math.min(w,maxWidth),h];
}

function scopedRows(value) { return value == null ? [] : Array.isArray(value) ? value : [value]; }

async function buildReferences(seed) {
  const {descriptor,env} = seed;
  let app, visual;
  const refs = { controls:{}, states:{}, frame };
  try {
    app = await NativeUiaSession.launch({executable,dataDir:descriptor.dataset.dataDir,reportPath:join(evidence,'reference-driver.json'),sha256:executableDigest,accessibilityInput:true});
    visual = await VisualSession.attach(app.identity,descriptor,env,frame);
    await visual.call('prepareForeground');
    await visual.call('park');
    assert.deepEqual(visual.identity.captureBounds,frame.captureBounds);
    async function named(name, type, scope, selected) {
      return wait(async () => {
        const options = {name,...(scope ? {scope} : {})};
        const rows = scopedRows(await app.call('state',options))
          .filter(row => row.name===name && (!type || row.type===type) && !row.offscreen && (selected===undefined || row.selected===selected));
        assert.ok(rows.length<=1, 'Unexpected duplicate visible element '+name);
        return rows[0];
      }, 'Expected one visible '+name);
    }
    async function control(key,name,type='ControlType.Button',scope) {
      const box = rectangle((await named(name,type,scope)).bounds);
      const [x,y,w,h] = box;
      refs.controls[key] = {x:x+Math.floor(w/2),y:y+Math.floor(h/2)};
      return box;
    }
    async function capture(label, regions) {
      await sleep(210);
      const tiles = [];
      for (const [role,box] of Object.entries(regions)) {
        const file = join(evidence,label+'--'+role+'.png');
        const capture = await visual.call('save',{path:file,box});
        const sha256 = hash(await readFile(file));
        const check = await visual.call('match',{path:file,box,sha256});
        assert.ok(check.matched && check.differingBytes===0,label+' has unstable reference pixels for '+role);
        tiles.push({role,box,path:file,sha256,pixelSha256:capture.pixelSha256});
      }
      refs.states[label] = tiles;
      report.references[label] = tiles;
      await save();
    }
    async function shown(index) {
      const expected = index===null ? {value:'',count:20} : {value:searchText(index),count:1};
      return wait(async () => {
        const state=await app.call('searchObservation');
        if(state?.elementUnavailable)report.referenceStaleReads=(report.referenceStaleReads||0)+1;
        return state?.value===expected.value && state.count===expected.count && (index===null || state.targetFound);
      }, 'Verified library lookup did not settle: '+JSON.stringify(expected));
    }
    async function firstRow(index) {
      return clipText(rectangle((await named(title(index),'ControlType.Button',names.list)).bounds),160);
    }
    async function libraryBounds() {
      const [left,top,width,height] = rectangle((await named(names.list)).bounds);
      const result = [left,top-70,Math.min(330,width),56];
      assert(result[1] >= frame.captureBounds[1]);
      return { count:result, header:[left,top,Math.min(115,width),Math.min(26,height)], wheel:{x:left+20,y:top+5,up:true} };
    }
    const physical = key => visual.call('click',refs.controls[key]);
    const scrollToTop = async () => {
      await visual.call('scrollLibrary', refs.controls.resetScroll);
      await sleep(100);
    };
    await control('search',names.search,'ControlType.Edit');
    await control('filterOn','GitHub','ControlType.Button','来源筛选');
    await control('check','检查本地与 GitHub 变化');
    await shown(null);
    const initial = await libraryBounds();
    refs.controls.resetScroll = initial.wheel;
    await capture('all',{count:initial.count,header:initial.header});
    for (let index=0; index<66; index++) {
      const searchKey = 'search-control-'+index;
      const clearKey = 'clear-control-'+index;
      await control(searchKey,names.search,'ControlType.Edit');
      await physical(searchKey); await visual.call('text',{value:searchText(index)});
      await shown(index);
      await control(clearKey,'清空搜索');
      if (index===0) await control('openDocument',names.detail,'ControlType.Button',names.list);
      const current = await libraryBounds();
      await capture('search-'+String(index).padStart(4,'0'),{count:current.count,title:await firstRow(index)});
      await physical(clearKey); await shown(null);
      await scrollToTop();
      if (index===0) {
        await shown(null);
        const cleared=await libraryBounds();
        await capture('cleared',{count:cleared.count,header:cleared.header});
      }
    }
    await physical('filterOn');
    await wait(async()=>{
      const empty=await app.call('searchObservation');
      return empty?.count===0 && empty.value==='';
    },'GitHub filter did not clear the result table.');
    await control('filterOff','全部','ControlType.Button','来源筛选');
    const activeFilter=rectangle((await named('GitHub','ControlType.Button','来源筛选')).bounds);
    const emptyNotice = rectangle((await named('当前筛选无结果','ControlType.Text')).bounds);
    const clearFilter = rectangle((await named('清除筛选','ControlType.Button')).bounds);
    await capture('github',{emptyNotice,clearFilter,filter:activeFilter});
    await physical('filterOff');
    await shown(null);
    const unfiltered=await libraryBounds();
    await capture('unfiltered',{count:unfiltered.count,header:unfiltered.header});
    await physical('search-control-0'); await visual.call('text',{value:searchText(0)}); await shown(0);
    await physical('openDocument');
    await named(names.detail,'ControlType.TabItem',names.tabs,true);
    // The document can replace its controls during UIA enumeration. Only reread an expired element.
    let snapshot;
    for (let attempt=0; ; attempt++) {
      try { snapshot=await app.call('names'); break; }
      catch (error) {
        if (attempt>=2 || !String(error.message).includes('Native UIA names: Native UI Automation provider failed (COMException, -2147220991)')) throw error;
        console.log(JSON.stringify({phase:'names',expiredElementRetry:attempt+1}));
        await sleep(100);
      }
    }
    const workspaces = scopedRows(snapshot)
      .filter(v=>v.type==='ControlType.TabItem' && (v.name==='工作台' || v.name.startsWith('工作台 ')));
    assert.equal(workspaces.length,1);
    await control('home',workspaces[0].name,'ControlType.TabItem',names.tabs);
    const detail = await control('document',names.detail,'ControlType.TabItem',names.tabs);
    await control('close','关闭 '+names.detail);
    async function documentRegions() {
      await named(names.detail,'ControlType.TabItem',names.tabs,true);
      await named('说明','ControlType.TabItem','Skill 详情',true);
      return {text:clipText(rectangle((await named(names.paragraph,'ControlType.Text')).bounds),440),tab:detail};
    }
    await capture('document',await documentRegions());
    await physical('home'); await shown(0);
    await named(workspaces[0].name,'ControlType.TabItem',names.tabs,true);
    await capture('homeDocument',{count:(await libraryBounds()).count,title:await firstRow(0),tab:detail});
    await physical('document');
    await capture('documentTab',await documentRegions());
    await physical('close'); await shown(0);
    await named(workspaces[0].name,'ControlType.TabItem',names.tabs,true);
    assert.equal(scopedRows(await app.call('state',{name:'关闭 '+names.detail})).length,0);
    await control('clearAfterDocument','清空搜索');
    await capture('closed',{count:(await libraryBounds()).count,title:await firstRow(0),tabSlot:detail});
    await physical('clearAfterDocument');
    await shown(null);
    await scrollToTop();
    const clearedDetail=await libraryBounds();
    await capture('clearedDetail',{count:clearedDetail.count,header:clearedDetail.header});
    assert.deepEqual(Object.keys(refs.states).sort(),[...requiredStates,'cleared','unfiltered','clearedDetail'].sort());
    await visual.finish(); visual=null;
    const exit = await app.quit(); app=null;
    assert.ok(exit.driverReport.closedNormally && exit.code===0,'Reference application did not close.');
    assert.ok(isDeepStrictEqual(seed.before,protectedData(descriptor.dataset)));
    assert.deepEqual(await runtimeFiles(descriptor.dataset),seed.files);
    const sealed = json(refs);
    await writeFile(join(evidence,'references.json'),sealed,{flag:'wx'});
    report.referencesSha256=hash(sealed); report.referenceClosedNormally=true;
    await save();
    return refs;
  } catch (error) {
    if (visual) {
      const path = join(evidence,'calibration-failure.png');
      await visual.call('save',{path,box:frame.captureBounds}).catch(failure=>{report.referenceScreenshotError=failure.message;});
    }
    throw error;
  } finally {
    if (visual) await visual.finish().catch(error=>{report.referenceDriverCleanupError=error.message;});
    if (app) await app.quit().catch(error=>{report.referenceQuitError=error.message;});
  }
}

async function run(seed, refs) {
  const {descriptor,env}=seed;
  let child, closed, identity, visual, exit;
  try {
    child=spawn(executable,['--data-dir',descriptor.dataset.dataDir],{env,cwd:packageDir,stdio:'ignore'});
    closed=new Promise(resolve=>child.once('exit',(code,signal)=>{ exit={code,signal};resolve(exit); }));
    await once(child,'spawn');
    identity=await wait(async () => {
      try { return (await observe(descriptor,{pid:child.pid},env,'status')).identity; }
      catch (error) { if (exit || error.observationType!=='TimeoutException') throw error; return null; }
    },'Benchmark manager did not become ready.',45000);
    visual=await VisualSession.attach(identity,descriptor,env,frame);
    await visual.call('prepareForeground'); await visual.call('park');
    identity=visual.identity;
    assert.deepEqual(identity.captureBounds,frame.captureBounds);
    report.identity=identity;
    report.automationClientDuringMeasurement=false;
    const click=key=>visual.call('click',refs.controls[key]);
    async function settle(name) {
      let confirmed=0;
      return wait(async () => {
        const matches=[];
        for(const item of refs.states[name]) matches.push(await visual.call('match',item));
        report.lastVisibleState={name,matches};
        if(matches.every(v=>v.matched&&v.differingBytes===0)) confirmed++;
        else confirmed=0;
        return confirmed===2 ? matches : null;
      },'Actual visible state changed: '+name);
    }
    async function cycle(index) {
      const flows=[];
      let clearFrom;
      for (const [op,input] of cycleActions(index)) {
        report.lastOperation={cycleIndex:index,op,input};
        const start=performance.now();
        let expected;
        if (op==='search') {
          await click('search-control-'+input);
          await visual.call('text',{value:searchText(input)}); expected='search-'+String(input).padStart(4,'0');
          clearFrom='clear-control-'+input;
        } else if (op==='clear') {
          await click(clearFrom);
          await visual.call('scrollLibrary',refs.controls.resetScroll);
          expected=clearFrom==='clearAfterDocument'?'clearedDetail':'cleared';
        } else if (op==='filter') {
          await click(input?'filterOn':'filterOff'); expected=input?'github':'unfiltered';
        } else if (op==='document') {
          await click('openDocument'); expected='document';
        } else if (op==='tab') {
          await click(input?'home':'document'); expected=input?'homeDocument':'documentTab';
        } else {
          assert.equal(op,'close'); await click('close'); expected='closed'; clearFrom='clearAfterDocument';
        }
        const matches=await settle(expected);
        flows.push({op,input,expected,upperBoundMs:performance.now()-start,pixelDigests:matches.map(v=>v.pixelSha256)});
      }
      return {index,operations:flows};
    }
    const tasks=async ()=>(await observe(descriptor,identity,env,'tasks')).tasks;
    async function check() {
      const before=new Set((await tasks()).map(t=>t.id));
      await click('check');
      const found=await wait(async()=>{
        const list=(await tasks()).filter(t=>!before.has(t.id)&&t.action==='check_now');
        assert.ok(list.length<=1);
        return list[0]||false;
      },'Check click never received a real task.',20000);
      report.checks.push({id:found.id,initial:found.status});
      assert.equal(new Set(report.checks.map(s=>s.id)).size,report.checks.length);
    }
    async function sample(kind,elapsed) {
      const empty=await wait(async () => {
        const list=await tasks();
        return list.some(t=>['running','queued'].includes(t.status)) ? null : list;
      },'Active task prevented idle sampling.',60000);
      for (const record of report.checks) {
        const result=empty.find(task=>task.id===record.id);
        assert.equal(result?.status,'succeeded','Check failed before the idle observation.');
      }
      const raw=await observe(descriptor,identity,env,'sample');
      const after=await visual.call('identity');
      assert.equal(raw.lastInputTick,after.lastInputTick); assert.equal(raw.inputTickBefore,after.lastInputTick);
      const summary=idleObservation(raw,identity,cpus().length);
      report[kind].push({...summary,elapsedMs:elapsed(),raw});
      await save();
    }
    await settle('all');
    for(let i=0;i<policy.warmupCycles;i++) report.warmup.push(await cycle(i));
    await save();
    await sleep(120000);
    const begin=performance.now();
    for(let i=0;i<policy.idleCalibrationSamples;i++) {
      await sleep(Math.max(0,begin+i*policy.sampleIntervalMs-performance.now()));
      await sample('calibration',()=>performance.now()-begin);
      console.log(JSON.stringify({phase:'calibration',sample:i+1}));
    }
    report.bounds=freezeConvergenceBounds(report.calibration);
    await writeFile(join(evidence,'bounds-before-measurement.json'),json(report.bounds),{flag:'wx'});
    let start=performance.now();
    for(let i=0;i<=policy.stabilityDurationMs/policy.sampleIntervalMs;i++) {
      await sleep(Math.max(0,start+i*policy.sampleIntervalMs-performance.now()));
      if(i%2===0) await check();
      report.cycles.push(await cycle(i+policy.warmupCycles));
      await sample('samples',()=>{
        if(i===0){start=performance.now();return 0;}
        return performance.now()-start;
      });
      console.log(JSON.stringify({phase:'stability',sample:i+1,privateBytes:report.samples.at(-1).privateBytes}));
    }
    assert.equal(report.cycles.length,61); assert.equal(report.checks.length,31);
    report.verdict=stabilityVerdict(report.samples,report.bounds,report.warmup.length);
  } catch(error) {
    report.measurementError=String(error.stack||error);
    if(visual) {
      try { await visual.call('save',{path:join(evidence,'measurement-failure.png'),box:frame.captureBounds}); }
      catch(failure){ report.screenshotError=failure.message; }
    }
    throw error;
  } finally {
    if(visual) await visual.finish().catch(error=>{report.inputDriverCleanupError=error.message;});
    if(child&&!exit&&identity) {
      const spec=Buffer.from(json({...identity,executable})).toString('base64');
      const result=await exec('pwsh.exe',['-NoProfile','-NonInteractive','-File','scripts/qa-owned-quit.ps1',spec],{env,windowsHide:true,timeout:75000});
      report.quit=JSON.parse(result.stdout);
      await Promise.race([closed,sleep(8000)]);
    }
    report.normalExit=exit?.code===0 && report.quit?.closedNormally===true;
    report.runtimeProtected=isDeepStrictEqual(seed.before,protectedData(descriptor.dataset)) && isDeepStrictEqual(seed.files,await runtimeFiles(descriptor.dataset));
    await save();
    if(child&&!exit) child.unref();
  }
}

try {
  await save();
  const refs=await buildReferences(await fixture('reference'));
  console.log(JSON.stringify({phase:'sealed-references',sha256:report.referencesSha256,states:Object.keys(refs.states).length}));
  await run(await fixture('measurement'),refs);
  assert.deepEqual(await digestList(),report.scriptDigests);
  assert.ok(report.normalExit && report.runtimeProtected && !report.inputDriverCleanupError);
  report.status=report.verdict.status;
  if (report.status!=='passed') process.exitCode=1;
} catch (error) {
  report.status='incomplete';
  report.error=String(error.stack||error);
  process.exitCode=1;
} finally {
  await save();
  console.log(JSON.stringify({status:report.status,refs:Object.keys(report.references).length,samples:report.samples.length,checks:report.checks.length,error:report.error}));
}
