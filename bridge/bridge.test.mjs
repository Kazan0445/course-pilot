import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createBridge, validatePage, validateResult, retryDelay, isRateLimit, resolveCodex } from './server.mjs';

const extensionId = 'a'.repeat(32);
const request = () => ({ idempotencyKey: 'test-1', kind: 'answers', page: { url: 'https://elearn.urfu.ru/mod/quiz/attempt.php?id=1', title: 'Тест', context: 'Видимый текст', questions: [{ id: 'q1', text: '2+2?', fields: [{ id: 'f1', type: 'radio', options: [{ value: 'a', text: '4' }, { value: 'b', text: '5' }] }] }] } });
const ready = () => ({ status: 'ready', message: 'Готово', answers: [{ id: 'q1', fields: [{ id: 'f1', values: ['a'] }] }], files: [] });

test('Codex desktop executable is discovered when it is missing from PATH',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'course-codex-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const exe=path.join(dir,'OpenAI','Codex','bin','test-version','codex.exe');
  await fs.mkdir(path.dirname(exe),{recursive:true});await fs.writeFile(exe,'stub');
  assert.equal(await resolveCodex({env:{LOCALAPPDATA:dir},platform:'win32',home:dir}),exe);
  assert.equal(await resolveCodex({env:{CODEX_EXE:'custom.exe'},platform:'win32',home:dir}),'custom.exe');
});

