const $=id=>document.getElementById(id);
let tabId, tabURL, actionError='', pending=false;
const options=['autoNext','autoSubmit','makeFiles','rememberLectures'];
async function send(type,extra={}){const r=await chrome.runtime.sendMessage({type,tabId,...extra});if(r?.error||!r?.data)throw Error(r?.error||'Фоновый процесс не ответил. Перезагрузите расширение.');return r.data;}
async function checkBridge(){
  try{
    const health=await send('HEALTH');
    $('connection').textContent=health.capabilities?.includes('mcp-models')?'Мост подключён':'Перезапустите обновлённый мост через START.cmd.';
  }
  catch(e){$('connection').textContent=e.message;}
}
async function loadProviders(){
  const {providerId}=await chrome.storage.local.get('providerId');
  const select=$('provider');
  try{
    const {providers}=await send('PROVIDERS');
    const placeholder=new Option(providers.length?'Выберите нейросеть':'Список пуст','');
    select.replaceChildren(placeholder,...providers.map(profile=>new Option(profile.name+(profile.model&&profile.model!==profile.name?' · '+profile.model:''),profile.id)));
    select.value=providers.some(profile=>profile.id===providerId)?providerId:'';
    $('removeProvider').disabled=!select.value;
    $('providerStatus').textContent=providers.length?'':'Добавьте профиль, чтобы отправлять задания.';
  }catch(e){$('providerStatus').textContent=e.message;}
}
function configureProviderForm(){
  const kind=$('providerType').value;
  $('mcpFields').hidden=kind!=='mcp';
  $('apiFields').hidden=kind!=='openai-compatible';
  $('apiKeyField').hidden=kind!=='openai-compatible'&&kind!=='mcp';
  $('modelOverride').hidden=kind==='mcp';
  $('argonFields').hidden=kind!=='gemini-browser';
  $('mcpEndpoint').required=kind==='mcp';
  $('providerName').required=kind==='mcp';
  $('providerModel').required=kind==='openai-compatible';
  $('providerEndpoint').required=kind==='openai-compatible';
}
function bindProviders(){
  $('provider').onchange=async()=>{
    const providerId=$('provider').value;
    await chrome.storage.local.set({providerId});
    $('removeProvider').disabled=!providerId;
  };
  $('addProvider').onclick=()=>{
    $('providerForm').reset();
    configureProviderForm();
    $('providerForm').hidden=false;
    $('providerName').focus();
  };
  $('closeProvider').onclick=()=>{$('providerForm').reset();$('providerForm').hidden=true;};
  $('providerType').onchange=configureProviderForm;
  $('providerForm').onsubmit=async event=>{
    event.preventDefault();
    const button=event.submitter||$('providerForm').querySelector('[type="submit"]');
    button.disabled=true;
    const type=$('providerType').value;
    const profile={type,name:$('providerName').value.trim()||$('providerType').selectedOptions[0].textContent};
    if(type==='mcp')Object.assign(profile,{endpoint:$('mcpEndpoint').value,apiKey:$('providerKey').value});
    else profile.model=$('providerModel').value;
    if(type==='openai-compatible')Object.assign(profile,{endpoint:$('providerEndpoint').value,apiKey:$('providerKey').value});
    if(type==='gemini-browser')Object.assign(profile,{account:Number($('providerAccount').value),configFile:$('providerConfig').value.trim()});
    try{
      const {id}=await send('ADD_PROVIDER',{profile});
      await chrome.storage.local.set({providerId:id});
      $('providerForm').reset();$('providerForm').hidden=true;
      await loadProviders();
    }catch(error){$('providerStatus').textContent=error.message;}
    finally{button.disabled=false;}
  };
  $('removeProvider').onclick=async()=>{
    const providerId=$('provider').value;
    if(!providerId)return;
    try{
      await send('REMOVE_PROVIDER',{providerId});
      await chrome.storage.local.remove('providerId');
      await loadProviders();
    }catch(error){$('providerStatus').textContent=error.message;}
  };
}
async function refresh(){
  try{
    const {state}=await send('STATUS');
    $('status').textContent=actionError||state.message;
    $('log').textContent=(state.log||[]).map(x=>`${new Date(x.at).toLocaleTimeString()} ${x.text}`).join('\n');
    $('start').disabled=state.running;$('stop').disabled=!state.running;
  }catch(e){$('status').textContent=e.message;}
}
async function init(){
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  tabId=tab?.id;tabURL=tab?.url;
  $('extensionId').textContent=chrome.runtime.id;
  $('version').textContent=chrome.runtime.getManifest().version;
  const {token,settings}=await chrome.storage.local.get(['token','settings']);
  $('token').value=token||'';
  for(const key of options){$(key).checked=({autoNext:true,autoSubmit:false,makeFiles:true,rememberLectures:true,...settings})[key];$(key).onchange=async()=>{await chrome.storage.local.set({settings:Object.fromEntries(options.map(k=>[k,$(k).checked]))});};}
  bindProviders();
  $('save').onclick=async()=>{try{await chrome.storage.local.set({token:$('token').value.trim()});actionError='';await checkBridge();await loadProviders();await refresh();}catch(e){$('connection').textContent=e.message;}};
  for(const [id,type]of [['start','START'],['stop','STOP'],['cancel','CANCEL'],['retry','RETRY']])$(id).onclick=async()=>{
    if(pending)return;
    pending=true;actionError='';
    try{
      const normalized=type==='START'&&CoursePilotNavigation.normalizeURL(tabURL);
      const extras={};
      if(normalized){
        const origin=new URL(normalized).origin+'/*';
        if(!(chrome.runtime.getManifest().host_permissions||[]).includes(origin)){
          const granted=await chrome.permissions.request({origins:[origin]});
          if(!granted)throw Error('Для запуска разрешите доступ к этому учебному сайту.');
        }
        extras.siteURL=tabURL;
      }
      await send(type,extras);
      if(type==='START')await checkBridge();
      await refresh();
    }
    catch(e){actionError=e.message;$('status').textContent=e.message;}
    finally{pending=false;}
  };
  checkBridge();
  loadProviders();
  await refresh();setInterval(refresh,2000);
}
init().catch(e=>{$('status').textContent=e.message;});
