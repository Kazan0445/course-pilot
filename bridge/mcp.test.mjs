import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {mcpReply} from './mcp.mjs';
import {createBridge} from './server.mjs';

test('a remote MCP model uses tool discovery, session headers, and SSE replies',async()=>{
  const methods=[];
  const output=await mcpReply({endpoint:'https://models.example/mcp',model:'Example',prompt:'Question?',apiKey:'sample',
    signal:AbortSignal.timeout(3000),fetcher:async(url,request)=>{
      assert.equal(url,'https://models.example/mcp');
      assert.equal(request.headers.Authorization,'Bearer sample');
      assert.equal(request.redirect,'error');
      if(request.method==='DELETE'){
        methods.push('DELETE');
        return new Response(null,{status:204});
      }
      const {id,method,params}=JSON.parse(request.body);
      methods.push(method);
      const reply=result=>({jsonrpc:'2.0',id,result});
      if(method==='initialize')return Response.json(reply({protocolVersion:'2025-11-25',capabilities:{tools:{}}}),{headers:{'MCP-Session-Id':'session'}});
      assert.equal(request.headers['Mcp-Session-Id'],'session');
      assert.equal(request.headers['MCP-Protocol-Version'],'2025-11-25');
      if(method==='notifications/initialized')return new Response(null,{status:202});
      if(method==='tools/list')return Response.json(reply({tools:[
        {name:'delete',inputSchema:{properties:{model:{},prompt:{}}}},
        {name:'generate_text',inputSchema:{properties:{modelId:{},messages:{}},required:['modelId','messages']}}
      ]}));
      assert.equal(params.name,'generate_text');
      assert.deepEqual(params.arguments,{modelId:'Example',messages:[{role:'user',content:'Question?'}]});
      return new Response('event: message\r\ndata: '+JSON.stringify(reply({content:[{type:'text',text:'Answer'}]}))+'\r\n\r\n',
        {headers:{'Content-Type':'text/event-stream'}});
    }});
  assert.equal(output,'Answer');
  assert.deepEqual(methods,['initialize','notifications/initialized','tools/list','tools/call','DELETE']);
});

test('the installed bridge exposes authenticated model tools and selects an existing local profile by name',async t=>{
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pilot-mcp-'));
  const bridge=await createBridge({dataDir,extensionId:'a'.repeat(32),runner:async({dir,job})=>{
    assert.equal(job.request.page.questions[0].text,'What is one plus one?');
    await fs.writeFile(path.join(dir,'result.json'),JSON.stringify({
      status:'ready',message:'ok',answers:[{id:'request',fields:[{id:'reply',values:['Two']}]}],files:[]
    }));
    return {code:0};
  }});
  const port=await bridge.listen(0);
  t.after(async()=>{await bridge.close();await fs.rm(dataDir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+port,endpoint=base+'/mcp';
  const post=async(route,body)=>fetch(base+route,{method:'POST',
    headers:{Authorization:'Bearer '+bridge.config.token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await fetch(endpoint,{method:'POST',body:'{}'})).status,401);
  const original=await (await post('/providers',{type:'codex',name:'Codex'})).json();
  const selected=await (await post('/providers',{type:'mcp',name:'Codex',endpoint})).json();
  assert.equal(selected.id,original.id);
  assert.equal((await post('/providers',{type:'mcp',name:'Unknown',endpoint})).status,400);
  const text=await mcpReply({endpoint,model:'Codex',prompt:'What is one plus one?',
    apiKey:bridge.config.token,signal:AbortSignal.timeout(3000)});
  assert.equal(text,'Two');
});
