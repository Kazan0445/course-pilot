const version='2025-11-25';
const compatibleVersions=new Set([version,'2025-06-18','2025-03-26']);
const generationTools=['model_generate','generate_text','chat_completion','chat'];
const maxBytes=2*1024*1024;

async function rpcBody(response,id){
  if(!response.headers.get('content-type')?.includes('text/event-stream')){
    let length=0;
    const chunks=[];
    for await(const chunk of response.body||[]){
      length+=chunk.byteLength;
      if(length>maxBytes)throw Error('Ответ MCP слишком большой.');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  const decoder=new TextDecoder();
  let pending='',length=0;
  for await(const chunk of response.body){
    length+=chunk.byteLength;
    if(length>maxBytes)throw Error('Ответ MCP слишком большой.');
    pending+=decoder.decode(chunk,{stream:true});
    let separator;
    while((separator=/\r?\n\r?\n/.exec(pending))){
      const event=pending.slice(0,separator.index);
      pending=pending.slice(separator.index+separator[0].length);
      const data=event.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).replace(/^ /,'')).join('\n');
      if(data){
        const reply=JSON.parse(data);
        if(reply.id===id)return reply;
      }
    }
  }
  throw Error('MCP завершил поток без результата.');
}

function argumentsFor(tool,model,prompt){
  const {properties={},required=[]}=tool.inputSchema||{};
  const args={};
  if(properties.model)args.model=model;
  else if(properties.modelId)args.modelId=model;
  else return null;
  if(properties.prompt)args.prompt=prompt;
  else if(properties.messages)args.messages=[{role:'user',content:prompt}];
  else return null;
  return required.every(key=>Object.hasOwn(args,key))?args:null;
}

export async function mcpReply({endpoint,apiKey,model,prompt,signal,fetcher=fetch}){
  const headers={Accept:'application/json, text/event-stream','Content-Type':'application/json'};
  if(apiKey)headers.Authorization='Bearer '+apiKey;
  let sequence=0;
  async function send(method,params,{notification=false,requestSignal=signal}={}){
    const id=notification?undefined:++sequence;
    const data={jsonrpc:'2.0',method,params,...(notification?{}:{id})};
    const response=await fetcher(endpoint,{method:'POST',headers:{...headers},body:JSON.stringify(data),signal:requestSignal,redirect:'error'});
    if(!response.ok)throw Error('MCP вернул HTTP '+response.status+'.');
    if(notification){await response.body?.cancel();return;}
    if(method==='initialize'){
      const session=response.headers.get('mcp-session-id');
      if(session)headers['Mcp-Session-Id']=session;
    }
    const reply=await rpcBody(response,id);
    if(reply.id!==id||reply.jsonrpc!=='2.0')throw Error('Некорректный ответ MCP.');
    if(reply.error)throw Error('MCP: '+String(reply.error.message||'ошибка протокола').slice(0,500));
    return reply.result;
  }
  let activeRequest;
  try{
    const hello=await send('initialize',{protocolVersion:version,capabilities:{},clientInfo:{name:'Course Pilot',version:'0.4.1'}});
    if(!compatibleVersions.has(hello?.protocolVersion)||!hello.capabilities?.tools)throw Error('Мост MCP не поддерживает совместимые инструменты.');
    headers['MCP-Protocol-Version']=hello.protocolVersion;
    await send('notifications/initialized',{}, {notification:true});
    const tools=[];
    let cursor;
    for(let page=0;page<10;page++){
      const result=await send('tools/list',cursor?{cursor}:{});
      if(!Array.isArray(result?.tools))throw Error('MCP не вернул список инструментов.');
      tools.push(...result.tools);
      cursor=result.nextCursor;
      if(!cursor)break;
    }
    const candidates=generationTools.flatMap(name=>tools.filter(tool=>tool.name===name));
    const tool=candidates.find(item=>argumentsFor(item,model,prompt));
    if(!tool)throw Error('У MCP-моста нет совместимого инструмента генерации текста с параметрами модели и запроса.');
    activeRequest=sequence+1;
    const result=await send('tools/call',{name:tool.name,arguments:argumentsFor(tool,model,prompt)});
    activeRequest=undefined;
    const text=result?.content?.filter(item=>item.type==='text').map(item=>item.text).join('\n');
    if(result?.isError)throw Error('MCP: '+String(text||'модель вернула ошибку').slice(0,500));
    const structured=result?.structuredContent;
    return structured?.text??structured?.response??structured?.result??structured??text;
  }finally{
    if(signal.aborted&&activeRequest){
      await send('notifications/cancelled',{requestId:activeRequest},{notification:true,requestSignal:AbortSignal.timeout(1500)}).catch(()=>{});
    }
    if(headers['Mcp-Session-Id']){
      try{
        const closed=await fetcher(endpoint,{method:'DELETE',headers:{...headers},signal:AbortSignal.timeout(1500),redirect:'error'});
        await closed.body?.cancel();
      }catch{}
    }
  }
}

const requestSchema={type:'object',properties:{model:{type:'string'},prompt:{type:'string'}},required:['model','prompt'],additionalProperties:false};
export async function bridgeRPC(input,{list,generate,signal}){
  const {id,method,params}=input||{};
  const response={jsonrpc:'2.0',id:id??null};
  const fail=(code,message)=>({...response,error:{code,message}});
  if(input?.jsonrpc!=='2.0'||typeof method!=='string')return fail(-32600,'Invalid request');
  if(id===undefined)return null;
  if(method==='initialize')return {...response,result:{
    protocolVersion:compatibleVersions.has(params?.protocolVersion)?params.protocolVersion:version,
    capabilities:{tools:{}},serverInfo:{name:'Course Pilot',version:'1.3.0'}
  }};
  if(method==='ping')return {...response,result:{}};
  if(method==='tools/list')return {...response,result:{tools:[
    {name:'model_list',description:'List names of configured models',inputSchema:{type:'object',properties:{}}},
    {name:'model_generate',description:'Generate text with a configured model',inputSchema:requestSchema}
  ]}};
  if(method!=='tools/call')return fail(-32601,'Method not found');
  const textResult=text=>({content:[{type:'text',text}]});
  if(params?.name==='model_list')return {...response,result:textResult(JSON.stringify(list()))};
  if(params?.name!=='model_generate')return fail(-32602,'Unknown tool');
  const {model,prompt}=params.arguments||{};
  if(typeof model!=='string'||!model.trim()||typeof prompt!=='string'||!prompt.trim()||prompt.length>240000)return fail(-32602,'Invalid model or prompt');
  try{return {...response,result:textResult(await generate(model,prompt,signal))};}
  catch(error){return {...response,result:{...textResult(String(error.message).slice(0,1000)),isError:true}};}
}
