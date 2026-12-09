import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import courseNavigation from '../extension/navigation.js';
const source=await fs.readFile(new URL('../extension/content.js',import.meta.url),'utf8');
const origin='https://elearn.urfu.ru',url=origin+'/mod/page/view.php?id=1',courseURL=origin+'/course/view.php?id=6736';
const copy=value=>structuredClone(value);
async function harness(options={}){
  let clock=10000,interval,ended;
  const order=[],messages=[],navigation=[];
  const state={running:true,origin,pageURL:url,courseURL,courseEntries:[],visited:[],audioArmed:true,runGeneration:'run-1',...options.state};
  const settings={autoNext:true,autoSubmit:false,playVideo:true,rememberLectures:true,transcribeVideo:true,...options.settings};
  const video={currentTime:0,ended:false,currentSrc:'https://cdn.example/v.mp4'};
  const model={lecture:null,captions:{text:'',complete:false},asr:{status:'queued'},media:[],finishPolls:0,...options.model};
  if(options.video)model.media=[{type:'native',key:'video-1',url:'https://cdn.example/v.mp4',element:video}];
  const startURL=options.location||url;
  const location={href:startURL,origin:new URL(startURL).origin,pathname:new URL(startURL).pathname,assign:value=>{navigation.push(value);order.push('NAVIGATE');}};
  const next={tagName:'BUTTON',click(){navigation.push('next');order.push('NAVIGATE');}};
  const A={gate:()=>null,assessmentComplete:()=>false,entryControl:()=>null,nextControl:()=>options.next===false?null:next,scan:()=>({page:{url,title:'Lecture',context:'',questions:[]},unsupported:[],assignment:false,needsFiles:false}),hash:async value=>createHash('sha256').update(JSON.stringify(value)).digest('hex'),all:()=>[],visible:()=>true,finalControl:()=>null,text:()=>''};
  A.scanScorm=()=>model.scormQuestion||null;
  A.apply=(snapshot,result)=>{model.answer=result.answers[0].fields[0].values[0];};
  const N={moodlePage:courseNavigation.moodlePage,collect:()=>({courseURL:state.courseURL,entries:[],error:null}),normalizeURL:value=>value||null,chooseNext:()=>options.nextEntry||null};
  const L={extractLecture:()=>model.lecture,scormScreen:()=>model.scormScreen,activateScormControl:options.activateScormControl||((el)=>{el.click();return true;}),inventory:()=>model.media,collectCues:()=>model.captions,watchMedia:(item,callbacks)=>{ended=callbacks.onEnded;return {cleanup(){order.push('CLEANUP');},async play(){order.push('PLAY');}};}};
  const runtime={async sendMessage(m){
    messages.push(copy(m));order.push(m.type);
    if(m.type==='STATUS')return {data:{state:copy(state),settings:copy(settings)}};
    if(m.type==='PATCH'){Object.assign(state,copy(m.patch));return {data:copy(state)};}
    if(m.type==='CREATE'){Object.assign(state,{jobId:'scorm-job',fingerprint:m.fingerprint,applied:false,acted:null});return {data:{id:state.jobId}};}
    if(m.type==='JOB')return {data:{job:copy(model.job)}};
    if(m.type==='SAVE_NOTE')return options.saveError?{error:'Note persistence failed'}:{data:{id:'saved-note'}};
    if(m.type==='LEARNING_NOTES')return {data:{notes:[]}};
    if(m.type==='AUDIO_BEGIN'){state.learningVideo={id:'recording',key:m.key,phase:'recording',pageURL:url};return {data:{id:'recording'}};}
    if(m.type==='AUDIO_FINISH'){const flushing=model.finishPolls-->0;state.learningVideo={...state.learningVideo,phase:flushing?'flushing':'transcribing'};return {data:flushing?{flushed:false}:{status:'queued',flushed:true}};}
    if(m.type==='AUDIO_RESULT')return {data:copy(model.asr)};
    if(m.type==='AUDIO_DISCARD'){state.learningVideo=null;return {data:{ok:true}};}
    if(m.type==='REQUEST_PLAYER_HOSTS')return {data:{registered:!!options.playerRegistered}};
    throw Error('Unexpected message '+m.type);
  }};
  class FakeDate extends Date{static now(){return clock;}}
  const frame=options.frame&&{contentDocument:options.frame};
  const document={title:'Lecture',hidden:false,addEventListener(){},querySelector:()=>frame};
  vm.runInContext(source,vm.createContext({CoursePilotAdapter:A,CoursePilotNavigation:N,CoursePilotLearning:L,location,document,chrome:{runtime},Date:FakeDate,URL,Map,Set,setTimeout,clearTimeout,setInterval:fn=>{interval=fn;},console}));
  await new Promise(resolve=>setImmediate(resolve));
  return {state,model,settings,order,messages,navigation,video,end:()=>ended?.(),async tick(){clock+=4000;await interval();}};
}
test('lecture text is saved before navigation and persistence failure never advances',async()=>{
  const lecture={url,title:'Lecture',text:'Important lesson text'};
  const ok=await harness({model:{lecture}});await ok.tick();
  assert.deepEqual(ok.navigation,['next']);assert.ok(ok.order.indexOf('SAVE_NOTE')<ok.order.indexOf('NAVIGATE'));
  const failed=await harness({model:{lecture},saveError:true});await failed.tick();
  assert.deepEqual(failed.navigation,[]);assert.equal(failed.state.running,false);assert.match(failed.state.message,/persistence failed/);
});
test('SCORM keeps video completion after the player resets to zero and advances after explicit finish',async()=>{
  const scormOrigin='https://lms.example';
  const root=scormOrigin+'/campus';
  const player=root+'/mod/scorm/player.php?cm=11';
  const module=root+'/mod/scorm/view.php?id=11';
  const following=root+'/mod/scorm/view.php?id=12';
  const frame={readyState:'complete',URL:root+'/pluginfile.php/2/mod_scorm/content/1/index.html'};
  let onEnded;
  const video={tagName:'VIDEO',muted:false,ended:false,paused:true,currentTime:0,currentSrc:origin+'/video.mp4',play(){assert.equal(this.muted,true);this.paused=false;},
    addEventListener(name,listener){assert.equal(name,'ended');onEnded=listener;}};
  const part={url:frame.URL,title:'Lecture',text:'Part one'};
  const intro={...part,text:'Lecture instructions'};
  let clicks=0;
  const button=callback=>({tagName:'BUTTON',isConnected:true,click(){clicks++;callback();}});
  const h=await harness({location:player,frame,next:false,nextEntry:{url:following},
    state:{origin:scormOrigin,courseURL:root+'/course/view.php?id=42',pageURL:player,activeModuleURL:module},
    model:{lecture:intro,scormScreen:{media:[]}}});
  const nextPart=button(()=>{
    h.model.scormScreen={media:[],finish:button(()=>{h.model.scormScreen={media:[]};})};
    h.model.lecture={...part,text:'Part two'};
  });
  h.model.scormScreen.start=button(()=>{
    h.model.scormScreen={media:[video],next:nextPart};
    h.model.lecture=part;
  });
  await h.tick();
  assert.equal(clicks,1,h.state.message);
  await h.tick();
  assert.equal(clicks,1);
  assert.equal(video.paused,false);
  onEnded({isTrusted:false});
  await h.tick();
  assert.equal(clicks,1);
  onEnded({isTrusted:true});
  video.currentTime=0;
  video.paused=true;
  assert.equal(video.ended,false);
  await h.tick();
  assert.equal(clicks,2);
  assert.deepEqual(h.state.visited,[]);
  await h.tick();
  assert.equal(clicks,3);
  assert.deepEqual(h.state.visited,[module]);
  await h.tick();
  assert.deepEqual(h.navigation,[following]);
  const notes=h.messages.filter(m=>m.type==='SAVE_NOTE').map(m=>m.note);
  assert.deepEqual(notes.map(note=>note.text),['Lecture instructions','Part one','Part two']);
  assert.equal(new Set(notes.map(note=>note.source)).size,3);
});
test('SCORM retries an unchanged screen once, then continues after a pointer-driven button responds',async()=>{
  const player=origin+'/mod/scorm/player.php?cm=11';
  const frame={readyState:'complete',URL:origin+'/pluginfile.php/2/mod_scorm/content/1/index.html'};
  const next={tagName:'DIV',isConnected:true};
  const attempts=[];
  let h;
  h=await harness({location:player,frame,state:{pageURL:player},model:{scormScreen:{media:[],next}},
    activateScormControl(control,{pointer=false}={}){
      assert.equal(control,next);
      attempts.push(pointer);
      if(pointer)h.model.scormScreen={media:[],interactive:true};
      return true;
    },
  });
  await h.tick();
  assert.deepEqual(attempts,[false]);
  assert.match(h.state.message,/проверяю переход/);
  await h.tick();
  assert.deepEqual(attempts,[false,true]);
  await h.tick();
  assert.deepEqual(attempts,[false,true]);
  assert.match(h.state.message,/вопрос SCORM нужно заполнить вручную/);
});
test('SCORM uses the course queue, fills a text question and submits only with autoSubmit enabled',async()=>{
  const player=origin+'/mod/scorm/player.php?cm=11';
  const frame={readyState:'complete',URL:origin+'/pluginfile.php/2/mod_scorm/content/1/index.html'};
  const question=position=>({refs:new Map(),page:{url:player,title:'Lecture',context:`Вопрос ${position} из 3`,questions:[
    {id:'q0',text:'Question '+position,fields:[{id:'q0_f0',type:'text',options:[]}]},
  ]}});
  let submitted=0;
  const submit={isConnected:true,click(){submitted++;}};
  const ready={status:'ready',result:{status:'ready',answers:[{id:'q0',fields:[{id:'q0_f0',values:['Answer']}]}]}};
  const h=await harness({location:player,frame,state:{pageURL:player},model:{
    scormQuestion:question(1),scormScreen:{media:[],interactive:true,submit},job:ready,
  }});
  await h.tick();
  assert.equal(h.messages.find(m=>m.type==='CREATE').scorm,true);
  await h.tick();
  assert.equal(h.model.answer,'Answer');
  assert.equal(submitted,0);
  h.settings.autoSubmit=true;
  await h.tick();
  await h.tick();
  assert.equal(submitted,1);
  h.model.scormQuestion=question(2);
  await h.tick();
  assert.equal(h.messages.filter(m=>m.type==='CREATE').length,2);
  await h.tick();
  assert.equal(submitted,2);
});
test('SCORM retries the enabled answer button only once when its first click does not advance',async()=>{
  const player=origin+'/mod/scorm/player.php?cm=11';
  const frame={readyState:'complete',URL:origin+'/pluginfile.php/2/mod_scorm/content/1/index.html'};
  const submit={isConnected:true};
  const activations=[];
  const question={refs:new Map(),page:{url:player,title:'Lecture',context:'Вопрос 1 из 3',questions:[{id:'q0',text:'Question',fields:[{id:'q0_f0',type:'text',options:[]}]}]}};
  const job={status:'ready',result:{status:'ready',answers:[{id:'q0',fields:[{id:'q0_f0',values:['Answer']}]}]}};
  const h=await harness({location:player,frame,settings:{autoSubmit:true},state:{pageURL:player},model:{
    scormQuestion:question,scormScreen:{media:[],interactive:true,submit},job,
  },activateScormControl(control,{pointer=false}={}){
    assert.equal(control,submit);
    activations.push(pointer);
    return true;
  }});
  await h.tick();
  await h.tick();
  await h.tick();
  assert.deepEqual(activations,[false]);
  await h.tick();
  assert.deepEqual(activations,[false,true]);
  await h.tick();
  await h.tick();
  assert.deepEqual(activations,[false,true]);
  assert.match(h.state.message,/не подтвердил переход/);
});
test('SCORM reports a stuck screen without repeatedly clicking it',async()=>{
  const player=origin+'/mod/scorm/player.php?cm=11';
  const frame={readyState:'complete',URL:origin+'/pluginfile.php/2/mod_scorm/content/1/index.html'};
  const next={tagName:'DIV',isConnected:true};
  let attempts=0;
  const h=await harness({location:player,frame,state:{pageURL:player},model:{scormScreen:{media:[],next}},
    activateScormControl(){attempts++;return true;}});
  for(let i=0;i<5;i++)await h.tick();
  assert.equal(attempts,2);
  assert.match(h.state.message,/экран не сменился/);
  assert.deepEqual(h.state.visited,[]);
});
test('native and embedded videos never block text saving or navigation', async()=>{
  for(const options of [
    {video:true},
    {model:{media:[{type:'unknown',key:'frame',url:'https://player.example/embed/1',element:{}}]}},
  ]){
    const lecture={url,title:'Lecture',text:'Text alongside the video'};
    const h=await harness({...options,model:{...options.model,lecture}});
    await h.tick();
    assert.deepEqual(h.navigation,['next']);
    assert.ok(h.order.indexOf('SAVE_NOTE')<h.order.indexOf('NAVIGATE'));
    assert.ok(!h.order.some(action=>/AUDIO_|PLAY|REQUEST_PLAYER_HOSTS/.test(action)));
  }
});
