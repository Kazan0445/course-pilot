// Runs in the extension origin, never requests microphone or screen video.
const streams=new Map();
async function post(path,token,body,controller){
  const timer=setTimeout(()=>controller.abort(),30000);
  try{const response=await fetch('http://127.0.0.1:17863'+path,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/octet-stream'},body,signal:controller.signal});
  const result=await response.json();if(!response.ok)throw Error(result.error||'Ошибка сохранения аудио');return result;}finally{clearTimeout(timer);}
}
function drop(state){const active=state.recording;if(active){active.discarded=true;active.abort.abort();if(active.recorder.state!=='inactive')active.recorder.stop();state.recording=null;}state.finishing=null;}
async function stopRecording(state,discard=false){
  const active=state.recording;if(!active)return;
  if(active.recorder.state!=='inactive')await new Promise(resolve=>{active.recorder.addEventListener('stop',resolve,{once:true});active.recorder.stop();});
  await active.uploads;
  state.recording=null;
  if(active.error)throw Error(active.error);
  if(discard)return;
  if(!active.index)throw Error('Вкладка не вернула аудио');
}
async function disarm(tabId){
  const state=streams.get(tabId);if(!state)return;
  drop(state);state.stream.getTracks().forEach(track=>track.stop());await state.audio.close();streams.delete(tabId);
}
chrome.runtime.onMessage.addListener((m,sender,reply)=>{
  if(m.target!=='offscreen'||sender.id!==chrome.runtime.id||sender.tab)return;
  (async()=>{
    if(m.type==='ARM'){
      if(streams.has(m.tabId))return {armed:true};
      const stream=await navigator.mediaDevices.getUserMedia({audio:{mandatory:{chromeMediaSource:'tab',chromeMediaSourceId:m.streamId}},video:false});
      const audio=new AudioContext();audio.createMediaStreamSource(stream).connect(audio.destination);await audio.resume();
      streams.set(m.tabId,{stream,audio,recording:null});
      stream.getAudioTracks()[0]?.addEventListener('ended',()=>{disarm(m.tabId).catch(()=>{});chrome.runtime.sendMessage({type:'AUDIO_LOST',tabId:m.tabId}).catch(()=>{});},{once:true});
      return {armed:true};
    }
    if(m.type==='CHECK')return {armed:streams.has(m.tabId)};
    if(m.type==='DISARM'){await disarm(m.tabId);return {armed:false};}
    const state=streams.get(m.tabId);if(!state)throw Error('Звук вкладки не разрешён. Нажмите «Запустить» в панели расширения.');
    if(m.type==='BEGIN'){
      if(state.finishing&&!state.finishing.done)throw Error('Предыдущая запись ещё сохраняется');
      state.finishing=null;
      if(state.recording){if(state.recording.id===m.recordingId)return {recording:true};throw Error('Для вкладки уже идёт запись');}
      if(!MediaRecorder.isTypeSupported('audio/webm;codecs=opus'))throw Error('Браузер не поддерживает запись Opus');
      const recorder=new MediaRecorder(state.stream,{mimeType:'audio/webm;codecs=opus',audioBitsPerSecond:64000});
      const active={id:m.recordingId,recorder,index:0,uploads:Promise.resolve(),error:null,abort:new AbortController(),discarded:false};state.recording=active;
      recorder.ondataavailable=event=>{
        if(!event.data.size||active.discarded)return;
        const index=active.index++;
        active.uploads=active.uploads.then(()=>post(`/recordings/${active.id}/chunks/${index}`,m.token,event.data,active.abort)).catch(error=>{
          active.error=error.message;
          if(!active.discarded)chrome.runtime.sendMessage({type:'AUDIO_ERROR',tabId:m.tabId,message:error.message}).catch(()=>{});
          if(recorder.state!=='inactive')recorder.stop();
          throw error;
        });
        // Keep rejected uploads observed while preserving error for FINISH.
        active.uploads.catch(()=>{});
      };
      recorder.onerror=()=>{active.error='Ошибка MediaRecorder';};
      recorder.start(5000);return {recording:true};
    }
    if(m.type==='DROP'){drop(state);return {recording:false};}
    if(m.type==='FINISH'){
      if(!state.finishing){
        const finishing={done:false,error:null};state.finishing=finishing;
        stopRecording(state).then(()=>{finishing.done=true;},error=>{finishing.error=error.message;finishing.done=true;});
      }
      if(state.finishing.error)throw Error(state.finishing.error);
      return {recording:!state.finishing.done,flushed:state.finishing.done};
    }
    throw Error('Неизвестная команда записи');
  })().then(data=>reply({data}),error=>reply({error:error.message}));return true;
});