async function fixture(t, {config,...options} = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'course-pilot-test-'));
  if(config)await fs.writeFile(path.join(dir,'config.json'),JSON.stringify({token:'0'.repeat(64),...config}));
  const bridge = await createBridge({ dataDir: dir, extensionId, autoStart: false, pollMs: 999999, ...options });
  const port = await bridge.listen(0);
  let providerId;
  const api = async (route, method = 'GET', body, headers = {}) => {
    if(route==='/jobs'&&options.runner&&!body.providerId){
      providerId ||= (await api('/providers','POST',{type:'codex',name:'Codex'})).body.id;
      body={...body,providerId};
    }
    const response = await fetch(`http://127.0.0.1:${port}${route}`, { method, headers: { Authorization: `Bearer ${bridge.config.token}`, Origin: `chrome-extension://${extensionId}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  t.after(async () => { await bridge.close(); await fs.rm(dir, { recursive: true, force: true }); });
  return { bridge, dir, api, port };
}

test('course input rejects other hosts and strips extra credentials', () => {
  const input = request(); input.cookies = 'secret'; input.page.cookies = 'secret';
  assert.equal(validatePage(input).cookies, undefined);
  assert.equal(validatePage(input).page.cookies, undefined);
  input.page.url = 'https://elearn.urfu.ru.attacker.test/';
  assert.throws(() => validatePage(input), /host/);
  input.page.url = 'https://user:password@elearn.urfu.ru/';
  assert.throws(() => validatePage(input), /host/);
});

test('the bridge accepts a standard quiz on another Moodle host under the same course installation',()=>{
  const input=request();
  input.page.url='https://lms.example/campus/mod/quiz/attempt.php?attempt=3&sesskey=private';
  input.page.courseURL='https://lms.example/campus/course/view.php?id=42';
  assert.equal(validatePage(input).page.url,'https://lms.example/campus/mod/quiz/attempt.php?attempt=3');
  input.page.courseURL='https://lms.example/other/course/view.php?id=42';
  assert.throws(()=>validatePage(input));
});

test('result validation rejects unknown answers, incomplete ready and missing artifacts', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'course-result-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, 'artifacts'));
  const bad = ready(); bad.answers[0].fields[0].values = ['not-on-page'];
  await assert.rejects(validateResult(bad, request(), dir), /option/);
  await assert.rejects(validateResult({ ...ready(), answers: [] }, request(), dir), /Incomplete/);
  await assert.rejects(validateResult(ready(), { ...request(), kind: 'artifact' }, dir), /without a file/);
  await fs.writeFile(path.join(dir, 'outside.txt'), 'private');
  await assert.rejects(validateResult({ ...ready(), files: [{ path: 'outside.txt', mime: 'text/plain' }] }, request(), dir), /outside/);
  await assert.rejects(validateResult({ ...ready(), files: [{ path: 'artifacts/missing.txt', mime: 'text/plain' }] }, request(), dir), /ENOENT/);
  await fs.writeFile(path.join(dir, 'artifacts', 'answer.txt'), 'Ответ');
  const result = await validateResult({ ...ready(), files: [{ path: 'artifacts/answer.txt', mime: 'text/plain' }] }, request(), dir);
  assert.equal(result.files[0].sha256.length, 64);
  await assert.rejects(validateResult({ ...ready(), answers: [], files: [{ path: 'artifacts/answer.txt', mime: 'text/plain' }] }, { ...request(), kind: 'artifact' }, dir), /Incomplete/);
  const emptyTextRequest = request(); emptyTextRequest.page.questions[0].fields[0].type = 'text';
  const empty = ready(); empty.answers[0].fields[0].values = ['   '];
  await assert.rejects(validateResult(empty, emptyTextRequest, dir), /Incomplete/);
});

test('artifact directory junction cannot redirect validation outside job', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'course-junction-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const job = path.join(dir, 'job'), outside = path.join(dir, 'outside');
  await fs.mkdir(job); await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'answer.txt'), 'private');
  await fs.symlink(outside, path.join(job, 'artifacts'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(validateResult({ ...ready(), files: [{ path: 'artifacts/answer.txt', mime: 'text/plain' }] }, request(), job), /Symlink artifacts root/);
});

test('explicit empty checkbox selection is complete but omitted checkbox field is not', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'course-checkbox-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, 'artifacts'));
  const input = request(); input.page.questions[0].fields[0].type = 'checkbox';
  const answer = ready(); answer.answers[0].fields[0].values = [];
  const validated = await validateResult(answer, input, dir);
  assert.deepEqual(validated.answers[0].fields[0].values, []);
  answer.answers[0].fields = [];
  await assert.rejects(validateResult(answer, input, dir), /Incomplete/);
});

test('bridge rejects unauthenticated requests, foreign origin and DNS rebinding host', async t => {
  const { api, port, bridge } = await fixture(t);
  assert.equal((await api('/health')).status, 200);
  assert.equal((await api('/health', 'GET', undefined, { Authorization: '' })).status, 401);
  assert.equal((await api('/health', 'GET', undefined, { Origin: 'https://elearn.urfu.ru' })).status, 403);
  const status = await new Promise((resolve, reject) => {
    const req = http.get({ hostname: '127.0.0.1', port, path: '/health', headers: { Host: 'attacker.test', Authorization: `Bearer ${bridge.config.token}` } }, res => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
  });
  assert.equal(status, 403);
});

test('idempotent request creates exactly one job and rejects reuse with different data', async t => {
  let calls = 0;
  const { api, bridge } = await fixture(t, { runner: async ({ dir }) => { calls++; await fs.writeFile(path.join(dir, 'result.json'), JSON.stringify(ready())); return { code: 0, text: '' }; } });
  const input = request();
  const first = await api('/jobs', 'POST', input);
  const second = await api('/jobs', 'POST', input);
  assert.equal(first.body.id, second.body.id);
  input.page.title = 'different';
  assert.equal((await api('/jobs', 'POST', input)).status, 400);
  for (let n = 0; n < 30 && bridge.jobs.get(first.body.id).status !== 'ready'; n++) await new Promise(r => setTimeout(r, 10));
  assert.equal(bridge.jobs.size, 1); assert.equal(calls, 1);
  assert.equal((await api(`/jobs/${first.body.id}`)).body.status, 'ready');
});

test('a timed-out answer job releases the queue for the next job', async t => {
  let calls=0;
  const {api,bridge}=await fixture(t,{answerTimeoutMs:50,runner:async({dir,signal})=>{
    if(++calls===1)await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
    await fs.writeFile(path.join(dir,'result.json'),JSON.stringify(ready()));
    return {code:0,text:''};
  }});
  const first=(await api('/jobs','POST',request())).body;
  const second=(await api('/jobs','POST',{...request(),idempotencyKey:'test-2'})).body;
  for(let n=0;n<40&&bridge.jobs.get(first.id).status!=='error';n++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(bridge.jobs.get(first.id).status,'error');
  for(let n=0;n<40&&bridge.jobs.get(second.id).status!=='ready';n++){
    await bridge.tick();
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.equal(bridge.jobs.get(second.id).status,'ready');
});

test('Codex uses the configured system route except on the exact Practicum origin with its own proxy',async t=>{
  const proxy='http://127.0.0.1:10891';
  const calls=new Map();
  const {api,bridge}=await fixture(t,{config:{practicumCodexProxy:proxy,codexUseSystemRoute:true},runner:async({dir,job,proxy,useSystemRoute})=>{
    calls.set(job.request.idempotencyKey,{proxy,useSystemRoute});
    await fs.writeFile(path.join(dir,'result.json'),JSON.stringify(ready()));
    return {code:0,text:''};
  }});
  const practicum='https://practicum.yandex.ru/learn/demo/lessons/quiz/';
  const nonCodex=(await api('/providers','POST',{type:'claude',name:'Claude'})).body.id;
  for(const [id,url,expected,providerId] of [
    ['practicum',practicum,{proxy,useSystemRoute:false}],
    ['other-site','https://elearn.urfu.ru/mod/quiz/attempt.php',{proxy:undefined,useSystemRoute:true}],
    ['lookalike','https://practicum.yandex.ru.example/learn/demo/lessons/quiz/',{proxy:undefined,useSystemRoute:true}],
    ['other-model',practicum,{proxy:undefined,useSystemRoute:false},nonCodex]
  ]){
    const input=request();
    const response=await api('/jobs','POST',{...input,idempotencyKey:id,generic:true,providerId,page:{...input.page,url}});
    assert.equal(response.status,200);
    for(let n=0;n<40&&bridge.jobs.get(response.body.id).status!=='ready';n++){
      await bridge.tick();
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.equal(bridge.jobs.get(response.body.id).status,'ready');
    assert.ok(calls.has(id));
    assert.deepEqual(calls.get(id),expected);
  }
});

test('rate limit is persisted, manual retry respects reset and saved thread is reused', async t => {
  let clock = 1000000, calls = 0;
  const { api, bridge, dir } = await fixture(t, { now: () => clock, runner: async ({ dir, job, onThread }) => {
    calls++;
    if (calls === 1) { await onThread('abc-123'); return { code: 1, text: 'usage limit reached; retry-after: 7200' }; }
    assert.equal(job.threadId, 'abc-123');
    await fs.writeFile(path.join(dir, 'result.json'), JSON.stringify(ready())); return { code: 0, text: '' };
  } });
  const posted = await api('/jobs', 'POST', request());
  const job = bridge.jobs.get(posted.body.id);
  for (let n = 0; n < 30 && job.status !== 'waiting_limit'; n++) await new Promise(r => setTimeout(r, 10));
  assert.equal(job.status, 'waiting_limit'); assert.equal(job.nextRun, clock + 7200000);
  const persisted = JSON.parse(await fs.readFile(path.join(dir, 'jobs', job.id, 'job.json')));
  assert.equal(persisted.threadId, 'abc-123');
  await api(`/jobs/${job.id}/retry`, 'POST'); await bridge.tick(); assert.equal(calls, 1);
  clock = job.nextRun; await bridge.tick(); assert.equal(calls, 2); assert.equal(job.status, 'ready');
});

test('cancelled running job cannot apply late result', async t => {
  let finish;
  const gate = new Promise(resolve => { finish = resolve; });
  const { api, bridge } = await fixture(t, { runner: async ({ dir }) => { await gate; await fs.writeFile(path.join(dir, 'result.json'), JSON.stringify(ready())); return { code: 0, text: '' }; } });
  const posted = await api('/jobs', 'POST', request()); const id = posted.body.id;
  for (let n = 0; n < 30 && bridge.jobs.get(id).status !== 'running'; n++) await new Promise(r => setTimeout(r, 10));
  await api(`/jobs/${id}/cancel`, 'POST');
  assert.equal((await api(`/jobs/${id}/retry`, 'POST')).status, 400);
  finish();
  await new Promise(r => setTimeout(r, 30));
  assert.equal(bridge.jobs.get(id).status, 'cancelled'); assert.equal(bridge.jobs.get(id).result, undefined);
});

test('restart recovers running jobs but preserves rate-limit schedule', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'course-recovery-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const id = '12345678-1234-1234-1234-123456789012';
  await fs.mkdir(path.join(dir, 'jobs', id), { recursive: true });
  const filename = path.join(dir, 'jobs', id, 'job.json');
  await fs.writeFile(filename, JSON.stringify({ id, request: request(), status: 'running', threadId: 'saved-thread', attempts: 1 }));
  const bridge = await createBridge({ dataDir: dir, extensionId, autoStart: false });
  assert.equal(bridge.jobs.get(id).status, 'queued'); assert.equal(bridge.jobs.get(id).threadId, 'saved-thread');
  await bridge.close();
  const job = bridge.jobs.get(id); job.status = 'waiting_limit'; job.nextRun = 9999999999999;
  await fs.writeFile(filename, JSON.stringify(job));
  const restored = await createBridge({ dataDir: dir, extensionId, autoStart: false });
  assert.equal(restored.jobs.get(id).nextRun, job.nextRun); assert.equal(restored.jobs.get(id).status, 'waiting_limit');
  await restored.close();
});

test('rate detection/backoff does not retry ordinary network errors', () => {
  assert.equal(isRateLimit('connection refused'), false);
  assert.equal(isRateLimit('You have hit your usage limit'), true);
  assert.equal(retryDelay(1), 3600000);
  assert.equal(retryDelay(8), 21600000);
  const now = Date.parse('2026-11-16T00:00:00Z');
  assert.equal(retryDelay(1, 'reset_at: "2026-11-16T05:00:00Z"', now), 18000000);
  assert.equal(retryDelay(1, 'Try again in 3 hours', now), 10800000);
});

test('close drains the active worker and persisted writes before returning', async t => {
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  const { api, bridge, dir } = await fixture(t, { runner: async ({ signal }) => {
    entered();
    await new Promise(resolve => signal.addEventListener('abort', () => setTimeout(resolve, 30), { once: true }));
    return { code: 1, text: 'cancelled' };
  } });
  const posted = await api('/jobs', 'POST', request());
  await started;
  await bridge.close();
  const saved = JSON.parse(await fs.readFile(path.join(dir, 'jobs', posted.body.id, 'job.json'), 'utf8'));
  assert.equal(saved.status, 'running'); // recovered as queued on restart
});
