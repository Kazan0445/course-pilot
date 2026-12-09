(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;root.CoursePilotLearning=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const LIMIT=200000;
  const OMIT='nav,header,footer,aside,form,input,textarea,select,button,script,style,noscript,template,iframe,video,audio,track,.que,.problem,.problem-block,.openassessment__response,.userprofile,.usermenu,.sidebar,.block,#quiz-timer,.quiz-timer,.timer,[role="timer"],[aria-live],.captions,.caption,.vjs-text-track-display,.ytp-caption-window-container,[hidden],[aria-hidden="true"],.sr-only,.visually-hidden';
  function clean(value){return String(value||'').replace(/<[^>]*>/g,'').replace(/\s+/g,' ').trim();}
  function plain(value){return String(value||'').replace(/\s+/g,' ').trim();}
  function hidden(el){
    if(el.hidden||el.getAttribute?.('aria-hidden')==='true')return true;
    const view=el.ownerDocument?.defaultView;
    if(view?.getComputedStyle){const s=view.getComputedStyle(el);if(s.display==='none'||s.visibility==='hidden'||s.visibility==='collapse')return true;}
    return false;
  }
  function extractLecture(document,location,{omitHeadings=false,embedded=false,bodyFallback=false}={}){
    let url;try{url=new URL(typeof location==='string'?location:location?.href);if(url.protocol!=='https:'||url.username||url.password)return null;}catch{return null;}
    if(/\/(?:mod\/(?:quiz|assign)\/|login(?:\/|\.)|signin(?:\/|$)|sign_in(?:\/|$)|auth\/)/i.test(url.pathname))return null;
    if(document.querySelector('input[type="password"],.que,.problem,.problem-block,.openassessment__response,.xblock-student_view-capa,.xblock-v1-student_view-capa,[data-block-type="problem"],.submissionstatustable,#quiz-review-form'))return null;
    const blocks='.xblock-student_view-html,.xblock-v1-student_view-html,.html-xblock,[data-block-type="html"]';
    const roots=embedded
      ? Array.from(document.querySelectorAll(blocks)).filter(el=>!el.parentElement?.closest(blocks))
      : [document.querySelector('main,#region-main,.course-wrapper')||(bodyFallback?document.body:null)];
    const chunks=[];let length=0,truncated=false;
    function walk(node){
      if(length>=LIMIT){truncated=true;return;}
      if(node.nodeType===3){const value=plain(node.nodeValue);if(value){chunks.push(value);length+=value.length+1;if(length>LIMIT+1)truncated=true;}return;}
      if(node.nodeType!==1)return;
      if(node.matches?.(OMIT)||hidden(node))return;
      if(omitHeadings&&node.matches?.('h1,h2,h3,h4,h5,h6,[role="heading"],.video-controls,.vjs-control-bar,.sequence-nav'))return;
      for(const child of node.childNodes||[])walk(child);
    }
    for(const root of roots){
      if(root&&!root.closest?.('[hidden],[aria-hidden="true"]'))walk(root);
    }
    const text=chunks.join(' ').replace(/\s+/g,' ').trim().slice(0,LIMIT);
    if(!text)return null;
    url.hash='';return {url:url.href,title:plain(document.title).slice(0,1000),text,complete:!truncated};
  }
  function scormLabel(element){
    return plain(element.getAttribute('aria-label')||element.innerText||element.textContent||element.value)
      .toLowerCase().replace(/\s*\([^)]*(?:новом окне|new window)[^)]*\)$/iu,'').replace(/[\s.!…>›»→➜❯]+$/u,'').trim();
  }
  const scormStartLabel=/^(?:войти|войти в лекцию|начать(?: лекцию| просмотр(?: лекции)?)?|открыть лекцию|enter(?: lecture)?|start(?: (?:the )?lecture)?|begin(?: lecture)?)$/u;
  function scormScreen(document){
    const visible=element=>!hidden(element)&&element.getClientRects().length>0&&
      !element.closest('[hidden],[aria-hidden="true"],[inert]');
    const documents=[document];
    let embedded=false;
    for(const doc of documents){
      for(const frame of Array.from(doc.querySelectorAll('iframe,object,embed')).filter(visible)){
        const child=frame.contentDocument;
        if(child?.readyState==='complete'&&child.URL!=='about:blank'&&documents.length<8&&!documents.includes(child)){
          documents.push(child);
        }else embedded=true;
      }
    }
    const find=selector=>documents.flatMap(doc=>Array.from(doc.querySelectorAll(selector)).filter(visible));
    const controls=find('button,a[href],[role="button"],input[type="button"],input[type="submit"],[tabindex][aria-label],.btn,.button')
      .filter(el=>!el.parentElement?.closest('button,a[href],[role="button"],[tabindex][aria-label],.btn,.button'));
    const enabled=element=>!element.disabled&&element.getAttribute('aria-disabled')!=='true';
    const start=controls.filter(el=>scormStartLabel.test(scormLabel(el)));
    const next=controls.filter(el=>/^(?:продолжить|далее|следующ(?:ая часть|ий слайд|ая страница)|continue|next(?: slide| page)?)$/u.test(scormLabel(el)));
    const finish=controls.filter(el=>/^(?:закрыть лекцию|завершить лекцию|close lecture|finish lecture)$/u.test(scormLabel(el))||
      /^(?:закрыть|close)$/iu.test(plain(el.innerText||el.textContent||el.value)));
    const questions=find('input:not([type]),input[type="radio"],input[type="checkbox"],input[type="text"],input[type="number"],textarea,select,[role="radio"],[role="checkbox"],[contenteditable="true"]');
    const answer=controls.filter(el=>enabled(el)&&/^(?:ответить|проверить(?: ответ)?|отправить(?: ответ)?|ответить на вопрос|подтвердить ответ|check answer|submit(?: answer)?)$/u.test(scormLabel(el)));
    return {
      interactive:questions.some(el=>enabled(el)&&!el.readOnly)||answer.length>0,
      submit:answer.length===1?answer[0]:null,
      feedback:find('[aria-busy="true"],[data-correctness],.question-feedback,.quiz-feedback,.feedback[role="alert"]').length>0,
      media:find('video,audio'),
      documents,embedded,
      start:start.length===1&&enabled(start[0])?start[0]:null,
      next:next.length===1&&enabled(next[0])?next[0]:null,
      finish:!start.length&&!next.length&&finish.length===1&&enabled(finish[0])?finish[0]:null,
    };
  }
  function activateScormControl(control,{pointer=false}={}){
    const document=control.ownerDocument;
    const view=document.defaultView;
    if(!control.isConnected||control.disabled||control.closest('[aria-disabled="true"],[inert]'))return false;
    control.scrollIntoView({block:'nearest',inline:'nearest'});
    const rect=control.getBoundingClientRect();
    const clientX=rect.left+rect.width/2;
    const clientY=rect.top+rect.height/2;
    const target=document.elementFromPoint(clientX,clientY);
    if(!target||!control.contains(target))return false;
    const event={bubbles:true,cancelable:true,composed:true,view,clientX,clientY,button:0,detail:1};
    if(!pointer){
      target.dispatchEvent(new view.MouseEvent('click',event));
      return true;
    }
    if(view.PointerEvent){
      target.dispatchEvent(new view.PointerEvent('pointerdown',{...event,buttons:1,pointerId:1,pointerType:'mouse',isPrimary:true}));
    }
    if(target.isConnected)target.dispatchEvent(new view.MouseEvent('mousedown',{...event,buttons:1}));
    if(target.isConnected&&view.PointerEvent){
      target.dispatchEvent(new view.PointerEvent('pointerup',{...event,buttons:0,pointerId:1,pointerType:'mouse',isPrimary:true}));
    }
    if(target.isConnected)target.dispatchEvent(new view.MouseEvent('mouseup',{...event,buttons:0}));
    return true;
  }
  function scormEntry(document,page){
    const id=page.searchParams.get('id');
    const playerPath=page.pathname.replace(/\/view\.php$/,'/player.php');
    const forms=Array.from(document.querySelectorAll('#scormviewform,form[action*="/mod/scorm/player.php"]')).filter(form=>{
      const target=new URL(form.action,page.href);
      if(target.origin!==page.origin||target.pathname!==playerPath||target.searchParams.has('newattempt'))return false;
      const cm=form.querySelector('input[name="cm"]')?.value||target.searchParams.get('cm');
      return !cm||cm===id;
    });
    if(forms.length>1)return null;
    const form=forms[0];
    if(form?.querySelector('[name="newattempt"]:checked,[name="newattempt"][type="hidden"]'))return null;
    const root=form||document.querySelector('#region-main,main');
    if(!root)return null;
    const controls=Array.from(root.querySelectorAll(form?'button,input[type="submit"],input[type="button"]':'a[href]')).filter(control=>{
      if(control.disabled||hidden(control)||control.getClientRects().length===0||control.getAttribute('aria-disabled')==='true')return false;
      if(form){
        const override=control.hasAttribute('formaction')&&new URL(control.formAction,page.href);
        if(override&&(override.origin!==page.origin||override.pathname!==playerPath||override.searchParams.has('newattempt')))return false;
        return control.value!=='browse'&&(control.id==='n'||control.name==='mode'&&control.value==='normal'||scormStartLabel.test(scormLabel(control)));
      }
      const target=new URL(control.href,page.href);
      return target.origin===page.origin&&target.pathname===playerPath&&target.searchParams.get('cm')===id&&
        !target.searchParams.has('newattempt')&&scormStartLabel.test(scormLabel(control));
    });
    return controls.length===1?controls[0]:null;
  }
  function collectCues(video){
    const tracks=Array.from(video.textTracks||[]).filter(t=>['captions','subtitles'].includes(t.kind));
    const elements=Array.from(video.querySelectorAll?.('track')||[]);
    const rank=t=>/^ru(?:-|$)/i.test(t.language||'')?0:elements.some(e=>e.track===t&&e.default)?1:t.mode==='showing'?2:3;
    tracks.sort((a,b)=>rank(a)-rank(b));
    let selected=null;
    for(const track of tracks){
      let raw;try{raw=Array.from(track.cues||[]);}catch{continue;}
      const seen=new Set();
      const cues=raw.filter(c=>Number.isFinite(c.startTime)&&Number.isFinite(c.endTime)&&c.startTime>=0&&c.endTime>=c.startTime).sort((a,b)=>a.startTime-b.startTime||a.endTime-b.endTime).map(c=>({start:c.startTime,end:c.endTime,text:clean(c.text)})).filter(c=>{const id=`${c.start}:${c.end}:${c.text}`;if(!c.text||seen.has(id))return false;seen.add(id);return true;});
      if(!cues.length)continue;
      const trackElement=elements.find(e=>e.track===track);
      const duration=Number(video.duration),tolerance=Math.max(15,duration*.1);
      const last=cues[cues.length-1].end;
      const complete=trackElement?.readyState===2&&Number.isFinite(duration)&&duration>0&&Math.abs(duration-last)<=tolerance&&cues[0].start<=tolerance;
      const fullText=cues.map(c=>c.text).join('\n');
      selected={text:fullText.slice(0,LIMIT),complete:!!complete&&fullText.length<=LIMIT,source:`captions:${track.language||track.label||'und'}`,cues};
      // A selected-language track is useful even when still incomplete; do not switch languages silently.
      break;
    }
    return selected||{text:'',complete:false,source:'none',cues:[]};
  }
  const keys=new WeakMap();let nextKey=1;
  function identify(element,base){
    const raw=element.currentSrc||element.getAttribute?.('src')||element.src||element.querySelector?.('source[src]')?.getAttribute('src');
    let url='';try{if(raw)url=new URL(raw,base).href;}catch{}
    const tag=String(element.tagName||element.nodeName||'').toLowerCase();let type=tag==='video'?'native':'unknown';
    if(tag==='iframe'&&url){const u=new URL(url);if(u.protocol==='https:'){
      if(['www.youtube.com','youtube.com','www.youtube-nocookie.com','youtube-nocookie.com'].includes(u.hostname)&&/^\/embed\/[^/]+/.test(u.pathname))type='youtube';
      if(u.hostname==='player.vimeo.com'&&/^\/video\/\d+(?:\/|$)/.test(u.pathname))type='vimeo';
    }}
    if(!keys.has(element))keys.set(element,`media-${nextKey++}`);
    return {type,key:keys.get(element),url,element};
  }
  function inventory(document,location){
    const base=typeof location==='string'?location:location?.href;
    const main=document.querySelector('main,#region-main,.course-wrapper');if(!main)return [];
    return Array.from(main.querySelectorAll('video,iframe')).filter(el=>!hidden(el)&&!el.closest?.('nav,aside,.userprofile,.usermenu,[hidden],[aria-hidden="true"]')).map(el=>identify(el,base));
  }
  function isVideoOnly(document,location,visible){
    const media=inventory(document,location).filter(item=>visible(item.element));
    return media.length>0 && media.every(item=>item.type!=='unknown')
      && !extractLecture(document,location,{omitHeadings:true});
  }
  function watchMedia(media,{onEnded=()=>{},onTranscript=()=>{},onState=()=>{}}={}){
    let closed=false,ended=false;const el=media.element;const removers=[];
    const finish=()=>{if(!closed&&!ended){ended=true;onEnded(media.key);}};
    const listen=(target,event,callback)=>{target.addEventListener(event,callback);removers.push(()=>target.removeEventListener(event,callback));};
    const cleanup=()=>{if(closed)return;closed=true;for(const remove of removers)remove();};
    if(media.type==='native'){
      const transcript=()=>{if(!closed)onTranscript(collectCues(el));};
      listen(el,'ended',event=>{if(event?.isTrusted!==false)finish();});listen(el,'loadedmetadata',transcript);listen(el,'loadeddata',transcript);
      listen(el,'play',()=>{if(!closed)onState('playing');});listen(el,'pause',()=>{if(!closed)onState('paused');});
      for(const track of Array.from(el.querySelectorAll?.('track')||[]))listen(track,'load',transcript);
      for(const track of Array.from(el.textTracks||[]))if(track.addEventListener)listen(track,'cuechange',transcript);
      for(const track of Array.from(el.textTracks||[]))if(['captions','subtitles'].includes(track.kind)&&track.mode==='disabled')track.mode='hidden';
      transcript();
      // Do not infer completion from duration/currentTime or dispatch synthetic ended events.
      return {supported:true,play:()=>closed?Promise.reject(Error('Watcher closed')):Promise.resolve(el.play()),cleanup};
    }
    if(media.type==='vimeo'){
      const url=new URL(media.url),origin=url.origin,view=el.ownerDocument?.defaultView;
      if(!view||origin!=='https://player.vimeo.com'||!el.contentWindow)return {supported:false,play:()=>Promise.reject(Error('Unsupported player')),cleanup};
      const send=(method,value)=>{if(!closed)el.contentWindow.postMessage(value===undefined?{method}:{method,value},origin);};
      const subscribe=()=>{send('addEventListener','ended');send('addEventListener','play');send('addEventListener','pause');};
      listen(view,'message',event=>{
        if(closed||event.source!==el.contentWindow||event.origin!==origin)return;
        let data=event.data;try{if(typeof data==='string')data=JSON.parse(data);}catch{return;}
        if(!data||typeof data!=='object')return;
        if(data.event==='ready'||data.method==='ping'){subscribe();onState('ready');}
        if(data.event==='ended')finish();
        if(data.event==='play')onState('playing');if(data.event==='pause')onState('paused');
      });
      send('ping');subscribe();
      return {supported:true,play:()=>{if(closed)return Promise.reject(Error('Watcher closed'));send('play');return Promise.resolve();},cleanup};
    }
    // YouTube's supported public API requires loading remote iframe_api code. No undocumented raw-message completion protocol is trusted here.
    return {supported:false,play:()=>Promise.reject(Error('Unsupported player')),cleanup};
  }
  return {extractLecture,scormEntry,scormScreen,activateScormControl,collectCues,inventory,identify,isVideoOnly,watchMedia};
});
