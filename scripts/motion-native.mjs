import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual, promisify } from 'node:util';
import { createPerformanceFixture } from './performance-fixture.mjs';
import { NativeUiaSession } from './native-uia-client.mjs';
import { VisualSession, environment, protectedData, runtimeFiles } from './qa-visual-core.mjs';

const base='D:/03_github_projects/Agent_Management/Agent_Resource_Manager/validation/manager-data';
const root=join(base,'native-visual-motion-e1518d5');
const executable=join(process.env.RUNNER_TEMP,'arm-native-performance','agent-resource-manager.exe');
const build=JSON.parse(await readFile(join(dirname(executable),'BUILD_INFO.native-validation.json'),'utf8'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(process.env.RUNNER_OS,'Windows');
assert.equal(process.env.GITHUB_REPOSITORY,'Zerozero05/Agent_Resource_Manager');
assert.equal(process.env.GITHUB_REF_NAME,'codex/qa-native-palette-motion-e1518d5-dxgi-20261204');
assert.equal(build.sourceCommit,process.env.PRODUCT_SOURCE);
assert.equal(build.workflowCommit,process.env.CANDIDATE_BUILD_COMMIT);
assert.equal(String(build.workflowRunId),process.env.CANDIDATE_BUILD_RUN);
assert.equal(build.buildMode,'release');
assert.equal(build.executableSha256,process.env.CANDIDATE_SHA256);
assert.equal(build.executableSha256,hash(await readFile(executable)));
const frame=JSON.parse(await readFile('scripts/qa-input/manifest.json','utf8')).frame;
const run=promisify(execFile);
const preference=async mode=>JSON.parse((await run('pwsh.exe',['-NoProfile','-NonInteractive','-File','scripts/motion-os.ps1',mode],
  {windowsHide:true,timeout:20000})).stdout);
const cases=[{id:'system-enabled',choice:'system',enabled:true,animation:true},
  {id:'system-reduced',choice:'system',enabled:false,animation:false},
  {id:'light-with-reduction',choice:'light',enabled:false,animation:true},
  {id:'off-with-system-enabled',choice:'none',enabled:true,animation:false}];
const report={productSource:build.sourceCommit,buildWorkflowCommit:build.workflowCommit,workflowCommit:process.env.GITHUB_SHA,
  executableSha256:build.executableSha256,machine:{image:process.env.ImageOS,version:process.env.ImageVersion},
  scope:'Four native motion combinations with the exact release-mode Windows executable, guarded physical input and physical output pixels via Desktop Duplication.',
  captureBackendSha256: process.env.ARM_MOTION_CAPTURE_SHA256,
  cases:[]};
assert(typeof await mkdir(base,{recursive:true})==='string','A fresh hosted validation base is required.');
await mkdir(root);
const save=()=>writeFile(join(root,'motion-results.json'),JSON.stringify(report,null,2)+'\n');
await save();

async function waitFor(read,message){
  const limit=performance.now()+12000;
  do {
    const value=await read();
    if(value)return value;
    await sleep(60);
  }while(performance.now()<limit);
  throw new Error(message);
}
const rows=value=>value==null?[]:Array.isArray(value)?value:[value];
const observeName=async(app,name)=>rows(await app.call('state',{name})).filter(x=>x.name===name&&!x.offscreen);
const navButton='打开快捷入口', heading='快捷入口', field='搜索资源、动作、能力或设置';
function rectangle(text){
  const result=String(text).split(',').map(Number);
  assert(result.length===4&&result.every(Number.isFinite),text);
  return result;
}
async function paletteState(app){
  const titles=(await observeName(app,heading)).filter(x=>x.type==='ControlType.Text');
  const fields=(await observeName(app,field)).filter(x=>x.enabled&&['ControlType.Edit','ControlType.ComboBox'].includes(x.type));
  return {title:titles[0],input:fields[0]};
}
const png=(id,label)=>join(root,id+'-'+label+'.png');
function cropFor(identity,title){
  const [left,top,width,height]=identity.captureBounds;
  const [x,y,w,h]=rectangle(title.bounds);
  const box=[Math.floor(x)-identity.left-6,Math.floor(y)-identity.top-6,Math.min(240,Math.ceil(w)+12),Math.min(58,Math.ceil(h)+12)];
  assert(box[0]>=left&&box[1]>=top&&box[0]+box[2]<=left+width&&box[1]+box[3]<=top+height&&box[2]>=24&&box[3]>=17);
  return box;
}
function analyze(test,sample,closed,open,interrupt){
  assert(sample.frames.length>=12&&sample.frames.some(f=>f.actualNewFrame),'Insufficient observations of the real native desktop.');
  assert.notEqual(closed,open,'Actual dialogue pixels must differ from the closed state.');
  assert.equal(sample.frames[0].pixelSha256,closed,'The trace did not begin in the calibrated closed state.');
  const settled=interrupt?closed:open;
  assert(sample.frames.slice(-3).every(x=>x.pixelSha256===settled),'The physical screen did not return to the expected settled state.');
  const visible=sample.frames.findIndex(f=>f.pixelSha256!==closed);
  assert(visible>0&&sample.frames[visible].startMs>=0,'No native result was presented after the guarded Ctrl+K.');
  const first=sample.frames[visible];
  const endIndex=interrupt?sample.frames.findIndex((f,i)=>i>visible&&f.startMs>=sample.interruptInputMs&&f.pixelSha256===closed):
    sample.frames.findIndex((f,i)=>i>=visible&&f.pixelSha256===open);
  assert(endIndex>=visible);
  const bounded=sample.frames.slice(visible-1,Math.min(endIndex+2,sample.frames.length));
  const gaps=bounded.slice(1).map((f,i)=>f.startMs-bounded[i].endMs);
  const captureGaps=bounded.slice(1).map((f,i)=>f.startMs-bounded[i].startMs);
  const copiedGaps=bounded.slice(1).map((f,i)=>f.copyStartMs-bounded[i].copyStartMs);
  const largestGap=Math.max(...captureGaps);
  const largestCopyGap=Math.max(...copiedGaps);
  assert(gaps.every(g=>g>=0)&&copiedGaps.every(g=>g>0),'Physical sample timestamps are inconsistent.');
  const cadencePassed=largestGap<=32&&largestCopyGap<=32;
  const intermediate=[...new Set(sample.frames.map(f=>f.pixelSha256))].filter(h=>h!==closed&&h!==open);
  if(interrupt){
    assert(first.endMs<sample.interruptInputMs&&sample.interruptInputMs<=112,'Escape must arrive after the first live frame and before the light transition ends.');
    assert(intermediate.length>=1&&sample.frames[endIndex].endMs-sample.interruptInputMs<160);
  }else if(test.animation){
    assert(intermediate.length>=2,'No two different native intermediate frames were captured.');
    assert(endIndex>visible);
  }else{
    assert.equal(visible,endIndex,'The first visible physical frame must already match the settled palette.');
    assert.equal(intermediate.length,0,'A reduced-motion case contained unexpected native intermediate pixels.');
  }
  return {firstVisibleByMs:first.endMs,stableEndpointByMs:sample.frames[endIndex].endMs,measuredFrames:sample.frames.length,
    intermediate:intermediate.length,largestGapMs:largestGap,largestCopyGapMs:largestCopyGap,cadencePassed,
    interruptInputMs:interrupt?sample.interruptInputMs:null};
}
async function scenario(test){
  const row={...test,status:'incomplete'};
  report.cases.push(row);
  const folder=join(root,test.id);
  await mkdir(folder);
  await mkdir(join(folder,'temp'));
  const env=environment(folder);
  row.os=await preference(test.enabled?'on':'off');
  assert.equal(row.os.enabled,test.enabled);
  const dataset=await createPerformanceFixture(folder,'fixture',100);
  const connection=new DatabaseSync(dataset.dbPath);
  try{
    const state=JSON.parse(connection.prepare('SELECT payload FROM app_state WHERE id=1').get().payload);
    state.settings.uiMotion=test.choice;
    connection.prepare('UPDATE app_state SET payload=? WHERE id=1').run(JSON.stringify(state));
  }finally{connection.close();}
  dataset.settings.uiMotion=test.choice;
  dataset.databaseBytes=(await stat(dataset.dbPath)).size;
  dataset.dataFingerprint=hash(JSON.stringify({skillCount:dataset.skillCount,toolCount:dataset.toolCount,template:'static-skill-v1',settings:dataset.settings}));
  await writeFile(join(dataset.root,'dataset.json'),JSON.stringify(dataset,null,2)+'\n');
  const baseline=protectedData(dataset),files=await runtimeFiles(dataset);
  let native,visual;
  try{
    native=await NativeUiaSession.launch({executable,dataDir:dataset.dataDir,reportPath:join(root,test.id+'-driver.json'),
      sha256:build.executableSha256,accessibilityInput:true,keyboardInput:true});
    visual=await VisualSession.attach(native.identity,{root,dataset},env,frame);
    await visual.call('prepareForeground');
    await visual.call('park');
    row.identity=visual.identity;
    await waitFor(async()=> (await observeName(native,navButton)).some(x=>x.enabled),'The native shortcut entry was not ready.');
    await visual.call('paletteKey',{open:true});
    await waitFor(async()=>{
      const p=await paletteState(native);
      return p.title&&p.input?p:null;
    },'Native Ctrl+K did not present the exact dialogue and input control.');
    await sleep(220);
    const ready=await paletteState(native);
    assert(ready.title&&ready.input);
    row.dialogue={title:ready.title,input:ready.input};
    try {
      const keyboard=await native.call('keyboardField',{name:field});
      row.dialogue.keyboard=keyboard;
      row.dialogue.focusOwned=keyboard.keyboardFocusOwned===true;
    }catch(error){row.dialogue.focusError=String(error.message||error);}
    const crop=cropFor(visual.identity,ready.title);
    row.open=await visual.call('save',{path:png(test.id,'open'),box:visual.identity.captureBounds});
    row.openReference=await visual.call('save',{path:png(test.id,'open-crop'),box:crop});
    await visual.call('paletteKey',{open:false});
    await waitFor(async()=>!(await paletteState(native)).input,'The warm-up palette did not close.');
    row.closed=await visual.call('save',{path:png(test.id,'closed'),box:visual.identity.captureBounds});
    row.closedReference=await visual.call('save',{path:png(test.id,'closed-crop'),box:crop});
    for(const interrupt of test.id==='light-with-reduction'?[false,true]:[false]){
      const target=interrupt?'escape':'enter';
      row[target]=await visual.call('motionFrames',{label:test.id+'-'+target,box:crop,interruptAfterMs:interrupt?78:0});
      await save();
      try {
        row[target].result=analyze(test,row[target],row.closedReference.pixelSha256,row.openReference.pixelSha256,interrupt);
      }catch(error){row[target].analysisError=String(error.message||error);}
      if(!interrupt) {
        const present=await paletteState(native);
        assert(present.title&&present.input&&present.input.enabled,'The painted palette no longer exposed an enabled input.');
        await visual.call('paletteKey',{open:false});
      }
      await waitFor(async()=>!(await paletteState(native)).input,'The native palette failed to close.');
      await save();
    }
    const needed=test.id==='light-with-reduction'?[row.enter,row.escape]:[row.enter];
    const incomplete=needed.find(sample=>!sample.result?.cadencePassed);
    if(incomplete)
      row.error=incomplete.analysisError||'A physical frame interval exceeded 32 milliseconds during the transition.';
    else row.status='passed';
  }catch(error){row.error=String(error.stack||error);}
  finally{
    if(visual)await visual.finish().catch(error=>{row.captureCloseError=error.message;});
    if(native){
      try{row.normalExit=(await native.quit()).driverReport?.closedNormally===true;}
      catch(error){row.quitError=error.message;}
    }
    row.protected=isDeepStrictEqual(baseline,protectedData(dataset))&&isDeepStrictEqual(files,await runtimeFiles(dataset));
    if(!row.normalExit||!row.protected||row.captureCloseError)row.status='incomplete';
    await save();
  }
  assert(row.normalExit&&row.protected,'Stop after an unverified exit or test data change.');
}

report.original=await preference('read');
await save();
try{
  for(const test of cases)await scenario(test);
  report.status=report.cases.every(c=>c.status==='passed')?'passed':'incomplete';
}catch(error){report.status='incomplete';report.error=String(error.stack||error);}
finally{
  try{report.restored=await preference(report.original.enabled?'on':'off');}
  catch(error){report.restorationError=String(error);report.status='incomplete';}
  if(report.restored?.enabled!==report.original.enabled)report.status='incomplete';
  await save();
  console.log(JSON.stringify({status:report.status,source:report.productSource,sha256:report.executableSha256,restored:report.restored,
    cases:report.cases.map(c=>({id:c.id,status:c.status,os:c.os,dialogueFocus:c.dialogue?.focusOwned,pixels:c.enter?.result,
      interrupt:c.escape?.result,enterAnalysis:c.enter?.analysisError,escapeAnalysis:c.escape?.analysisError,normalExit:c.normalExit,protected:c.protected,error:c.error?.split('\n')[0],quitError:c.quitError})),
    error:report.error?.split('\n')[0]}));
}
process.exitCode=report.status==='passed'?0:1;
