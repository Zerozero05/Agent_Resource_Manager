import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {promisify,isDeepStrictEqual} from 'node:util';
import {join,dirname,basename,resolve} from 'node:path';
import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises';
import {cpus} from 'node:os';
import {createHash} from 'node:crypto';
import {createPerformanceFixture} from './performance-fixture.mjs';
import {idleObservation} from './diagnose-native-idle-memory.mjs';
import {VisualSession,observe,environment,visualObserverSource,protectedData,runtimeFiles} from './qa-visual-core.mjs';
const sleep=ms=>new Promise(done=>setTimeout(done,Math.max(0,ms)));
const exec=promisify(execFile);
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(process.env.GITHUB_REPOSITORY,'Zerozero05/Agent_Resource_Manager');
assert.equal(process.platform,'win32');
const arm=process.argv[2], order=['plain-first','uia-first','uia-second','plain-second'];assert.ok(order.includes(arm));
const inactive=arm.startsWith('plain');
const exe=join(process.env.RUNNER_TEMP,'arm-native-performance','agent-resource-manager.exe');
const source='88a60d55cfb2dcbe7c148b0821faee251eecae74',sha='26e40cde8da020a07c1c60d542f6b500f3f3627ed9d39109566e88a2016962d3';
const hash=b=>createHash('sha256').update(b).digest('hex');
assert.equal(hash(await readFile(exe)),sha);
const info=JSON.parse(await readFile(join(dirname(exe),'BUILD_INFO.native-validation.json'),'utf8'));assert.equal(info.sourceCommit,source);assert.equal(info.buildMode,'release');
const base=resolve('D:/03_github_projects/Agent_Management/Agent_Resource_Manager/validation/manager-data');
const root=join(base,'native-visual-dynamic-pair-'+arm);await mkdir(root);await mkdir(join(root,'temp'));
const output=join(root,'measurements.json'), env=environment(root);
const ds=await createPerformanceFixture(root,'fixture',100), descriptor={root,dataset:ds,observer:join(root,'memory-observer.ps1')};
await writeFile(descriptor.observer,visualObserverSource(),{flag:'wx'});
const semantic0=protectedData(ds),files0=await runtimeFiles(ds);
const fixture=JSON.parse(await readFile('scripts/qa-input/manifest.json','utf8'));
for(const set of Object.values(fixture.states))for(const roi of set){
  roi.path=join(root,basename(roi.path));await copyFile(join('scripts/qa-input',basename(roi.path)),roi.path);
  assert.equal(hash(await readFile(roi.path)),roi.sha256);
}
const report={source,sha,arm,order:order.indexOf(arm),machine:process.env.COMPUTERNAME,refSource:fixture.source,steps:[],readbacks:[],samples:[],warmup:3,cycles:16,cyclePeriodMs:7500,blockPeriodMs:27500,status:'started'};
const save=()=>writeFile(output,JSON.stringify(report,null,2));
let child,closed,exit,identity,visual,counter,cLines,cExit,cSpec;
function encode(x){return Buffer.from(JSON.stringify(x)).toString('base64');}
async function counterRead(action){
  if(action!=='ready')counter.stdin.write(action+'\n');
  let timer;try{const {value,done}=await Promise.race([cLines.next(),new Promise((_,reject)=>timer=setTimeout(()=>reject(new Error('Reader reply timeout: '+action)),10000))]);
    assert.ok(!done,'Reader stopped: '+action);const reply=JSON.parse(value);assert.equal(reply.action,action);
    if(action.startsWith('state ')){assert.equal(reply.receipt.reads,inactive?0:4);assert.equal(reply.actualAssembly,!inactive);}
    if(inactive)assert.equal(reply.actualAssembly,false);
    report.readbacks.push(reply);return reply;
  }finally{clearTimeout(timer);}
}
async function layout(label){
 if(!report.windowCaptures)report.windowCaptures=[];
 const id=await visual.call('identity');const box=fixture.frame.captureBounds;assert.deepEqual(id.captureBounds,box);
 const file='window-'+label+'.png';const grab=await visual.call('save',{path:join(root,file),box});
 report.windowCaptures.push({label,file,box,identity:id,saved:grab,clickTargets:fixture.controls});await save();
}
async function state(name){
  const rois=fixture.states[name],deadline=performance.now()+10000;
  let rounds=0,last=[];while(performance.now()<deadline){
    last=[];for(const roi of rois)last.push(await visual.call('match',roi));
    if(last.every(x=>x.matched)){if(++rounds===2)return last;}else rounds=0;
    await sleep(50);
  }
  for(let i=0;i<rois.length;i++)await visual.call('save',{path:join(root,'mismatch-'+name+'-'+i+'.png'),box:rois[i].box}).catch(()=>{});
  throw Error('Frozen visible result mismatch at '+name+': '+JSON.stringify(last));
}
async function snap(label){
  const started=performance.now(),raw=await observe(descriptor,identity,env,'sample');
  const current=await visual.call('identity');assert.equal(raw.inputTickBefore,current.lastInputTick);assert.equal(raw.lastInputTick,current.lastInputTick);
  const s=idleObservation(raw,identity,cpus().length);report.samples.push({...s,label,time:performance.now(),measurementBegan:started});await save();
}
async function action(i,query){
  const n='000'+(i%2); const audit=!query && i===0; report.stage={phase:query?'measurement':'warmup',i,n,at:'before-search'};
  await visual.call('click',fixture.controls.search);await visual.call('text',{value:'perf-skill-'+n});
  const searched=await state(n);if(query)await counterRead('state '+n); if(audit)await layout('filtered-before-clear'); report.stage.at='clear';
  const clearHit=await visual.call('click',fixture.controls.clear); if(audit){report.clearHit=clearHit; await sleep(450); await layout('cleared-before-scroll');} report.stage.at='normalize-list-scroll'; const scroll=await visual.call('scrollLibrary',{...fixture.controls.search,up:true}); assert.equal(scroll.scrolledUp,true);
  report.stage.at='check-cleared';const cleared=await state('all');if(query)await counterRead('state all');if(audit)await layout('cleared-after-scroll');
  report.steps.push({i,query,n,searched,cleared,finished:performance.now()});
}
try {
 await save();
 child=spawn(exe,['--data-dir',ds.dataDir],{env,cwd:dirname(exe),stdio:'ignore'});
 closed=new Promise(done=>child.once('exit',(code,signal)=>{exit={code,signal};done(exit)}));await once(child,'spawn');
 for(let until=performance.now()+45000;performance.now()<until&&!identity;){try{identity=(await observe(descriptor,{pid:child.pid},env,'status')).identity;}catch(e){if(exit||e.observationType!=='TimeoutException')throw e;await sleep(120);}}
 assert.ok(identity);visual=await VisualSession.attach(identity,descriptor,env,fixture.frame);
 await visual.call('prepareForeground');report.identity=visual.identity;cSpec={...visual.identity,executable:exe,lifetimeCondition:inactive?'reader-idle':'reader-clear'};
 assert.deepEqual(visual.identity.captureBounds,fixture.frame.captureBounds);await visual.call('park');await state('all');await layout('initial');
 for(let i=0;i<3;i++)await action(i,false);
 await snap('before-reader');report.stage={at:'reader-start'};await save();
 counter=spawn(join(process.env.RUNNER_TEMP,'arm-reader-tool','counter.exe'),[encode(cSpec)],{env,windowsHide:true,stdio:['pipe','pipe','inherit']});
 cExit=new Promise(done=>counter.once('exit',(code,signal)=>done({code,signal})));
 cLines=createInterface({input:counter.stdout})[Symbol.asyncIterator]();
 await counterRead('ready');await counterRead('begin');await snap('baseline');
 const start=performance.now();
 for(let block=0;block<8;block++){
   const begin=start+block*report.blockPeriodMs;
   for(let k=0;k<2;k++){
     const scheduled=begin+k*report.cyclePeriodMs;
     await sleep(scheduled-performance.now());assert.ok(performance.now()-scheduled<2800,'Navigation cadence was missed.');
     await action(2*block+k,true);
   }
   const target=begin+18500;await sleep(target-performance.now());assert.ok(performance.now()-target<2800,'Matched sample deadline was missed.');
   await snap('after-'+(2*block+2));
 }
 report.stage={at:'reader-exit'};await counterRead('exit');counter.stdin.end();assert.equal((await cExit).code,0);counter=null;
 await sleep(2500);await snap('reader-exited');
 report.status='collected';
} catch(e){report.error=e.stack;process.exitCode=1;}finally{
 if(counter){counter.stdin.end();await cExit;}
 if(visual){try{await layout(report.error?'failure':'before-normal-quit');}catch(e){report.captureError=e.message;}}
 if(visual){await visual.finish().catch(e=>{report.driverError=e.message;process.exitCode=1;});}
 if(child&&!exit){try{
   const check={...identity,executable:exe,...(cSpec?{windowHandle:cSpec.windowHandle}:{})};
   const closeResult=await exec('pwsh.exe',['-NoProfile','-NonInteractive','-File','scripts/qa-owned-quit.ps1',encode(check)],{env,timeout:90000,windowsHide:true});report.quitReceipt=JSON.parse(closeResult.stdout.trim());
   await Promise.race([closed,sleep(10000)]);assert.equal(exit?.code,0);
 }catch(e){report.quitError=e.message;report.quitEvidence=e.stdout||e.stderr;child.unref();process.exitCode=1;}}
 report.exit=exit;report.protected=isDeepStrictEqual(protectedData(ds),semantic0);
 report.filesPreserved=JSON.stringify(await runtimeFiles(ds))===JSON.stringify(files0);
 if(!report.protected||!report.filesPreserved||exit?.code!==0)process.exitCode=1;
 await save();console.log(JSON.stringify({status:report.status,arm,steps:report.steps.length,samples:report.samples.length,error:report.error,quit:report.quitError}));
}
