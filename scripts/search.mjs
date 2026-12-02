import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {once} from 'node:events';
import {join,basename,dirname} from 'node:path';
import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises';
import {promisify,isDeepStrictEqual} from 'node:util';
import {createHash} from 'node:crypto';
import {createPerformanceFixture} from './performance-fixture.mjs';
import {VisualSession,observe,environment,visualObserverSource,protectedData,runtimeFiles} from './qa-visual-core.mjs';
import {NativeUiaSession} from './native-uia-client.mjs';
import {extendNavigation} from './extra.mjs';
const exec=promisify(execFile),sha=b=>createHash('sha256').update(b).digest('hex'),json=v=>JSON.stringify(v,null,2),sleep=ms=>new Promise(f=>setTimeout(f,ms));
const root='D:/03_github_projects/Agent_Management/Agent_Resource_Manager/validation/manager-data',pkg=join(process.env.RUNNER_TEMP,'arm-native-performance'),exe=join(pkg,'agent-resource-manager.exe'),source=process.env.CANDIDATE_SOURCE,digest=process.env.CANDIDATE_SHA256;
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');assert.equal(process.env.RUNNER_OS,'Windows');assert.equal(process.env.GITHUB_REPOSITORY,'Zerozero05/Agent_Resource_Manager');assert.equal(source,'74d07185ddffd75e35706038bef8ed9fa42b22be');assert.equal(sha(await readFile(exe)),digest);
const expected=JSON.parse(await readFile('scripts/qa-input/manifest.json','utf8')),frame=expected.frame,bounds=frame.captureBounds;
const mode=process.argv[2];assert.ok(['reference','ordinary'].includes(mode));
const dir=join(root,'native-visual-search-'+mode),refDir=join(root,'native-visual-search-reference');
await mkdir(dir);await mkdir(join(dir,'temp'));
const ds=await createPerformanceFixture(dir,'fixture',100),descr={root:dir,dataset:ds,observer:join(dir,'observer.ps1')};await writeFile(descr.observer,visualObserverSource(),{flag:'wx'});
const env=environment(dir),baseline=protectedData(ds),files0=await runtimeFiles(ds);
const report={mode,source,executableSha256:digest,phases:[],steps:[],stages:{},captures:[],controls:{},recoveryWheelBeforePrimaryReceipt:false,startedAt:new Date().toISOString()};
const reportFile=join(dir,'receipt.json'),save=()=>writeFile(reportFile,json(report));
let visual,app,identity,child,closed,exit,stage='launch',activeRef;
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
 return until(async()=>{const edit=await element('搜索 Skill','ControlType.Edit'),id=await app.call('windowIdentity');const titles=nativeRows(await app.call('names')).filter(v=>v.type==='ControlType.Button'&&/^Perf Skill [0-9]{4}$/.test(v.name)).map(v=>v.name);
 if(id.searchValue!==(q?'perf-skill-'+q:'')||titles.length!==(q?1:20)||q&&titles[0]!=='Perf Skill '+q)return false;
 return {editBox:bbox(edit.bounds),focused:edit.hasKeyboardFocus&&id.focusedName==='搜索 Skill',value:id.searchValue,titles};},'Reference semantic data never became ready.');
}
async function locate(screen,tile,guess,width){
 const x=guess-bounds[0];const run=await exec(join(process.env.RUNNER_TEMP,'search-locate.exe'),[screen,tile,String(Math.max(150,x-width)),String(x+width),'135',String(bounds[3])],{env,windowsHide:true});
 const hits=JSON.parse(run.stdout.trim());assert.equal(hits.length,1,'A reviewed visible glyph must have one exact match: '+basename(tile)+' hits='+JSON.stringify(hits));
 return [hits[0][0]+bounds[0],hits[0][1]+bounds[1]];
}
async function reference(key,q){
 const sem=await semantics(q);await sleep(270);
 const screen=await snapshot(key),items=[];
 for(const template of expected.states[q||'all']){
   const filename='known-'+template.path,path=join(dir,filename);const bytes=await readFile(join('scripts/qa-input',template.path));assert.equal(sha(bytes),template.sha256);await writeFile(path,bytes);
   const [x,y]=await locate(screen,path,template.box[0],80);const b=[x,y,template.box[2],template.box[3]];
   items.push({role:template.role,file:filename,sha256:template.sha256,box:b});
 }
 // Pin the adjacent search glyph; actual query text and focus are checked independently.
 const [x,y,,h]=sem.editBox;const anchorBox=[x-30,y+Math.floor((h-26)/2),26,26],af='anchor-'+key+'.png',ap=join(dir,af);
 await visual.call('save',{path:ap,box:anchorBox});assert.deepEqual(await locate(screen,ap,anchorBox[0],16),anchorBox.slice(0,2));
 items.push({role:'search-text-anchor',file:af,sha256:sha(await readFile(ap)),box:anchorBox});
 for(const t of items){const v=await visual.call('match',{path:join(dir,t.file),box:t.box,sha256:t.sha256});assert.ok(v.matched&&v.differingBytes===0);}
 report.stages[key]={sem,items};await save();return sem;
}
async function state(key){const items=activeRef.stages[key].items;let rounds=0,last=[];
 await until(async()=>{last=[];for(const t of items)last.push(await visual.call('match',{path:join(dir,t.file),box:t.box,sha256:t.sha256}));if(last.every(v=>v.matched&&v.differingBytes===0))rounds++;else rounds=0;return rounds>=2;},'No stable pixels for '+key);
 report.stages[key]={matches:last,items};await snapshot(key);return true;
}
async function click(k){const receipt=await visual.call('click',report.controls[k]);report.steps.push({op:'click',k,receipt});await save();}
async function type(q){const receipt=await visual.call('text',{value:'perf-skill-'+q});report.steps.push({op:'type',q,receipt});await save();}
function sameGeometry(){const states=Object.values(report.stages);for(const s of states){for(const role of ['result-count','search-text-anchor']){
 const actual=s.items.find(t=>t.role===role),start=report.stages.initial.items.find(t=>t.role===role);assert.ok(Math.abs(actual.box[0]-start.box[0])<=1&&Math.abs(actual.box[1]-start.box[1])<=1,'Control/glyph moved between stages: '+role+' '+actual.box+' '+start.box);}}}
