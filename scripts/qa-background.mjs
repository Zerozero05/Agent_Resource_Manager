import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { NativeUiaSession } from './native-uia-client.mjs';
import { createPerformanceFixture } from './performance-fixture.mjs';

assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
const target=join('D:/03_github_projects/Agent_Management/Agent_Resource_Manager/validation','background-motion');
await mkdir(target,{ recursive:true });
const fixture=await createPerformanceFixture(target,'owned');
const db=new DatabaseSync(fixture.dbPath);
async function protect(){
  const digest=createHash('sha256'),state=JSON.parse(db.prepare('select payload from app_state where id=1').get().payload);
  for(const item of state.skills){digest.update(item.id);digest.update(await readFile(join(item.localPath,'SKILL.md')));}
  for(const {payload} of db.prepare('select payload from resource_catalog order by id').all()){const item=JSON.parse(payload);digest.update(item.id);digest.update(await readFile(join(item.rootPath,'README.md')));}
  return {files:digest.digest('hex'),skills:state.skills.length,tools:db.prepare('select count(*) as n from resource_catalog').get().n,
    identities:state.skills.map(s=>[s.id,s.localPath,s.categoryId,s.favorite]), sources:state.sources,connections:state.connections,settings:state.settings};
}
const pkg=join(process.env.RUNNER_TEMP,'arm-native-performance');
const report={source:process.env.CANDIDATE_SOURCE,exeSha256:process.env.CANDIDATE_SHA256,sourceFiles:1100,scope:'One real CheckControl RefreshCw foreground/background/foreground, at desktop sampling cadence, on a briefly write-contended synthetic check; focus target is a separate test-only window.', stages:[]};
let app,releaseTimer,held=false;
function release(){if(held){db.exec('rollback');held=false;}}
try{
  app=await NativeUiaSession.launch({executable:join(pkg,'agent-resource-manager.exe'),dataDir:fixture.dataDir,reportPath:join(target,'driver.json'),sha256:process.env.CANDIDATE_SHA256,accessibilityInput:true});
  const initial=await protect();
  const before=await app.call('tasks'),known=new Set(before.tasks.map(t=>t.id));
  const proc=spawn(join(process.env.RUNNER_TEMP,'qa-background.exe'),[String(app.identity.pid),String(app.identity.windowHandle)],{stdio:['pipe','pipe','inherit'],windowsHide:false});
  const status=new Promise((done,reject)=>{proc.once('exit',done);proc.once('error',reject);});
  for await(const line of createInterface({input:proc.stdout})){
    const s=JSON.parse(line);report.stages.push(s);console.log(s.stage,s.iconValues,s.textValues,s.message||'');
    if(s.stage==='ready'){
      db.exec('begin immediate');held=true;releaseTimer=setTimeout(release,3900);proc.stdin.end('start\n');
    }
    if(s.stage==='sampled'||s.stage==='error')release();
  }
  const exit=await status;release();clearTimeout(releaseTimer);
  const stop=performance.now()+25000;
  for(;;){
    const {tasks}=await app.call('tasks'),fresh=tasks.filter(t=>!known.has(t.id)&&t.action==='check_now');
    if(fresh.length && !['running','queued'].includes(fresh[0].status)){
      assert.equal(fresh.length,1);report.check={id:fresh[0].id,status:fresh[0].status};break;
    }
    if(performance.now()>stop||exit!==0&&!fresh.length)break;
    await new Promise(done=>setTimeout(done,100));
  }
  assert.equal(exit,0,'Visual probe failed');assert.equal(report.check?.status,'succeeded');
  const moving1=report.stages.find(s=>s.stage==='foreground-before'),stopped=report.stages.find(s=>s.stage==='background'),moving2=report.stages.find(s=>s.stage==='foreground-after');
  assert(moving1.iconValues>=4 && moving2.iconValues>=4 && stopped.iconValues===1,'Foreground motion or background stop missing');
  for(const s of [moving1,stopped,moving2])assert.equal(s.textValues,1,'Static control region changed');
  assert.deepEqual(await protect(), initial);report.protection='passed';report.passed=true;
} catch(e){report.error=String(e?.stack||e);process.exitCode=1;}
finally{
  release();clearTimeout(releaseTimer);
  try{if(app){const r=await app.quit();report.normalExit=r.driverReport.closedNormally;assert.equal(report.normalExit,true);}}catch(e){report.closeError=String(e);process.exitCode=1;}
  db.close();await writeFile(join(target,'result.json'),JSON.stringify(report,null,2)+'\n');
}

