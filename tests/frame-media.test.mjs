import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
const source=await fs.readFile(new URL('../extension/frame-media.js',import.meta.url),'utf8');
class Video{
  constructor(){this.events=new Map();this.isConnected=true;this.currentSrc='https://cdn.example/video.mp4';this.currentTime=100;this.duration=100;this.ended=true;this.plays=0;}
  addEventListener(name,fn){if(!this.events.has(name))this.events.set(name,new Set());this.events.get(name).add(fn);}
  removeEventListener(name,fn){this.events.get(name)?.delete(fn);}
  emit(name,trusted=true){for(const fn of this.events.get(name)||[])fn({isTrusted:trusted});}
  async play(){this.plays++;this.emit('play');}
}
async function harness({top=false,allowed=true,cues=null}={}){
  const video=new Video(),messages=[],queries=[];let listener,poll;
  const window={};window.top=top?window:{};
  const sandbox={window,crypto:{randomUUID:()=> 'random'},location:{href:'https://player.example/embed/123'},document:{querySelectorAll:s=>{queries.push(s);return s==='video'?[video]:[];}},chrome:{runtime:{id:'own-extension',onMessage:{addListener:fn=>listener=fn},async sendMessage(m){messages.push(m);return allowed?{data:{allowed:true}}:{error:'Paused'};}}},setInterval(fn){poll=fn;},Date,Math,Map,Number,String,Promise};
  if(cues)sandbox.CoursePilotLearning={collectCues:()=>cues};
  vm.createContext(sandbox);vm.runInContext(source,sandbox);await new Promise(r=>setImmediate(r));
  const flush=()=>new Promise(r=>setImmediate(r));
  return {video,messages,queries,poll,listener,sandbox,flush,command:(m,sender={id:'own-extension'})=>new Promise(resolve=>listener(m,sender,resolve))};
}
test('main frame is excluded and second injection is idempotent',async()=>{
  const top=await harness({top:true});assert.equal(top.messages.length,0);assert.equal(top.listener,undefined);
  const h=await harness();const n=h.messages.length;vm.runInContext(source,h.sandbox);await h.flush();assert.equal(h.messages.length,n);
});
test('ready inventory reads only video elements; duration never infers completion',async()=>{
  const h=await harness();assert.ok(h.messages.length);assert.equal(h.messages[0].state,'ready');assert.equal(h.messages[0].hasMedia,true);
  assert.deepEqual(h.queries,['video']);h.poll();await h.flush();assert.ok(h.messages.every(m=>m.state==='ready'));
});
test('synthetic ended is ignored and trusted ended is reported',async()=>{
  const h=await harness();h.video.emit('ended',false);await h.flush();assert.equal(h.messages.some(m=>m.state==='ended'),false);
  h.video.emit('ended',true);await h.flush();assert.equal(h.messages.at(-1).state,'ended');
});
test('playback requires extension sender without a tab and an owned key',async()=>{
  const h=await harness(),key=h.messages[0].key;
  const message={target:'course-pilot-frame',type:'FRAME_PLAY',key,restart:true};
  assert.ok((await h.command(message,{id:'other'})).error);
  assert.ok((await h.command(message,{id:'own-extension',tab:{id:9}})).error);
  assert.ok((await h.command({...message,key:'unowned'})).error);assert.equal(h.video.plays,0);
  assert.equal((await h.command(message)).data.playing,true);assert.equal(h.video.plays,1);assert.equal(h.video.currentTime,0);
  assert.equal(h.video.muted,true);
});
test('rejected updates back off instead of flooding and incomplete captions are not sent',async()=>{
  const h=await harness({allowed:false,cues:{complete:false,text:'partial',source:'captions'}});const count=h.messages.length;
  h.video.emit('play');h.video.emit('pause');h.poll();await h.flush();assert.equal(h.messages.length,count);assert.equal(h.messages[0].captions,undefined);
});
test('only proven complete captions are attached',async()=>{
  const h=await harness({cues:{complete:true,text:'Full transcript',source:'captions:ru'}});assert.equal(h.messages[0].captions.text,'Full transcript');
});
