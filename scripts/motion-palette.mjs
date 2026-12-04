import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual, promisify } from 'node:util';
import { createPerformanceFixture } from './performance-fixture.mjs';
import { VisualSession, visualObserverSource, protectedData, runtimeFiles, observe, environment } from './qa-visual-core.mjs';

const base='D:/03_github_projects/Agent_Management/Agent_Resource_Manager/validation/manager-data';
const root=join(base,'native-visual-motion-8ea6521');
const executable=join(process.env.RUNNER_TEMP,'arm-native-performance','agent-resource-manager.exe');
const build=JSON.parse(await readFile(join(dirname(executable),'BUILD_INFO.native-validation.json'),'utf8'));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
assert.equal(process.env.RUNNER_OS,'Windows');
assert.equal(process.env.GITHUB_REPOSITORY,'Zerozero05/Agent_Resource_Manager');
assert.match(process.env.GITHUB_REF_NAME,/^codex\/qa-native-palette-motion-8ea6521-/);
assert.equal(build.sourceCommit,process.env.PRODUCT_SOURCE);
assert.equal(build.workflowCommit,process.env.GITHUB_SHA);
assert.equal(build.buildMode,'release');
assert.equal(build.executableSha256,sha(await readFile(executable)));
const frame=JSON.parse(await readFile('scripts/qa-input/manifest.json','utf8')).frame;
const run=promisify(execFile);
const win=(script,args=[],options={})=>run('pwsh.exe',['-NoProfile','-NonInteractive','-File',script,...args],{windowsHide:true,timeout:20000,...options});
const preference=async mode=>JSON.parse((await win('scripts/motion-os.ps1',[mode])).stdout);
const cases=[{id:'system-enabled',choice:'system',enabled:true,animation:true},
  {id:'system-reduced',choice:'system',enabled:false,animation:false},
  {id:'light-with-reduction',choice:'light',enabled:false,animation:true},
  {id:'off-with-system-enabled',choice:'none',enabled:true,animation:false}];
const report={productSource:build.sourceCommit,workflowCommit:build.workflowCommit,executableSha256:build.executableSha256,
  machine:{image:process.env.ImageOS,version:process.env.ImageVersion},
  scope:'Guarded Win32 Ctrl+K/Escape on the actual packaged Windows WebView2, real Windows animation settings, renderer frame-time readback and independent desktop pixel samples.',
  cases:[]};
assert(typeof await mkdir(base,{recursive:true})==='string','The hosted motion fixture requires a fresh base directory.');
await mkdir(root);
const save=()=>writeFile(join(root,'motion-results.json'),JSON.stringify(report,null,2)+'\n');
await save();

