/* Inject only in user-authorized player frames; no page forms or credentials are read. */
(() => {
  'use strict';
  if(window.top===window||globalThis.__coursePilotFrame)return;
  globalThis.__coursePilotFrame=true;
  const videos=new Map();let count=0;
  const prefix=typeof crypto?.randomUUID==='function'?crypto.randomUUID():`${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const finite=value=>Number.isFinite(Number(value))?Number(value):null;
  function captions(video){
    try{
      const result=globalThis.CoursePilotLearning?.collectCues(video);
      return result?.complete?{text:result.text,complete:true,source:result.source}:null;
    }catch{return null;}
  }
  async function report(entry){
    if(entry.pending||Date.now()<entry.retryAfter||entry.video.isConnected===false)return;
    entry.pending=true;
    try{
      const video=entry.video;
      const message={type:'FRAME_MEDIA',key:entry.key,frameURL:location.href,source:String(video.currentSrc||video.src||'').slice(0,16000),state:entry.state,currentTime:finite(video.currentTime),duration:finite(video.duration),hasMedia:true};
      const cues=captions(video);if(cues)message.captions=cues;
      const response=await chrome.runtime.sendMessage(message);
      if(response?.error||response?.data?.allowed!==true)entry.retryAfter=Date.now()+2000;
    }catch{entry.retryAfter=Date.now()+2000;}
    finally{entry.pending=false;}
  }
  function bind(video){
    if(videos.has(video))return videos.get(video);
    const entry={video,key:`${prefix}:${++count}`,state:'ready',retryAfter:0,pending:false,listeners:[]};
    videos.set(video,entry);
    const listen=(event,callback)=>{video.addEventListener(event,callback);entry.listeners.push(()=>video.removeEventListener(event,callback));};
    listen('play',()=>{video.muted=true;entry.state='playing';report(entry);});
    listen('pause',()=>{if(entry.state!=='ended')entry.state='paused';report(entry);});
    listen('ended',event=>{
      // Native media events have isTrusted=true. dispatchEvent(new Event('ended')) never counts.
      if(event.isTrusted!==true)return;
      entry.state='ended';report(entry);
    });
    listen('emptied',()=>{entry.state='ready';report(entry);});
    listen('loadedmetadata',()=>{entry.state='ready';report(entry);});
    if(!video.paused&&!video.ended)video.muted=true;
    report(entry);return entry;
  }
  function poll(){
    for(const [video,entry]of videos){if(video.isConnected===false){entry.listeners.forEach(remove=>remove());videos.delete(video);}}
    for(const video of document.querySelectorAll('video')){const entry=bind(video);report(entry);}
  }
  chrome.runtime.onMessage.addListener((message,sender,reply)=>{
    if(message?.target!=='course-pilot-frame'||message.type!=='FRAME_PLAY')return;
    if(sender?.id!==chrome.runtime.id||sender.tab){reply({error:'Playback command source forbidden'});return;}
    const entry=[...videos.values()].find(record=>record.key===message.key);
    if(!entry||entry.video.isConnected===false){reply({error:'Video no longer available'});return;}
    (async()=>{
      if(message.restart===true){entry.video.currentTime=0;entry.state='ready';}
      entry.video.muted=true;
      await entry.video.play();
      entry.state='playing';report(entry);
      return {playing:true,key:entry.key};
    })().then(data=>reply({data}),error=>reply({error:String(error?.message||error).slice(0,500)}));
    return true;
  });
  setInterval(poll,2000);
  // A periodic scan also recovers after a rejected update; mutations only attach newly inserted videos.
  if(typeof MutationObserver==='function'){
    const observer=new MutationObserver(()=>{for(const video of document.querySelectorAll('video'))if(!videos.has(video))bind(video);});
    observer.observe(document.documentElement||document,{childList:true,subtree:true});
  }
  poll();
})();
