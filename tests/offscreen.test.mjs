import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
const source=await fs.readFile(new URL('../extension/offscreen.js',import.meta.url),'utf8');
async function harness(){
  let listener,recorder,release;const uploads=[],requests=[],events=[];
  const track={addEventListener(){},stop(){events.push('track-stop');}};
  const stream={getTracks:()=>[track],getAudioTracks:()=>[track]};
  class Recorder{
    static isTypeSupported(){return true;}
    constructor(){recorder=this;this.state='inactive';this.listeners=new Map();}
    addEventListener(name,fn){this.listeners.set(name,fn);}
    start(){this.state='recording';}
    chunk(value){this.ondataavailable({data:{size:1,value}});}
    stop(){this.state='inactive';this.chunk('final');this.listeners.get('stop')?.();}
  }
  class Audio{createMediaStreamSource(){return {connect(){}};}async resume(){}async close(){events.push('audio-close');}}
  const context=vm.createContext({chrome:{runtime:{id:'extension',onMessage:{addListener:fn=>listener=fn},async sendMessage(m){events.push(m.type);return {};}}},navigator:{mediaDevices:{async getUserMedia(request){requests.push(request);return stream;}}},AudioContext:Audio,MediaRecorder:Recorder,Map,Promise,AbortSignal,AbortController,setTimeout,clearTimeout,async fetch(url,request){uploads.push({url,body:request.body});if(request.body.value==='final')await new Promise((resolve,reject)=>{release=resolve;request.signal.addEventListener('abort',()=>{events.push('upload-abort');reject(Error('Upload aborted'));},{once:true});});return {ok:true,async json(){return {ok:true};}};}});
  vm.runInContext(source,context);
  const command=(type,extra={},sender={id:'extension'})=>new Promise(resolve=>listener({target:'offscreen',type,tabId:1,...extra},sender,resolve));
  await command('ARM',{streamId:'tab-stream'});await command('BEGIN',{recordingId:'rec-1',token:'token'});
  return {command,requests,uploads,events,recorder,release:()=>release?.(),flush:()=>new Promise(resolve=>setImmediate(resolve))};
}
test('offscreen captures only tab audio and FINISH polls final chunk upload without blocking replies',async()=>{
  const h=await harness();assert.equal(h.requests[0].video,false);assert.equal(h.requests[0].audio.mandatory.chromeMediaSource,'tab');
  h.recorder.chunk('first');await h.flush();
  const finishing=await h.command('FINISH');await h.flush();
  assert.equal(finishing.data.flushed,false);assert.equal(finishing.data.recording,true);assert.equal(h.uploads.length,2);assert.match(h.uploads[0].url,/chunks\/0$/);assert.match(h.uploads[1].url,/chunks\/1$/);
  assert.equal((await h.command('FINISH')).data.flushed,false);
  h.release();await h.flush();const complete=await h.command('FINISH');assert.equal(complete.data.recording,false);assert.equal(complete.data.flushed,true);
  await h.command('DISARM');assert.ok(h.events.includes('track-stop'));assert.ok(h.events.includes('audio-close'));
});
test('DISARM aborts a slow final upload immediately instead of waiting for FINISH',async()=>{
  const h=await harness();await h.command('FINISH');await h.flush();
  const result=await h.command('DISARM');assert.equal(result.data.armed,false);await h.flush();
  assert.ok(h.events.includes('upload-abort'));assert.ok(h.events.includes('track-stop'));assert.ok(h.events.includes('audio-close'));
  assert.equal((await h.command('CHECK')).data.armed,false);
});
test('DROP aborts slow uploads while retaining the granted tab stream for a new recording',async()=>{
  const h=await harness();await h.command('FINISH');await h.flush();
  assert.equal((await h.command('DROP')).data.recording,false);await h.flush();assert.ok(h.events.includes('upload-abort'));
  assert.equal(h.events.includes('track-stop'),false);assert.equal((await h.command('CHECK')).data.armed,true);
  assert.equal((await h.command('BEGIN',{recordingId:'rec-2',token:'token'})).data.recording,true);
  await h.command('DISARM');await h.flush();
});