async function waitFor(read,message,timeout=14000) {
  const until=performance.now()+timeout;
  do {
    const value=await read();
    if(value)return value;
    await sleep(80);
  } while(performance.now()<until);
  throw new Error(message);
}
async function localPort() {
  const socket=createServer();
  socket.listen(0,'127.0.0.1');
  await once(socket,'listening');
  const port=socket.address().port;
  await new Promise((resolve,reject)=>socket.close(error=>error?reject(error):resolve()));
  return port;
}
async function cdpConnection(port,pid,env) {
  const origin='http://127.0.0.1:'+port;
  const entry=await waitFor(async()=>{
    const res=await fetch(origin+'/json/list',{signal:AbortSignal.timeout(2000)}).catch(()=>null);
    if(!res?.ok)return null;
    const selected=(await res.json()).filter(row=>row.type==='page'&&/^https?:\/\/tauri\.localhost(?:\/|$)/i.test(row.url));
    assert(selected.length<=1,'The owned WebView must expose exactly one application target.');
    return selected[0];
  },'The packaged app WebView2 debugging endpoint did not become ready.');
  const owner=await win('scripts/motion-owner.ps1',[String(port),String(pid)],{env});
  assert.equal(JSON.parse(owner.stdout).owned,true);
  const endpoint=new URL(entry.webSocketDebuggerUrl);
  assert.equal(endpoint.origin,'ws://127.0.0.1:'+port);
  assert.match(endpoint.pathname,/^\/devtools\/page\/[A-Za-z0-9_-]+$/);
  const socket=new WebSocket(endpoint);
  const pending=new Map();
  let command=0;
  socket.addEventListener('message',event=>{
    const result=JSON.parse(event.data);
    const current=pending.get(result.id);
    if(current){pending.delete(result.id);clearTimeout(current.timer);result.error?current.reject(Error(result.error.message)):current.resolve(result.result);}
  });
  socket.addEventListener('close',()=>{
    for(const current of pending.values()){clearTimeout(current.timer);current.reject(Error('The owned WebView2 debugger closed.'));}
    pending.clear();
  });
  try { await once(socket,'open',{signal:AbortSignal.timeout(5000)}); }
  catch(error){socket.close();throw error;}
  return {
    async query(expression) {
      const id=++command;
      const receipt=await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{pending.delete(id);reject(Error('WebView2 observation timed out.'));},5000);
        pending.set(id,{timer,resolve,reject});
        socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,returnByValue:true}}));
      });
      assert(!receipt.exceptionDetails,JSON.stringify(receipt.exceptionDetails));
      return receipt.result.value;
    },
    close(){socket.close();}
  };
}
function viewport() {
  const p=document.querySelector('.command-palette');
  const h=p?.querySelector('.command-palette-heading');
  const b=h?.getBoundingClientRect();
  return {ready:!!document.querySelector('.workspace-shell'),winFocus:document.hasFocus(),visible:document.visibilityState==='visible',
    reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,motion:document.documentElement.dataset.motion,
    inner:[innerWidth,innerHeight],dpr:devicePixelRatio,heading:b?[b.x,b.y,b.width,b.height]:null,
    inputFocused:!!p&&p.contains(document.activeElement)&&document.activeElement.getAttribute('role')==='combobox',
    palette:!!p};
}
function watchRenderer() {
  if(globalThis.ownedPaletteObservation?.active)throw Error('The previous frame observation is still active.');
  const data={active:true,first:performance.now(),frames:[],keys:[],events:[]};
  globalThis.ownedPaletteObservation=data;
  const key=e=>{if((e.ctrlKey&&e.key.toLowerCase()==='k')||e.key==='Escape')data.keys.push({key:e.key.toLowerCase(),trusted:e.isTrusted,at:performance.now()});};
  const animation=e=>{if(e.animationName==='arm-palette-enter')data.events.push({type:e.type,at:performance.now()});};
  document.addEventListener('keydown',key,true);
  const eventTypes=['animationstart','animationend','animationcancel'];
  eventTypes.forEach(type=>document.addEventListener(type,animation,true));
  function step(){
    const t=performance.now(), p=document.querySelector('.command-palette'), s=p&&getComputedStyle(p);
    const bounds=p?.getBoundingClientRect();
    data.frames.push({at:t,open:!!p,focus:!!p&&p.contains(document.activeElement),motion:document.documentElement.dataset.motion,
      animation:s?.animationName??null,opacity:s?Number(s.opacity):null,top:bounds?.y??null,
      animationTime:p?.getAnimations().find(a=>a.animationName==='arm-palette-enter')?.currentTime??null});
    if(t-data.first<900)requestAnimationFrame(step);
    else{
      data.active=false;
      document.removeEventListener('keydown',key,true);
      eventTypes.forEach(type=>document.removeEventListener(type,animation,true));
    }
  }
  requestAnimationFrame(step);
  return true;
}
const js = fn=>'('+fn.toString()+')()';
const png=(id,label)=>join(root,id+'-'+label+'.png');
function cropFor(bounds,view) {
  const [left,top,w,h]=bounds, [x,y,headingWidth,headingHeight]=view.heading;
  assert(Math.abs(w-view.inner[0]*view.dpr)<3 && Math.abs(h-view.inner[1]*view.dpr)<3,'Native client and real WebView2 coordinates must agree.');
  const box=[left+Math.round((x+8)*view.dpr),top+Math.round((y+4)*view.dpr),Math.round(Math.min(250,headingWidth-20)*view.dpr),Math.round(Math.min(48,headingHeight-6)*view.dpr)];
  assert(box[0]>=left&&box[1]>=top&&box[0]+box[2]<=left+w&&box[1]+box[3]<=top+h&&box[2]>30&&box[3]>20);
  return box;
}
function analyze(test,desktop,renderer,interrupt) {
  const closed=desktop.frames[0].pixelSha256, terminal=desktop.frames.at(-1).pixelSha256;
  const open=renderer.frames.filter(f=>f.open);
  const end=renderer.frames.at(-1);
  const transient=open.filter(f=>f.animation==='arm-palette-enter'&&f.opacity>.96&&f.opacity<1);
  const keys=renderer.keys.map(k=>k.key);
  assert.deepEqual(keys,interrupt?['k','escape']:['k']);
  assert(renderer.keys.every(k=>k.trusted)&&open.length>=2&&open.some(f=>f.focus));
  const firstVisibleDelay=open[0].at-renderer.keys[0].at;
  assert(firstVisibleDelay>=0&&firstVisibleDelay<220,'The palette did not become available promptly.');
  const inputWhileOpening=interrupt&&renderer.keys[1].at-open[0].at<150&&renderer.keys[1].at>open[0].at;
  if(interrupt) {
    assert(inputWhileOpening && !end.open);
    assert(transient.length>0);
    assert.equal(terminal,closed);
    return {firstVisibleDelay,interruptedBeforeAnimationEnded:true,nativeEscapeAfterMs:desktop.interruptInputMs};
  }
  assert(end.open&&end.focus);
  assert.notEqual(terminal,closed,'The palette never appeared in the physical viewport.');
  const moving=[...new Set(desktop.frames.map(f=>f.pixelSha256))].filter(f=>f!==closed&&f!==terminal);
  const settled=desktop.frames.slice(-3);
  assert(settled.every(frame=>frame.pixelSha256===terminal),'The final native crop is not stable.');
  if(test.animation) {
    assert(renderer.events.some(e=>e.type==='animationstart')&&renderer.events.some(e=>e.type==='animationend'));
    assert(new Set(transient.map(f=>f.top)).size>=2,'Actual WebView2 did not present distinct intermediate geometry.');
    assert(moving.length>=2,'The physical desktop did not capture two distinct intermediate frames.');
  } else {
    assert(open.every(f=>f.animation==='none'&&f.opacity===1&&Math.abs(f.top-open[0].top)<.25));
    assert.equal(renderer.events.length,0);
    assert.equal(moving.length,0,'The physical reduced-motion crop had intermediate pixels.');
  }
  return {firstVisibleDelay,rendererIntermediateCount:transient.length,nativeIntermediateCount:moving.length,
    desktopSampleCount:desktop.frames.length,initialDigest:closed,settledDigest:terminal};
}
async function scenario(test) {
  const row={...test,status:'incomplete'};report.cases.push(row);
  const folder=join(root,test.id);
  await mkdir(folder);
  await mkdir(join(folder,'temp'));
  const env=environment(folder);
  row.os=await preference(test.enabled?'on':'off');
  assert.equal(row.os.enabled,test.enabled);
  const dataset=await createPerformanceFixture(folder,'fixture',100);
  const db=new DatabaseSync(dataset.dbPath);
  try{
    const state=JSON.parse(db.prepare('SELECT payload FROM app_state WHERE id=1').get().payload);
    state.settings.uiMotion=test.choice;
    db.prepare('UPDATE app_state SET payload=? WHERE id=1').run(JSON.stringify(state));
  }finally{db.close();}
  const observer=join(folder,'observer.ps1');
  await writeFile(observer,visualObserverSource(),{flag:'wx'});
  const descriptor={root,dataset,observer};
  const stateBefore=protectedData(dataset);
  const sourcesBefore=await runtimeFiles(dataset);
  const port=await localPort();
  let app,exit,closed,identity,visual,cdp,failed=false;
  try {
    app=spawn(executable,['--data-dir',dataset.dataDir],{env:{...env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-address=127.0.0.1 --remote-debugging-port='+port},cwd:dirname(executable),stdio:'ignore'});
    closed=new Promise(resolve=>app.once('exit',(code,signal)=>{exit={code,signal};resolve(exit);}));
    await once(app,'spawn');
    identity=await waitFor(async()=>{
      try{return (await observe(descriptor,{pid:app.pid},env,'status')).identity;}
      catch(error){if(exit||error.observationType!=='TimeoutException')throw error;return null;}
    },'The isolated backend did not become ready.',45000);
    cdp=await cdpConnection(port,app.pid,env);
    visual=await VisualSession.attach(identity,descriptor,env,frame);
    await visual.call('prepareForeground');
    await visual.call('park');
    identity=visual.identity;
    row.identity=identity;
    const expected=test.animation?'light':'none';
    const visible=()=>cdp.query(js(viewport));
    await waitFor(async()=>{
      const v=await visible();
      row.lastPreference=v;
      return v.ready&&v.winFocus&&v.visible&&v.reduced===!test.enabled&&v.motion===expected?v:false;
    },'The actual Windows media setting and application mode did not match.');
    await visual.call('paletteKey',{open:true});
    await waitFor(async()=>{const v=await visible();return v.heading&&v.inputFocused?v:false;},'The native Ctrl+K warm-up did not focus the palette.');
    await sleep(280);
    const box=cropFor(identity.captureBounds,await visible());
    row.open=await visual.call('save',{box:identity.captureBounds,path:png(test.id,'open')});
    await visual.call('paletteKey',{open:false});
    await waitFor(async()=>!(await visible()).palette,'Escape did not close the warm-up palette.');
    row.closed=await visual.call('save',{box:identity.captureBounds,path:png(test.id,'closed')});
    for(const interrupt of test.id==='light-with-reduction'?[false,true]:[false]) {
      assert(await cdp.query(js(watchRenderer)));
      const screen=await visual.call('motionFrames',{label:test.id+(interrupt?'-escape':'-enter'),box,interruptAfterMs:interrupt?78:0});
      const renderer=await waitFor(async()=>{
        const data=await cdp.query('globalThis.ownedPaletteObservation');
        return data?.active===false?data:false;
      },'The owned WebView2 did not finish frame observation.');
      row[interrupt?'escape':'enter']={screen,renderer};
      row[interrupt?'escape':'enter'].result=analyze(test,screen,renderer,interrupt);
      if(!interrupt){
        await visual.call('paletteKey',{open:false});
        await waitFor(async()=>!(await visible()).palette,'The native palette did not close.');
      }
      await save();
    }
    row.status='passed';
  }catch(error){
    failed=true;
    row.error=String(error.stack||error);
  }finally{
    if(cdp)cdp.close();
    if(visual)await visual.finish().catch(error=>{row.captureCloseError=error.message;});
    if(app&&!exit&&identity){
      try{
        const spec=Buffer.from(JSON.stringify({...identity,executable})).toString('base64');
        const result=await win('scripts/qa-owned-quit.ps1',[spec],{env,timeout:75000});
        row.quit=JSON.parse(result.stdout);
        await Promise.race([closed,sleep(8000)]);
      }catch(error){row.quitError=error.message;}
    }
    row.normalExit=exit?.code===0&&row.quit?.closedNormally===true;
    row.protected=isDeepStrictEqual(stateBefore,protectedData(dataset))&&isDeepStrictEqual(sourcesBefore,await runtimeFiles(dataset));
    if(!row.normalExit||!row.protected||row.captureCloseError||failed)row.status='incomplete';
    if(app&&!exit)app.unref();
    await save();
  }
  assert(row.normalExit&&row.protected,'Stop after an unverified exit or a test data change.');
}

report.original=await preference('read');
await save();
try{
  for(const test of cases)await scenario(test);
  report.status=report.cases.every(c=>c.status==='passed')?'passed':'incomplete';
}catch(error){report.status='incomplete';report.error=String(error.stack||error);}
finally {
  try{report.restored=await preference(report.original.enabled?'on':'off');}
  catch(error){report.restorationError=String(error);report.status='incomplete';}
  if(report.restored?.enabled!==report.original.enabled)report.status='incomplete';
  await save();
  console.log(JSON.stringify({status:report.status,source:report.productSource,sha256:report.executableSha256,restored:report.restored,
    cases:report.cases.map(row=>({id:row.id,status:row.status,os:row.os,lastPreference:row.lastPreference,
      pixels:row.enter?.result,interrupt:row.escape?.result,normalExit:row.normalExit,protected:row.protected,error:row.error?.split('\n')[0]})),
      error:report.error?.split('\n')[0]}));
}
process.exitCode=report.status==='passed'?0:1;
