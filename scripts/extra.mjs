import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const title = 'Perf Skill 0000';
const paragraph = '仅用于隔离的本地性能验收，不调用外部程序，不连接远端。';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function nonblankPng(bytes) {
  assert.equal(bytes.subarray(1,4).toString(),'PNG');
  const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20),channels=({2:3,6:4})[bytes[25]];
  assert.ok(bytes[24]===8 && channels && !bytes[28]);
  const idat=[];
  for(let off=8;off+12<=bytes.length;){
    const len=bytes.readUInt32BE(off),tag=bytes.toString('ascii',off+4,off+8);
    if(tag==='IDAT')idat.push(bytes.subarray(off+8,off+8+len));
    off+=12+len;
  }
  const data=inflateSync(Buffer.concat(idat)),stride=width*channels;
  assert.equal(data.length,(stride+1)*height);
  let previous=Buffer.alloc(stride),first,changed=0;
  for(let y=0;y<height;y++){
    const offset=y*(stride+1),kind=data[offset],row=Buffer.allocUnsafe(stride); assert.ok(kind<=4);
    for(let x=0;x<stride;x++){
      const a=x>=channels?row[x-channels]:0,b=previous[x],c=x>=channels?previous[x-channels]:0;
      const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);
      const predictor=[0,a,b,Math.floor((a+b)/2),pa<=pb&&pa<=pc?a:pb<=pc?b:c][kind];
      row[x]=(data[offset+x+1]+predictor)&255;
    }
    for(let x=0;x<stride;x+=channels){
      const color=(row[x]<<16)|(row[x+1]<<8)|row[x+2];if(first===undefined)first=color;
      if(color!==first)changed++;
    }
    previous=row;
  }
  assert.ok(changed>=12,'The semantic control crop is blank.');
  return {width,height,pixelsDifferentFromCorner:changed};
}

