(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  root.CoursePilotNavigation=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function normalizeURL(value,base){
    try{
      if(typeof value!=='string'||!value.trim())return null;
      const u=new URL(value,base);
      if(u.protocol!=='https:'||u.username||u.password)return null;
      u.hash='';return u.href;
    }catch{return null;}
  }
  function practicumLessonURL(value){
    const url=normalizeURL(value);
    if(!url)return null;
    const {origin,pathname}=new URL(url);
    return origin==='https://practicum.yandex.ru'&&
      (pathname.startsWith('/trainer/')||/^\/learn\/.+\/lessons\/[^/]+\/?$/.test(pathname))?url:null;
  }
  function scopeOf(value){
    const normalized=normalizeURL(value);if(!normalized)return null;
    const u=new URL(normalized);
    const moodle=moodlePage(normalized);
    if(moodle?.path==='/course/view.php')return {type:'moodle',origin:u.origin,id:u.searchParams.get('id'),url:`${u.origin}${u.pathname}?id=${u.searchParams.get('id')}`};
    const m=u.pathname.match(/^\/learning\/course\/([^/]+)(?:\/|$)/)||u.pathname.match(/^\/courses\/([^/]+)\/courseware(?:\/|$)/)||u.pathname.match(/^\/courseware\/([^/]+)(?:\/|$)/);
    if(!m)return null;
    let id;try{id=decodeURIComponent(m[1]);}catch{return null;}
    if(!/^course-v1:[^/\s?#]+$/.test(id))return null;
    return {type:'edx',origin:u.origin,id,url:`${u.origin}/learning/course/${m[1]}/home`};
  }
  function moodlePage(value){
    const url=normalizeURL(value);if(!url)return null;
    const u=new URL(url);
    const match=u.pathname.match(/^(.*?)((?:\/course\/view\.php|\/mod\/[a-z][a-z0-9_]*\/(?:view|attempt|review|summary|player)\.php|\/pluginfile\.php\/\d+\/mod_scorm\/content\/.+))$/);
    if(!match)return null;
    const [,basePath,path]=match;
    const id=u.searchParams.get('id')||u.searchParams.get('attempt')||u.searchParams.get('cm');
    if(!path.startsWith('/pluginfile.php/')&&!/^\d+$/.test(path==='/course/view.php'?u.searchParams.get('id')||'':id||''))return null;
    return {origin:u.origin,basePath,path};
  }
  function completion(record){
    if(!record||typeof record!=='object')return false;
    if(record.completed===true)return true;
    if([1,2,3,'1','2','3'].includes(record.completionState))return true;
    const label=String(record.label||'').trim();
    if(/not\s+complete|incomplete|не\s+выполн|не\s+заверш|надо сделать|требуется|to do|отметить|mark\s+(?:as\s+)?complete/i.test(label))return false;
    return /^(?:completed|complete|done|выполнено|завершено|готово|пройдено)(?:\s|[.:!]|$)/i.test(label);
  }
  function completionStatus(container,{ignoreViewOnly=false}={}){
    if(!container)return null;
    const label=node=>node.getAttribute('aria-label')||node.getAttribute('title')||node.textContent?.trim()||'';
    const rules=Array.from(container.querySelectorAll?.('.automatic-completion-conditions [role="listitem"],[data-region="completionrequirements"] [role="listitem"]')||[]);
    if(rules.length){
      if(ignoreViewOnly&&rules.every(rule=>/^(?:done|готово|выполнено|завершено)\s*:\s*(?:view(?:ed)?|просмотреть|просмотрено|просмотр|просмотреть элемент)(?:\s*[.(]|\s*$)/iu.test(label(rule))))return null;
      return rules.every(rule=>rule.classList?.contains('alert-success')||completion({label:label(rule)}));
    }
    const node=container.querySelector('[data-completionstate],[data-completion-state],[data-for="cm_completion"][data-value]');
    const state=container.getAttribute('data-completionstate')??container.getAttribute('data-completion-state')??
      node?.getAttribute('data-completionstate')??node?.getAttribute('data-completion-state')??node?.getAttribute('data-value');
    if(/^[0-3]$/.test(state||''))return completion({completionState:state});
    const manual=container.querySelector('[data-action="toggle-manual-completion"][aria-pressed]');
    if(manual)return manual.getAttribute('aria-pressed')==='true';
    const marker=container.querySelector('.completion-info [aria-label],.completion-info [title],.completion-icon[aria-label],.completion-icon[title]');
    return marker?completion({label:label(marker)}):null;
  }
  function inScope(value,scope){
    const normalized=normalizeURL(value,scope.url);if(!normalized)return null;
    const u=new URL(normalized);if(u.origin!==scope.origin)return null;
    if(scope.type==='moodle'){
      const page=moodlePage(normalized);
      if(!page||page.basePath!==moodlePage(scope.url)?.basePath||!/^\/mod\/(?:page|quiz|assign|resource|url|book|lesson|lti|scorm)\/view\.php$/.test(page.path)||!/^\d+$/.test(u.searchParams.get('id')||''))return null;
      // A declared course parameter must agree; otherwise membership comes only from the collected course list.
      if(u.searchParams.has('course')&&u.searchParams.get('course')!==scope.id)return null;
      if(u.searchParams.has('courseid')&&u.searchParams.get('courseid')!==scope.id)return null;
    }else{
      const target=scopeOf(normalized);if(!target||target.id!==scope.id)return null;
      if(/^\/learning\/course\//.test(u.pathname) && !/^\/learning\/course\/[^/]+\/(?:block-v1:|block-v1%3A|unit\/|courseware\/)/i.test(u.pathname))return null;
    }
    return normalized;
  }
  function activityKey(value,scope){
    const url=scope?inScope(value,scope):null;
    if(!url||scope.type!=='moodle')return url;
    const activity=new URL(url);
    return activity.origin+activity.pathname+'?id='+activity.searchParams.get('id');
  }
  function chooseNext({currentURL,entries,visited=[],courseURL}={}){
    const scope=scopeOf(courseURL);const current=normalizeURL(currentURL);
    if(!scope||!current||new URL(current).origin!==scope.origin||!Array.isArray(entries))return null;
    const currentScope=scopeOf(current);
    if(currentScope&&(currentScope.type!==scope.type||currentScope.url!==scope.url))return null;
    const identity=value=>activityKey(value,scope)||normalizeURL(value,scope.url);
    const currentKey=identity(current);
    const seen=new Set(visited.map(v=>identity(typeof v==='string'?v:v?.url)).filter(Boolean));
    seen.add(currentKey);
    let currentIndex=entries.findIndex(entry=>identity(entry?.url)===currentKey);
    if(currentIndex<0&&scope.type==='edx'){
      const unitPath=value=>{try{return decodeURIComponent(new URL(value,scope.url).pathname).replace(/\/$/,'');}catch{return '';}};
      const activePath=unitPath(current);
      currentIndex=entries.findIndex(entry=>{
        const section=unitPath(entry?.url);
        return section&&activePath.startsWith(section+'/')&&section.includes('+type@sequential+');
      });
    }
    for(const entry of entries.slice(currentIndex<0?0:currentIndex+1)){
      if(!entry||entry.available===false||completion(entry))continue;
      const url=inScope(entry.url,scope);if(!url||seen.has(identity(url)))continue;
      return {...entry,url};
    }
    return null;
  }
  function collect(document,location){
    const current=normalizeURL(typeof location==='string'?location:location?.href);
    if(!current)return {courseURL:null,scope:null,entries:[],error:'invalid_location'};
    const origin=new URL(current).origin;
    const candidates=new Map();
    const currentMoodle=moodlePage(current);
    const add=value=>{const s=scopeOf(normalizeURL(value,current));if(s&&s.origin===origin&&(!currentMoodle||s.type==='moodle'&&moodlePage(s.url)?.basePath===currentMoodle.basePath))candidates.set(s.url,s);};
    add(current);
    for(const a of document.querySelectorAll('.breadcrumb a[href], nav[aria-label="breadcrumb"] a[href], nav[aria-label="Навигационная цепочка"] a[href]'))add(a.getAttribute('href'));
    const courseId=document.body?.className?.match(/(?:^|\s)course-(\d+)(?:\s|$)/)?.[1];
    if(currentMoodle&&courseId&&courseId!=='1')add(`${origin}${currentMoodle.basePath}/course/view.php?id=${courseId}`);
    if(candidates.size!==1)return {courseURL:null,scope:null,entries:[],error:candidates.size?'ambiguous_course':'missing_course'};
    const scope=[...candidates.values()][0];
    const links=document.querySelectorAll('main .activity a.aalink, #region-main .activity a.aalink, main .activityinstance a[href], #region-main .activityinstance a[href], main .activity-item a.aalink, #region-main .activity-item a.aalink, .courseindex-item a.courseindex-link, .activity-item .activityname a[href], #courseindex a[href*="/mod/"], #region-main [data-for="cmitem"] a[href], main .course-outline a[href], main .outline-item a[href], .course-outline-sidebar a[href], .courseware-sidebar a[href], [data-testid="course-outline-sidebar"] a[href], main .sequence a[href]');
    const courseLinks=scope.type==='edx' && /\/(?:home|outline)\/?$/.test(new URL(current).pathname) ? [...links,...document.querySelectorAll('main a[href]')] : links;
    const entries=new Map();
    for(const a of courseLinks){
      const url=inScope(normalizeURL(a.getAttribute('href'),current),scope);if(!url)continue;
      const container=a.closest('.activity,.activity-item,.courseindex-item,.outline-item,.sequence')||a;
      const status=completionStatus(container);
      const unavailable=!!a.closest('[hidden],[aria-disabled="true"],.activity-restrictions,.availabilityinfo.isrestricted')||a.getAttribute('aria-disabled')==='true'||container.getAttribute('data-available')==='false';
      const key=activityKey(url,scope);
      const previous=entries.get(key);
      if(previous){
        if(status!==null){previous.completed=previous.completed||status;previous.completionKnown=true;}
        previous.available ||= !unavailable;
      }else{
        entries.set(key,{url,title:(a.textContent||'').replace(/\s+/g,' ').trim(),completed:status===true,completionKnown:status!==null,available:!unavailable});
      }
    }
    return {courseURL:scope.url,scope,entries:[...entries.values()],error:null};
  }
  return {normalizeURL,practicumLessonURL,moodlePage,completion,completionStatus,activityKey,chooseNext,collect,scopeOf,inScope};
});
