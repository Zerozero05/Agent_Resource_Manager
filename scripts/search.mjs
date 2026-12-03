import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {createHash} from 'node:crypto';
import {createPerformanceFixture} from './performance-fixture.mjs';
import {VisualSession,environment,visualObserverSource,protectedData,runtimeFiles} from './qa-visual-core.mjs';
import {NativeUiaSession} from './native-uia-client.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex'),json=v=>JSON.stringify(v,null,2),sleep=ms=>new Promise(f=>setTimeout(f,ms));
const root='D:/03_github_projects/Agent_Management/Agent_Resource_Manager/validation/manager-data',pkg=join(process.env.RUNNER_TEMP,'arm-native-performance'),exe=join(pkg,'agent-resource-manager.exe'),source=process.env.CANDIDATE_SOURCE,digest=process.env.CANDIDATE_SHA256;
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');assert.equal(process.env.RUNNER_OS,'Windows');assert.equal(process.env.GITHUB_REPOSITORY,'Zerozero05/Agent_Resource_Manager');assert.equal(source,'74d07185ddffd75e35706038bef8ed9fa42b22be');assert.equal(sha(await readFile(exe)),digest);
const expected=JSON.parse(await readFile('scripts/qa-input/manifest.json','utf8')),frame=expected.frame,bounds=frame.captureBounds;
const mode='reference',dir=join(root,'native-visual-search-'+mode);
await mkdir(dir);await mkdir(join(dir,'temp'));
const ds=await createPerformanceFixture(dir,'fixture',100),descr={root:dir,dataset:ds,observer:join(dir,'observer.ps1')};await writeFile(descr.observer,visualObserverSource(),{flag:'wx'});
const env=environment(dir),baseline=protectedData(ds),files0=await runtimeFiles(ds);
const report={mode,source,executableSha256:digest,phases:[],steps:[],stages:{},captures:[],controls:{},recoveryWheelBeforePrimaryReceipt:false,startedAt:new Date().toISOString()};
const reportFile=join(dir,'receipt.json'),save=()=>writeFile(reportFile,json(report));
let visual,app,identity,stage='launch';
async function snapshot(name){
 const file='window-'+name+'.png',path=join(dir,file);const owned=await visual.call('identity');
 assert.equal(owned.windowHandle,identity.windowHandle);assert.deepEqual(owned.captureBounds,bounds);
 const v=await visual.call('save',{path,box:bounds});report.captures.push({name,file,identity:owned,pixelSha256:v.pixelSha256});await save();return path;
}
function bbox(txt){const [x,y,w,h]=txt.split(',').map(Number);assert.ok([x,y,w,h].every(Number.isFinite));
 const l=Math.floor(x-frame.left),t=Math.floor(y-frame.top);return [l,t,Math.ceil(x-frame.left+w)-l,Math.ceil(y-frame.top+h)-t];}
async function until(fn,msg){const end=performance.now()+12000;let last;while(performance.now()<end){last=await fn();if(last)return last;await sleep(90);}throw Error(msg);}
// The native PowerShell responder emits null, a single record or an array depending on cardinality.
function nativeRows(value) {
 const rows=value==null?[]:Array.isArray(value)?value:[value];
 for(const r of rows)assert.ok(r && typeof r.name==='string' && typeof r.type==='string','Unexpected native element record.');
 return rows;
}
async function element(name,type){return until(async()=>{const l=nativeRows(await app.call('state',{name})).filter(v=>v.name===name&&v.type===type&&v.enabled===true&&v.offscreen===false);
 assert.ok(l.length<=1,'Duplicate control: '+name);if(l.length){assert.equal(typeof l[0].hasKeyboardFocus,'boolean');assert.equal(typeof l[0].bounds,'string');}return l[0];},'Visible reference element missing '+name);}
function target(e,name){const b=bbox(e.bounds);return {x:b[0]+Math.floor(b[2]/2),y:b[1]+Math.floor(b[3]/2),box:b,sourceName:name};}
async function semantics(q){
 return until(async()=>{
   const edit=await element('搜索 Skill','ControlType.Edit');
   const observed=await app.call('searchObservation');
   const wanted=q?'perf-skill-'+q:'';
   report.lastSearchObservation={...observed,focused:edit.hasKeyboardFocus};await save();
   if(observed.value!==wanted||observed.count!==(q?1:20)||q&&!observed.targetFound)return false;
   return {editBox:bbox(edit.bounds),focused:edit.hasKeyboardFocus,value:observed.value,rowCount:observed.count,targetFound:observed.targetFound};
 },'Reference query and scoped table rows did not match.');
}

async function recordStage(key,query) {
 const measured=await semantics(query);
 report.stages[key]={...measured};
 await snapshot(key);
 return measured;
}
async function click(k){const receipt=await visual.call('click',report.controls[k]);report.steps.push({op:'click',k,receipt});await save();}
async function type(q){const receipt=await visual.call('text',{value:'perf-skill-'+q});report.steps.push({op:'type',q,receipt});await save();}
try {
 app=await NativeUiaSession.launch({executable:exe,dataDir:ds.dataDir,reportPath:join(dir,'reference-driver.json'),sha256:digest,accessibilityInput:true});
 identity=app.identity;
 visual=await VisualSession.attach(identity,descr,env,frame);
 await visual.call('prepareForeground');
 await visual.call('park');
 identity=visual.identity;report.identity=identity;assert.deepEqual(identity.captureBounds,bounds);await save();
 stage='initial';report.controls.search=target(await element('搜索 Skill','ControlType.Edit'),'搜索 Skill');await recordStage('initial',null);
 await click('search');await type('0000');
 stage='first-search';await recordStage('first-search','0000');
 report.controls.clear=target(await element('清空搜索','ControlType.Button'),'清空搜索');
 await click('clear');stage='cleared';assert.ok((await recordStage('cleared',null)).focused,'Focus did not return to the input after clicking clear.');
 // No new click, accessibility focus request or wheel input precedes the next query.
 await type('0001');stage='retyped';assert.ok((await recordStage('retyped','0001')).focused);
 await click('clear');stage='cleared-again';assert.ok((await recordStage('cleared-again',null)).focused);
 const initial=report.stages.initial.editBox;
 for(const observed of Object.values(report.stages))assert.deepEqual([observed.editBox[0],observed.editBox[1],observed.editBox[3]],[initial[0],initial[1],initial[3]]);
 report.primaryPassed=true;
}catch(error) {
 report.failedAt=stage;report.error=String(error.stack||error);process.exitCode=1;
 if(visual)try{await snapshot('failure');}catch(failure){report.captureError=failure.message;}
} finally {
 if(visual)try{await visual.finish();}catch(error){report.driverError=error.message;process.exitCode=1;}
 if(app)try{const result=await app.quit();assert.ok(result.driverReport.closedNormally);report.exitCode=result.code;report.normalExit=result.driverReport.closedNormally;}catch(error){report.closeError=error.message;process.exitCode=1;}
 report.protected=isDeepStrictEqual(baseline,protectedData(ds));
 report.filesPreserved=JSON.stringify(await runtimeFiles(ds))===JSON.stringify(files0);
 if(!report.protected||!report.filesPreserved||report.exitCode!==0)process.exitCode=1;
 await save();
 console.log(json({stage,primary:report.primaryPassed,error:report.error,close:report.closeError}));
}
