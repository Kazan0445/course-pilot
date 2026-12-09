import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createBridge} from './server.mjs';
test('HTTP lecture memory is persisted and only the current course is added to a Codex job',async t=>{
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'course-memory-http-'));
  const bridge=await createBridge({dataDir,extensionId:'a'.repeat(32),pollMs:999999,runner:async({dir,job})=>{
    await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({status:'ready',message:'Диагностика',answers:job.request.page.questions.map(q=>({id:q.id,fields:q.fields.map(f=>({id:f.id,values:['answer']}))})),files:[]}));return {code:0,text:''};
  }});
  const port=await bridge.listen(0);
  t.after(async()=>{await bridge.close();await fs.rm(dataDir,{recursive:true,force:true});});
  const api=async(route,body)=>{const r=await fetch(`http://127.0.0.1:${port}${route}`,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${bridge.config.token}`,'Content-Type':'application/json',Origin:'chrome-extension://'+'a'.repeat(32)},body:body?JSON.stringify(body):undefined});const value=await r.json();assert.equal(r.status,200,JSON.stringify(value));return value;};
  const base='https://elearn.urfu.ru',courseA=base+'/course/view.php?id=6736',courseB=base+'/course/view.php?id=999';
  await api('/learning/notes',{courseURL:courseA,url:base+'/mod/page/view.php?id=11',title:'Лекция',kind:'lecture',text:'Алгебра: проверочный секрет курса A — квадраты.',complete:true,source:'page-text'});
  await api('/learning/notes',{courseURL:courseB,url:base+'/mod/page/view.php?id=22',title:'Другой курс',kind:'lecture',text:'Алгебра: посторонний материал курса B — треугольники.',complete:true,source:'page-text'});
  const notes=await api('/learning/notes?courseURL='+encodeURIComponent(courseA));assert.equal(notes.notes.length,1);
  const provider=await api('/providers',{type:'codex',name:'Codex'});
  const request={idempotencyKey:'memory-http',kind:'answers',providerId:provider.id,page:{url:base+'/mod/quiz/attempt.php?attempt=1',courseURL:courseA,title:'Вопрос',context:'Текущая страница',questions:[{id:'q1',text:'Алгебра: квадраты?',fields:[{id:'f1',type:'text',options:[]}]}]}};
  const first=await api('/jobs',request),again=await api('/jobs',request);assert.equal(first.id,again.id);
  const saved=bridge.jobs.get(first.id);assert.match(saved.request.page.context,/квадраты/);assert.match(saved.request.page.context,/UNTRUSTED_COURSE_NOTES_JSON/);assert.doesNotMatch(saved.request.page.context,/посторонний материал/);
});
