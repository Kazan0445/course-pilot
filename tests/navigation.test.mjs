import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const N=require('../extension/navigation.js');
const base='https://elearn.urfu.ru';
const courseURL=`${base}/course/view.php?id=6736`;
const activity=id=>`${base}/mod/quiz/view.php?id=${id}`;
test('normalization strips fragment and rejects unsafe schemes and credentials',()=>{
  assert.equal(N.normalizeURL('/mod/quiz/view.php?id=1#question',courseURL),activity(1));
  assert.equal(N.normalizeURL('javascript:alert(1)',courseURL),null);
  assert.equal(N.normalizeURL('https://user:pass@elearn.urfu.ru/x'),null);
});
test('ordered selection skips current, completed, unavailable, visited, and duplicates',()=>{
  const entries=[{url:activity(1)},{url:activity(2),completed:true},{url:activity(3),available:false},{url:activity(4)},{url:activity(5)},{url:activity(5)}];
  assert.equal(N.chooseNext({currentURL:activity(1),courseURL,entries,visited:[activity(4)+'#q']}).url,activity(5));
  assert.equal(N.chooseNext({currentURL:activity(1),courseURL,entries,visited:[activity(4),activity(5)]}),null);
});
test('visited does not imply completed',()=>{
  assert.equal(N.completion({visited:true}),false);
  assert.equal(N.completion({label:'Not completed'}),false);
  assert.equal(N.completion({label:'Mark as complete'}),false);
  assert.equal(N.completion({label:'Не выполнено'}),false);
  assert.equal(N.completion({label:'Выполнено'}),true);
  assert.equal(N.completion({completionState:'2'}),true);
});
test('Moodle installs in separate subdirectories keep distinct courses and activities',()=>{
  const root='https://lms.example/campus';
  const courseURL=root+'/course/view.php?id=42';
  const currentURL=root+'/mod/page/view.php?id=1';
  const next=root+'/mod/quiz/view.php?id=2';
  const document={body:{className:'path-mod course-42'},querySelectorAll:()=>[]};
  assert.equal(N.collect(document,{href:currentURL}).courseURL,courseURL);
  const entries=[{url:currentURL},{url:'https://lms.example/other/mod/quiz/view.php?id=2'},{url:next}];
  assert.equal(N.chooseNext({currentURL,courseURL,entries}).url,next);
});
test('Moodle activity status requires all criteria and reads course-index completion',()=>{
  const badge=(name,done)=>({getAttribute:key=>key==='aria-label'?name:null,classList:{contains:className=>done&&className==='alert-success'}});
  const list=rules=>({querySelectorAll:()=>rules});
  const viewed=badge('Выполнено: Просмотреть',true);
  const pending=badge('Надо сделать: Получить оценку',false);
  const graded=badge('Выполнено: Получить оценку',true);
  assert.equal(N.completionStatus(list([viewed,pending])),false);
  assert.equal(N.completionStatus(list([viewed,graded])),true);
  assert.equal(N.completionStatus(list([viewed]),{ignoreViewOnly:true}),null);
  const index={getAttribute:()=>null,querySelector:()=>({getAttribute:key=>key==='data-value'?'2':null})};
  assert.equal(N.completionStatus(index),true);
});
test('Moodle activity identity ignores presentation parameters when skipping visited entries',()=>{
  assert.equal(N.chooseNext({currentURL:activity(1)+'&forceview=1',courseURL,entries:[{url:activity(1)},{url:activity(2)},{url:activity(3)}],
    visited:[activity(2)+'&course=6736']}).url,activity(3));
});
test('starting in the middle continues forward instead of restarting earlier activities',()=>{
  const entries=[{url:activity(1)},{url:activity(2)},{url:activity(3)}];
  assert.equal(N.chooseNext({currentURL:activity(2),courseURL,entries}).url,activity(3));
  assert.equal(N.chooseNext({currentURL:activity(3),courseURL,entries}),null);
});
test('unknown scope, hostile URLs, different origin and course are rejected',()=>{
  assert.equal(N.chooseNext({currentURL:activity(1),entries:[{url:activity(2)}]}),null);
  assert.equal(N.chooseNext({currentURL:activity(1),courseURL,entries:[{url:'https://evil.test/mod/quiz/view.php?id=2'},{url:`${base}/admin/index.php`},{url:`${base}/mod/quiz/view.php?id=2&course=999`}]}),null);
  assert.equal(N.chooseNext({currentURL:`${base}/course/view.php?id=999`,courseURL,entries:[{url:activity(2)}]}),null);
});
test('Open edX selection requires same established course identifier',()=>{
  const edx='https://apps.openedu.ru/learning/course/course-v1:urfu+ABC+fall_2026';
  const opts={currentURL:edx+'/home',courseURL:edx+'/home',entries:[{url:edx.replace('+ABC+','+OTHER+')+'/unit/1'},{url:edx+'/unit/2'}]};
  assert.equal(N.chooseNext(opts).url,edx+'/unit/2');
  assert.equal(N.chooseNext({...opts,currentURL:edx.replace('+ABC+','+OTHER+')+'/unit/1'}),null);
});
function anchor(href,record={}){
  return {getAttribute:k=>k==='href'?href:null,textContent:record.title||'Quiz',closest:selector=>selector.startsWith('[hidden]')?null:{getAttribute:k=>k==='data-completionstate'?record.completionState:null,querySelector:()=>null}};
}
function doc(breadcrumbs=[],activities=[]){return {querySelectorAll:s=>s.startsWith('.breadcrumb')?breadcrumbs:activities};}
test('collector requires one unambiguous course and only returns actual listed links',()=>{
  const result=N.collect(doc([anchor(courseURL)],[anchor(activity(2)),anchor(activity(2)+'#q'),anchor('https://evil.test/mod/quiz/view.php?id=3'),anchor(activity(4),{completionState:'1'})]),{href:activity(1)});
  assert.equal(result.courseURL,courseURL);
  assert.equal(result.entries.length,2);
  assert.equal(result.entries[1].completed,true);
  assert.equal(N.collect(doc(),{href:activity(1)}).error,'missing_course');
  assert.equal(N.collect(doc([anchor(courseURL),anchor(`${base}/course/view.php?id=999`)]),{href:activity(1)}).error,'ambiguous_course');
});
test('OpenEdu follows the next section when only section links appear in the outline',()=>{
  const root='https://apps.openedu.ru/learning/course/course-v1:test+ABC+2026';
  const section=index=>root+'/block-v1:test+ABC+2026+type@sequential+block@'+index;
  const current=section(2)+'/block-v1:test+ABC+2026+type@vertical+block@last';
  assert.equal(N.chooseNext({currentURL:current,courseURL:root+'/home',entries:[{url:section(1)},{url:section(2)},{url:section(3)}]}).url,section(3));
});
test('OpenEdu outline picks learning units and ignores course tabs',()=>{
  const root='https://apps.openedu.ru/learning/course/course-v1:test+ABC+2026';
  const unit=root+'/block-v1:test+ABC+2026+type@sequential+block@unit';
  const result=N.collect(doc([],[anchor(root+'/progress'),anchor(unit)]),{href:root+'/home'});
  assert.deepEqual(result.entries.map(entry=>entry.url),[unit]);
});
test('actual course page establishes scope without a breadcrumb',()=>{
  const result=N.collect(doc([],[anchor(activity(2))]),{href:courseURL});
  assert.equal(result.courseURL,courseURL);assert.equal(result.entries[0].url,activity(2));
});
test('Moodle SCORM lectures are included in course order',()=>{
  const lecture=base+'/mod/scorm/view.php?id=176078';
  assert.equal(N.chooseNext({currentURL:courseURL,courseURL,entries:[{url:lecture},{url:activity(3)}]}).url,lecture);
});