try{
 if(mode==='reference'){
   app=await NativeUiaSession.launch({executable:exe,dataDir:ds.dataDir,reportPath:join(dir,'reference-driver.json'),sha256:digest,accessibilityInput:true});identity=app.identity;
 }else{
   activeRef=JSON.parse(await readFile(join(refDir,'receipt.json'),'utf8'));assert.ok(activeRef.mode==='reference'&&activeRef.primaryPassed&&activeRef.exitCode===0&&activeRef.source===source&&activeRef.filesPreserved&&activeRef.protected);
   report.referenceSha256=sha(await readFile(join(refDir,'receipt.json')));report.controls=activeRef.controls;
   const single=new Map();for(const st of Object.values(activeRef.stages))for(const t of st.items)single.set(t.file,t);
   for(const t of single.values()){const b=await readFile(join(refDir,t.file));assert.equal(sha(b),t.sha256);await writeFile(join(dir,t.file),b,{flag:'wx'});}
   child=spawn(exe,['--data-dir',ds.dataDir],{env,cwd:pkg,stdio:'ignore'});closed=new Promise(done=>child.once('exit',(code,signal)=>{exit={code,signal};done(exit);}));await once(child,'spawn');
   const end=performance.now()+45000;while(performance.now()<end&&!identity){try{identity=(await observe(descr,{pid:child.pid},env,'status')).identity;}catch(e){if(exit||e.observationType!=='TimeoutException')throw e;await sleep(120);}}
   assert.ok(identity);assert.notEqual(identity.creationFileTime,activeRef.identity.creationFileTime);
 }
 visual=await VisualSession.attach(identity,descr,env,frame);await visual.call('prepareForeground');await visual.call('park');identity=visual.identity;report.identity=identity;assert.deepEqual(identity.captureBounds,bounds);await save();
 stage='initial';if(app){report.controls.search=target(await element('搜索 Skill','ControlType.Edit'),'搜索 Skill');await reference('initial',null);}else await state('initial');
 await click('search');await type('0000');
 stage='first-search';if(app){await reference('first-search','0000');report.controls.clear=target(await element('清空搜索','ControlType.Button'),'清空搜索');}else await state('first-search');
 await click('clear');stage='cleared';if(app){assert.ok((await reference('cleared',null)).focused,'First cleared search did not actually regain focus');}else await state('cleared');
 // Deliberately issue no pointer or focus request between clicking clear and typing the next query.
 await type('0001');stage='retyped';if(app)await reference('retyped','0001');else await state('retyped');
 await click('clear');stage='cleared-again';if(app){assert.ok((await reference('cleared-again',null)).focused);}else await state('cleared-again');
 sameGeometry();report.primaryPassed=true;report.primarySealedAt=new Date().toISOString();await save();
 if(!app){
   stage='extra';report.extra=await extendNavigation({visual,identity,executable:exe,outputDir:dir,env,controls:report.controls});
   assert.equal(report.extra.status,'passed','Additional physical navigation could not complete: '+report.extra.error);
   stage='real-check';const c=report.extra.checkControl;assert.equal(c.name,'检查本地与 GitHub 变化');
   assert.equal(c.identity.pid,identity.pid);assert.equal(c.identity.creationFileTime,identity.creationFileTime);assert.equal(c.identity.windowHandle,identity.windowHandle);
   const known=new Set((await observe(descr,identity,env,'tasks')).tasks.map(t=>t.id));report.checkClick=await visual.call('click',c);
   const verified=await until(async()=>{const fresh=(await observe(descr,identity,env,'tasks')).tasks.filter(t=>!known.has(t.id)&&t.action==='check_now');assert.ok(fresh.length<=1);if(!fresh.length||['queued','running'].includes(fresh[0].status))return false;assert.equal(fresh[0].status,'succeeded');return fresh[0];},'New check task did not complete successfully');
   report.check={id:verified.id,action:verified.action,status:verified.status,startedAt:verified.startedAt,finishedAt:verified.finishedAt};
 }
}catch(e){report.failedAt=stage;report.error=String(e.stack||e);process.exitCode=1;if(visual)try{await snapshot('failure');}catch(error){report.captureError=error.message;}}
finally{
 if(visual)try{await visual.finish();}catch(e){report.driverError=e.message;process.exitCode=1;}
 if(app)try{const r=await app.quit();assert.ok(r.driverReport.closedNormally);report.exitCode=r.code;report.normalExit=r.driverReport.closedNormally;}catch(e){report.closeError=e.message;process.exitCode=1;}
 if(child&&!exit)try{const b=Buffer.from(json({...identity,executable:exe})).toString('base64');const v=await exec('pwsh.exe',['-NoProfile','-NonInteractive','-File','scripts/qa-owned-quit.ps1',b],{env,windowsHide:true,timeout:75000});report.closeReceipt=JSON.parse(v.stdout);assert.ok(report.closeReceipt.closedNormally);await Promise.race([closed,sleep(7000)]);assert.equal(exit?.code,0);report.exitCode=exit.code;}catch(e){report.closeError=String(e.stdout||e.stderr||e.message);process.exitCode=1;child.unref();}
 report.protected=isDeepStrictEqual(baseline,protectedData(ds));report.filesPreserved=JSON.stringify(await runtimeFiles(ds))===JSON.stringify(files0);
 if(!report.protected||!report.filesPreserved||report.exitCode!==0)process.exitCode=1;
 await save();console.log(json({mode,stage,primary:report.primaryPassed,extra:report.extra?.status,error:report.error,close:report.closeError}));
}

