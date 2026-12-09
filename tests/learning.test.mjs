import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),L=require('../extension/learning.js');
const page='https://elearn.urfu.ru/mod/page/view.php?id=9';
class Events{constructor(){this.events=new Map();}addEventListener(e,f){if(!this.events.has(e))this.events.set(e,new Set());this.events.get(e).add(f);}removeEventListener(e,f){this.events.get(e)?.delete(f);}emit(e,value={}){for(const f of this.events.get(e)||[])f(value);}}
function node(tag,children=[],attrs={}){return {nodeType:1,tagName:tag.toUpperCase(),childNodes:children,hidden:!!attrs.hidden,getAttribute:k=>attrs[k]??null,matches:s=>s.split(',').some(x=>x===tag||x==='[hidden]'&&attrs.hidden||x==='[aria-hidden="true"]'&&attrs['aria-hidden']==='true'||x[0]==='.'&&(attrs.class||'').split(' ').includes(x.slice(1))) };}
const txt=value=>({nodeType:3,nodeValue:value});
function document(main,{quiz=false,password=false}={}){return {title:'Lecture',querySelector:s=>s==='main,#region-main,.course-wrapper'?main:quiz||password?{}:null};}
test('lecture extraction excludes navigation, profiles, questions, hidden content and timers',()=>{
  const main=node('main',[node('nav',[txt('NAV PRIVATE')]),node('div',[txt('PROFILE PRIVATE')],{class:'userprofile'}),node('p',[txt('Visible lecture text')]),node('div',[txt('QUIZ PRIVATE')],{class:'que'}),node('div',[txt('TIMER DYNAMIC')],{class:'timer'}),node('div',[txt('HIDDEN PRIVATE')],{hidden:true}),node('form',[txt('FORM PRIVATE')]),node('script',[txt('SCRIPT PRIVATE')])]);
  assert.deepEqual(L.extractLecture(document(main),page),{url:page,title:'Lecture',text:'Visible lecture text',complete:true});
});
test('large lectures are marked incomplete and literal text keeps angle-bracket notation',()=>{
  assert.equal(L.extractLecture(document(node('main',[txt('C++ template <T> and a < b > c')])),page).text,'C++ template <T> and a < b > c');
  const large=L.extractLecture(document(node('main',[txt('x'.repeat(200001))])),page);assert.equal(large.complete,false);assert.equal(large.text.length,200000);
});
test('embedded text reads all visible HTML blocks once, outside the page shell',()=>{
  const first=node('div',[txt('First block'),txt('Nested text')]);
  const nested=node('div',[txt('Nested text')]);
  nested.parentElement={closest:()=>first};
  const hidden=node('div',[txt('Hidden answer')]);
  hidden.closest=()=>({});
  const second=node('div',[txt('Second block')]);
  const doc={...document(node('main',[txt('Navigation and layout')])),querySelectorAll:()=>[first,nested,hidden,second]};
  const frameURL='https://courses.openedu.ru/xblock/block-v1:test+ABC+2026+type@vertical+block@lecture';
  assert.equal(L.extractLecture(doc,frameURL,{embedded:true}).text,'First block Nested text Second block');
  assert.equal(L.extractLecture({...doc,querySelectorAll:()=>[]},frameURL,{embedded:true}),null);
});
test('SCORM control selection prefers continue and never falls back to close while it is disabled',()=>{
  const control=(innerText,disabled=false)=>({innerText,disabled,getAttribute:()=>null,closest:()=>null,getClientRects:()=>[{}]});
  const next=control('ПРОДОЛЖИТЬ ❯'), close=control('Закрыть'), start=control('Начать лекцию');
  const screen=(buttons,questions=[])=>L.scormScreen({querySelectorAll:selector=>{
    if(selector.startsWith('button,'))return buttons;
    if(selector.startsWith('input:not'))return questions;
    return [];
  }});
  assert.equal(screen([next,close]).next,next);
  assert.equal(screen([next,close]).finish,null);
  next.disabled=true;
  assert.equal(screen([next,close]).next,null);
  assert.equal(screen([next,close]).finish,null);
  assert.equal(screen([close]).finish,close);
  assert.equal(screen([start,close]).start,start);
  assert.equal(screen([start,close]).finish,null);
  assert.equal(screen([close],[control('')]).interactive,true);
});
test('SCORM launch recognizes localized sign-in label only inside the activity player form',()=>{
  const page=new URL('https://elearn.urfu.ru/mod/scorm/view.php?id=14');
  const enter={innerText:'Войти (открывается в новом окне)',getAttribute:()=>null,hasAttribute:()=>false,getClientRects:()=>[{}]};
  const preview={...enter,value:'browse',innerText:'Предпросмотр'};
  const form={action:page.origin+'/mod/scorm/player.php',querySelector:selector=>selector==='input[name="cm"]'?{value:'14'}:null,
    querySelectorAll:()=>[preview,enter]};
  const document={querySelectorAll:()=>[form],querySelector:()=>null};
  assert.equal(L.scormEntry(document,page),enter);
  form.action=page.origin+'/login/index.php';
  assert.equal(L.scormEntry(document,page),null);
  form.action=page.origin+'/mod/scorm/player.php';
  form.querySelector=selector=>selector==='input[name="cm"]'?{value:'14'}:{checked:true};
  assert.equal(L.scormEntry(document,page),null);
});
test('SCORM activation targets the visible button face and stops when another element covers it',()=>{
  class Event {constructor(type,init){this.type=type;this.x=init.clientX;}}
  const events=[];
  const face={isConnected:true,dispatchEvent:event=>events.push([event.type,event.x])};
  const doc={defaultView:{PointerEvent:Event,MouseEvent:Event},elementFromPoint:()=>face};
  const control={ownerDocument:doc,isConnected:true,closest:()=>null,scrollIntoView(){},
    getBoundingClientRect:()=>({left:10,width:20,top:0,height:10}),contains:el=>el===face};
  assert.equal(L.activateScormControl(control),true);
  assert.equal(L.activateScormControl(control,{pointer:true}),true);
  assert.deepEqual(events,[['click',20],['pointerdown',20],['mousedown',20],['pointerup',20],['mouseup',20]]);
  doc.elementFromPoint=()=>({});
  assert.equal(L.activateScormControl(control),false);
  assert.equal(events.length,5);
});
test('quiz, review, assignment and login pages are never lectures',()=>{
  const d=document(node('main',[txt('private')]));
  for(const url of ['https://elearn.urfu.ru/mod/quiz/review.php?attempt=2','https://elearn.urfu.ru/mod/assign/view.php?id=3','https://elearn.urfu.ru/login/index.php'])assert.equal(L.extractLecture(d,url),null);
  assert.equal(L.extractLecture(document(node('main',[txt('private')]),{quiz:true}),page),null);
});
function video(cues=[],{loaded=true,duration=100}={}){const track=new Events();Object.assign(track,{kind:'subtitles',language:'ru',cues});const el=new Events();Object.assign(el,{tagName:'VIDEO',duration,currentTime:duration,ended:true,textTracks:[track],querySelectorAll:()=>[{track,readyState:loaded?2:1,default:true,addEventListener(){},removeEventListener(){}}],play:async()=>{}});return el;}
test('captions sorted and deduplicated; missing tail or unloaded track is incomplete',()=>{
  const cues=[{startTime:90,endTime:100,text:' End '},{startTime:0,endTime:10,text:'<b>Start</b>'},{startTime:0,endTime:10,text:'<b>Start</b>'}];
  const result=L.collectCues(video(cues));assert.equal(result.text,'Start\nEnd');assert.equal(result.complete,true);assert.equal(result.cues.length,2);
  assert.equal(L.collectCues(video(cues,{loaded:false})).complete,false);
  assert.equal(L.collectCues(video(cues.slice(1))).complete,false);
  assert.equal(L.collectCues(video([])).complete,false);
});
test('native completion uses each ended event, never duration or initial ended property',()=>{
  const ended=[],one=video(),two=video();
  const a=L.watchMedia({type:'native',key:'a',element:one},{onEnded:k=>ended.push(k)}),b=L.watchMedia({type:'native',key:'b',element:two},{onEnded:k=>ended.push(k)});
  assert.deepEqual(ended,[]);one.emit('timeupdate');assert.deepEqual(ended,[]);
  one.emit('ended');one.emit('ended');assert.deepEqual(ended,['a']);two.emit('ended');assert.deepEqual(ended,['a','b']);
  a.cleanup();b.cleanup();one.emit('ended');assert.equal(ended.length,2);
});
test('Vimeo completion rejects spoofed origin/source and stops after cleanup',()=>{
  const view=new Events(),messages=[],contentWindow={postMessage:(...x)=>messages.push(x)},frame={ownerDocument:{defaultView:view},contentWindow};let ended=0;
  const watcher=L.watchMedia({type:'vimeo',key:'v',url:'https://player.vimeo.com/video/123',element:frame},{onEnded:()=>ended++});
  assert.equal(watcher.supported,true);assert.ok(messages.every(m=>m[1]==='https://player.vimeo.com'));
  view.emit('message',{origin:'https://evil.test',source:contentWindow,data:{event:'ended'}});
  view.emit('message',{origin:'https://player.vimeo.com',source:{},data:{event:'ended'}});assert.equal(ended,0);
  view.emit('message',{origin:'https://player.vimeo.com',source:contentWindow,data:'{"event":"ended"}'});assert.equal(ended,1);
  watcher.cleanup();view.emit('message',{origin:'https://player.vimeo.com',source:contentWindow,data:{event:'ended'}});assert.equal(ended,1);
});
test('YouTube and unknown players do not trust raw completion messages',()=>{
  for(const type of ['youtube','unknown'])assert.equal(L.watchMedia({type,key:type,element:{}},{}).supported,false);
});