export async function extendNavigation({visual,identity,executable,outputDir,env,controls}){
  assert.equal(process.env.RUNNER_ENVIRONMENT,'github-hosted');
  assert.equal(process.env.GITHUB_REPOSITORY,'Zerozero05/Agent_Resource_Manager');
  assert.ok(identity?.windowHandle && identity.pid && identity.dpi===96 && identity.width===960 && identity.height===650);
  const dir=join(outputDir,'extra-navigation');await mkdir(dir);
  const report={status:'in-progress',measurement:'Functional only. Actual SendInput mouse and cropped foreground pixels, with UI Automation used only to locate and confirm controls after the primary timing sample.',identity,steps:[]};
  const record=()=>writeFile(join(dir,'result.json'),JSON.stringify(report,null,2));
  const helper=fileURLToPath(new URL('./extra-sense.ps1',import.meta.url));
  const spec=Buffer.from(JSON.stringify({...identity,executable})).toString('base64');
  const ps=spawn('pwsh.exe',['-NoProfile','-NonInteractive','-File',helper,spec],{windowsHide:true,env,stdio:['pipe','pipe','pipe']});
  let stderr='';ps.stderr.on('data',b=>{stderr=(stderr+b).slice(-1200);});
  const stopped=new Promise(resolve=>{ps.once('error',e=>resolve({error:e.message}));ps.once('exit',(code,signal)=>resolve({code,signal}));});
  const stream=createInterface({input:ps.stdout})[Symbol.asyncIterator]();
  async function receive(ms){
    let timer;
    try{const row=await Promise.race([stream.next(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Read-only UI observer timed out')),ms);})]);
      if(row.done)throw Error('UI observer closed: '+stderr);
      return JSON.parse(row.value);
    }finally{clearTimeout(timer);}
  }
  async function seek(kind,test,what){
    const end=performance.now()+12000;
    do{
      ps.stdin.write(kind+'\n');const r=await receive(10000);
      if(!r.ok){
        report.lastReadError=r.error;
        if(/Owned foreground|Different UI Automation root|Ambiguous workspace/.test(r.error))throw Error(r.error);
      } else {
        report.lastObserved=r.value;
        if(test(r.value))return r.value;
      }
      await sleep(100);
    }while(performance.now()<end);
    throw Error('No verified '+what+' on this window.');
  }
  async function click(el){
    assert.ok(el?.point && el.enabled && !el.offscreen, 'Target unavailable.');
    const k=await visual.call('click',el.point);assert.equal(k.clicked,true);return {name:el.name,x:k.x,y:k.y};
  }
  async function wheel(up){
    const pos=controls.search;assert.ok(Number.isSafeInteger(pos?.x)&&Number.isSafeInteger(pos?.y));
    const r=await visual.call('scrollLibrary',{x:pos.x,y:pos.y,up});assert.equal(r.scrolledUp,up);
  }
  async function crop(label,element){
    assert.ok(element?.box && !element.offscreen,'Visible crop missing for '+label);
    const file=label+'.png',path=join(dir,file);const v=await visual.call('save',{path,box:element.box});
    assert.ok(v.saved);const bytes=await readFile(path);
    return {file,element:element.name,box:element.box,pixelSha256:v.pixelSha256,pngSha256:digest(bytes),...nonblankPng(bytes)};
  }
  const available=el=>el?.enabled && el.point && !el.offscreen;
  const full=u=>u.searchValue==='' && u.rowTitles?.length===20 && new Set(u.rowTitles).size===20 && u.rowTitles.includes(title) && u.home?.selected===true;
  const filtered=u=>u.searchValue==='perf-skill-0000' && u.rowTitles?.length===1 && u.rowTitles[0]===title;
  const detail=u=>u.home?.selected===false && u.doc?.selected===true && u.doc.name===title && u.detailTab?.name==='说明' && u.detailTab.selected===true && u.paragraph?.name===paragraph && !!u.paragraph.box;
  async function saved(step,receipt){report.steps.push({step,...receipt});await record();}
  try{
    await record();const handshake=await receive(15000);assert.equal(handshake.ready,true);
    report.stage='library';
    const initial=await seek('library',u=>full(u)&&available(u.github)&&!u.doc,'initial library with 20 rows and closed document');
    await saved('initial-library',{tabs:initial.tabs,rows:initial.rowTitles.length});
    report.stage='github-filter';
    const githubClick=await click(initial.github);
    await wheel(false);
    const empty=await seek('library',u=>u.home?.selected===true && u.rowTitles.length===0 && u.empty?.box,'empty GitHub list and visible empty heading');
    await saved('github-filter',{click:githubClick,rows:empty.rowTitles.length,screenshot:await crop('github-empty',empty.empty)});
    report.stage='all-filter';
    await wheel(true);const toolbar=await seek('library',u=>u.rowTitles.length===0 && available(u.allFilter),'visible All source filter');
    const allClick=await click(toolbar.allFilter);await wheel(true);
    const restored=await seek('library',u=>full(u)&&available(u.allFilter),'restored source filter with the original 20 unique titles');
    assert.deepEqual(restored.rowTitles,initial.rowTitles);
    await saved('all-filter',{click:allClick,rows:restored.rowTitles,screenshot:await crop('all-filter',restored.allFilter)});
    report.stage='find-document';
    await visual.call('click',controls.search);await visual.call('text',{value:'perf-skill-0000'});
    const one=await seek('library',u=>filtered(u)&&available(u.first),'single matching Skill');
    await saved('find-document',{rows:one.rowTitles,screenshot:await crop('target-title',one.first)});
    report.stage='open-document';
    const rowClick=await click(one.first);
    const opened=await seek('document',u=>detail(u)&&available(u.home),'selected document tab, selected description tab, and visible fixture body');
    const openText=await crop('open-document-text',opened.paragraph);
    await saved('open-document',{click:rowClick,tabs:opened.tabs,document:opened.doc,detailTab:opened.detailTab,paragraph:openText,tabScreenshot:await crop('open-document-tab',opened.doc)});
    report.stage='return-workbench';
    const homeClick=await click(opened.home);
    const home=await seek('library',u=>u.home?.selected===true && u.doc?.selected===false && available(u.doc) && filtered(u) && available(u.first),'selected workbench with the same filtered list and retained document tab');
    assert.deepEqual(home.tabs,opened.tabs);
    await saved('return-workbench',{click:homeClick,tabs:home.tabs,document:home.doc,home:home.home,rows:home.rowTitles,screenshot:await crop('returned-workbench-row',home.first)});
    report.stage='return-document';
    const tabClick=await click(home.doc);
    const returned=await seek('document',detail,'same selected document, description and visible literal paragraph after tab return');
    assert.deepEqual(returned.tabs,opened.tabs);
    const again=await crop('return-document-text',returned.paragraph);
    await saved('return-document',{click:tabClick,tabs:returned.tabs,document:returned.doc,detailTab:returned.detailTab,paragraph:again,tabScreenshot:await crop('return-document-tab',returned.doc),
      stableDocumentProviderId:opened.doc.runtimeId===home.doc.runtimeId&&home.doc.runtimeId===returned.doc.runtimeId,
      exactSameVisibleParagraphPixels:openText.width===again.width && openText.height===again.height && openText.pixelSha256===again.pixelSha256});
    report.stage='locate-check';
    const button=(await seek('check',u=>available(u.check),'unique enabled check button')).check;
    report.checkControl={name:button.name,...button.point,box:button.box,identity:{pid:identity.pid,creationFileTime:identity.creationFileTime,windowHandle:identity.windowHandle},runtimeId:button.runtimeId};
    report.stage='complete';report.status='passed';
  }catch(e){
    report.status='failed';report.error=String(e.stack||e);
    try{const box=identity.captureBounds??[8,31,944,611];await visual.call('save',{box,path:join(dir,'failure-owned-client.png')});report.failureImage='failure-owned-client.png';}
    catch(error){report.failureImageError=String(error);}
  }finally{
    if(!ps.stdin.destroyed)ps.stdin.end('stop\n');
    let stopTimer;const stop=await Promise.race([stopped,new Promise(d=>{stopTimer=setTimeout(()=>d(null),5000);})]);clearTimeout(stopTimer);
    if(!stop){ps.kill();report.sensorExit={timeout:true};}else report.sensorExit=stop;
    if(report.sensorExit.code!==0){report.status='failed';report.observerError=stderr||'Read-only observer did not exit cleanly.';}
    await record();
  }
  return report;
}

