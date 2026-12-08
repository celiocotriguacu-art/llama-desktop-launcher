'use strict';
(() => {
type DomControl = HTMLElement & HTMLInputElement & HTMLSelectElement & HTMLTextAreaElement & HTMLDetailsElement;
const $=(id: string): DomControl => { const element=document.getElementById(id); if(!element) throw Error("Elemento não encontrado: " + id); return element as DomControl; };
let snapshot,activePath='',currentView=null,guidance=null,updateState=null;

function showView(view){
  currentView=view;
  for(const name of ['llama','models','monitor','settings'])$(`${name}-view`).hidden=name!==view;
  $('nav-llama').classList.toggle('active',view==='llama');
  $('nav-models').classList.toggle('active',view==='models');
  $('nav-settings').classList.toggle('active',view==='settings');
  $('nav-monitor').classList.toggle('active',view==='monitor');
  monitorTick();
}
function message(text,error=false){const box=currentView==='settings'?$('settings-message'):currentView==='monitor'?$('monitor-message'):$('message');box.textContent=text;box.classList.toggle('error',error);}
async function action(fn){try{await fn();}catch(e){message(e.message||String(e),true);}}
// Painel de parâmetros montado a partir do esquema do motor do modelo (params.ts no processo principal).
// Valor '' = automático. Campos que não se aplicam ficam recolhidos, com o motivo, e vão vazios ao salvar.
let schema: ParameterSchema | null=null,values: Record<string, string>={},schemaPath='',schemaSeq=0,fitRunning=false;
const toggleText={on:'ligado',off:'desligado'};
const effortText: Record<string, string>={off:'Desligado',none:'Nenhum',minimal:'Mínimo',low:'Baixo',medium:'Médio',high:'Alto',xhigh:'Muito alto',max:'Máximo'};
const defaultProfiles: Record<string, Record<string, string>>={llamacpp:{context:'4096'},vllm:{context:'4096'},strata:{}};
function normalized(v: any){const out: Record<string, string>={};for(const [k,x] of Object.entries(v||{}))out[k]=x==null?'':String(x);if(out.gpuLayers==='auto')out.gpuLayers='';if(out.flash==='auto')out.flash='';return out;}
// Perfis por modelo e tipo de motor (config.engineProfiles[caminho][tipo]). Sem perfil salvo, vale o padrão do motor.
type EngineEntry={dir: string; key: string; keyLabel: string; label: string; release?: string; main: boolean};
function installedEngines(): EngineEntry[]{return snapshot?.llamaEngines||[];}
function engineKeyOf(dir: string){const found=installedEngines().find(e=>e.dir===dir);return found?found.key:dir&&dir===snapshot?.config?.engineDir?String(snapshot?.mainEngineKey||''):'';}
function profileKeyFor(m: any,dir: string){return (m?.engine||'llamacpp')==='llamacpp'?engineKeyOf(dir):String(m.engine);}
function keyLabel(key: string){return installedEngines().find(e=>e.key===key)?.keyLabel||({vllm:'vLLM',strata:'Strata'} as Record<string,string>)[key]||key.toUpperCase();}
function savedProfileFor(m: any,dir: string){const key=profileKeyFor(m,dir);return key&&snapshot?.config?.engineProfiles?.[m.path]?.[key]||null;}
function defaultProfile(m: any){const engine=m?.engine||'llamacpp';return snapshot?.profileDefaults?.[engine]||defaultProfiles[engine]||{};}
function profileOrDefault(m: any,dir: string){return normalized(savedProfileFor(m,dir)||defaultProfile(m));}
function mainEngineDir(){return String(snapshot?.config?.engineDir||'');}
function settingsEngineDir(){const m=selectedSettingsModel();if((m?.engine||'llamacpp')!=='llamacpp')return '';return $('settings-engine').value||mainEngineDir();}
function settings(): Record<string, string> {
  const v: Record<string, string>={...values};
  for(const f of schema?.fields||[]){if(!f.applicable){v[f.key]='';continue;}const auto=document.getElementById('a-'+f.key) as HTMLInputElement|null,control=document.getElementById('p-'+f.key) as HTMLInputElement|null;if(!auto||!control)continue;v[f.key]=auto.checked?'':control.value.trim();}
  return v;
}
function applySettings(v: any){values={...values,...normalized(v)};dirty=true;if(schema)renderParams(schema);}
// Ajustes de 03 ainda não salvos: trocar de modelo ou de motor pergunta antes de descartar.
let dirty=false,editing='',picks: Record<string, string>={};
const PICKS=['model','settings-model','settings-engine','main-engine'];
function rememberPicks(){picks=Object.fromEntries(PICKS.map(id=>[id,$(id).value]));}
function restorePicks(){for(const id of PICKS)if(id in picks)$(id).value=picks[id];}
function discardEdits(){return !dirty||confirm(`Os ajustes de ${editing||'este modelo'} em Configurações › 03 ainda não foram salvos. Descartar e trocar?`);}
function optionLabel(f: ParameterField,value: string){if(f.kind==='toggle')return toggleText[value]||value;if(f.key==='effort')return effortText[value]||value;if(f.kind==='model'){const m=snapshot?.models?.find(x=>x.path===value);return m?m.name:value.split(/[\\/]/).pop();}return value;}
function autoText(f: ParameterField){if(!f.auto)return 'Automático: o motor decide.';const shown=f.kind==='toggle'?(toggleText[f.auto.value]||f.auto.value):f.auto.value;return `Automático: ${shown} · ${f.auto.source}`;}
function buildControl(f: ParameterField,value: string,blank=false){
  let control: HTMLInputElement|HTMLSelectElement;
  const choices=f.kind==='toggle'?['on','off']:f.options&&['select','model'].includes(f.kind)?f.options:null;
  if(choices){const select=document.createElement('select');if(blank){const none=document.createElement('option');none.value='';none.textContent='—';select.append(none);}select.append(...choices.map(o=>{const opt=document.createElement('option');opt.value=o;opt.textContent=optionLabel(f,o);return opt;}));control=select;}
  else{const input=document.createElement('input');input.type=['int','float'].includes(f.kind)?'number':'text';if(f.min!=null)input.min=String(f.min);if(f.max!=null)input.max=String(f.max);if(f.step!=null)input.step=String(f.step);else if(f.kind==='float')input.step='any';
    if(f.options?.length){const list=document.createElement('datalist');list.id='l-'+f.key;list.append(...f.options.map(o=>{const opt=document.createElement('option');opt.value=o;return opt;}));input.setAttribute('list',list.id);document.body.append(list);}control=input;}
  control.id='p-'+f.key;
  if(value!=='')control.value=value;
  return control;
}
function renderParams(s: ParameterSchema){
  document.querySelectorAll('datalist[id^="l-"]').forEach(x=>x.remove());
  const groups=$('param-groups'),unavailable=$('param-unavailable-list');groups.replaceChildren();unavailable.replaceChildren();
  const facts=$('model-facts');facts.replaceChildren(...(s.readOnly||[]).map(r=>{const chip=document.createElement('span');const b=document.createElement('b');b.textContent=r.label;chip.append(b,` ${r.value}`);return chip;}));facts.hidden=!s.readOnly?.length;
  const byGroup=new Map<string, HTMLElement>();let missing=0;
  for(const f of s.fields){
    const value=values[f.key]??'',box=document.createElement('div');box.className='param';box.dataset.key=f.key;
    const head=document.createElement('div');head.className='param-head';const label=document.createElement('label');label.htmlFor='p-'+f.key;label.textContent=f.label;const flag=document.createElement('span');flag.textContent=f.flag;label.append(' ',flag);head.append(label);
    const note=document.createElement('small');note.className='param-note';
    if(!f.applicable){box.classList.add('disabled');const control=buildControl(f,'',true);control.value='';control.disabled=true;note.textContent=f.reason||'Não se aplica.';box.append(head,control,note);unavailable.append(box);missing++;continue;}
    const autoLabel=document.createElement('label');autoLabel.className='auto-toggle';const auto=document.createElement('input');auto.type='checkbox';auto.id='a-'+f.key;auto.checked=value==='';autoLabel.append(auto,' Auto');head.append(autoLabel);
    // Esforço não tem um padrão conhecido: em Auto fica '—', sem parecer que é a primeira opção.
    const control=buildControl(f,value,f.key==='effort');
    const sync=()=>{control.disabled=auto.checked;note.textContent=[autoText(f),f.hint,f.serverOnly?'Só no servidor.':''].filter(Boolean).map(t=>t.replace(/[.]?$/,'.')).join(' ');
      if(auto.checked&&f.auto&&!(control instanceof HTMLSelectElement))(control as HTMLInputElement).placeholder=f.auto.value;
      if(auto.checked&&control instanceof HTMLSelectElement){const match=[...control.options].find(o=>o.value===f.auto?.value);control.value=match?match.value:control.options[0]?.value||'';}};
    auto.onchange=()=>{if(!auto.checked&&f.key==='effort'&&!control.value)(control as HTMLSelectElement).selectedIndex=1;if(!auto.checked&&control instanceof HTMLInputElement&&!control.value&&f.auto&&/^[\d.]+$/.test(f.auto.value))control.value=f.auto.value;sync();paramsChanged();};
    control.addEventListener('change',()=>paramsChanged());
    sync();box.append(head,control,note);
    let group=byGroup.get(f.group);if(!group){const set=document.createElement('fieldset');set.className='param-group';const legend=document.createElement('legend');legend.textContent=f.group;const grid=document.createElement('div');grid.className='fields';set.append(legend,grid);groups.append(set);byGroup.set(f.group,grid);group=grid;}
    group.append(box);
  }
  $('param-unavailable').hidden=!missing;$('param-unavailable-title').textContent=`Não se aplicam a este modelo (${missing})`;
}
// Recalcula o esquema quando um valor muda (alguns campos dependem de outros, como -fitc do contexto).
let changeTimer: any=null;
function paramsChanged(){values=settings();dirty=true;clearTimeout(changeTimer);changeTimer=setTimeout(()=>loadSchema(false).catch(e=>message(e.message,true)),200);}
// Receita do fork (Avalon, tandem.cpp) para o modelo escolhido: preenche os campos; o usuário salva.
let recipe: {title: string; note: string; settings: Record<string, string>} | null=null;
async function loadRecipe(m: any){
  recipe=typeof window.llama.engineRecipe==='function'&&(m.engine||'llamacpp')==='llamacpp'?await window.llama.engineRecipe(m.path,settingsEngineDir()):null;
  if(m.path!==selectedSettingsModel()?.path)return;
  $('recipe-card').hidden=!recipe;if(recipe){$('recipe-title').textContent=recipe.title;$('recipe-note').textContent=recipe.note;}
}
async function loadSchema(withFit: boolean){
  const m=selectedSettingsModel();if(!m){schema=null;$('param-groups').replaceChildren();$('param-unavailable').hidden=true;$('model-facts').hidden=true;return;}
  const seq=++schemaSeq;const current=settings(),dir=settingsEngineDir();
  const next=await window.llama.parameterSchema(m.path,current,dir);
  loadRecipe(m).catch(()=>{});
  if(seq!==schemaSeq||m.path!==selectedSettingsModel()?.path||dir!==settingsEngineDir())return;
  const before=JSON.stringify((schema?.fields||[]).map(f=>[f.key,f.applicable,f.auto?.value,(f.options||[]).join()]));
  schema=next;values=current;
  if(before!==JSON.stringify(next.fields.map(f=>[f.key,f.applicable,f.auto?.value,(f.options||[]).join()])))renderParams(next);
  if(withFit&&next.engine==='llamacpp'&&snapshot?.engineReady)computeFit(false);
}
async function computeFit(explicit: boolean){
  const m=selectedSettingsModel();if(!m||(m.engine||'llamacpp')!=='llamacpp'||fitRunning)return;
  fitRunning=true;$('fit-values').disabled=true;if(explicit)$('tuning-message').textContent='Calculando os valores automáticos com llama-fit-params…';
  try{const dir=settingsEngineDir(),next=await window.llama.fitValues(m.path,settings(),dir);if(m.path===selectedSettingsModel()?.path&&dir===settingsEngineDir()){schema=next;renderParams(next);if(explicit)$('tuning-message').textContent='Valores automáticos atualizados: aparecem nos campos marcados como Auto.';}}
  catch(e){if(explicit)throw e;}
  finally{fitRunning=false;updateEngineControls();}
}

function selected(){return snapshot?.models?.find(m=>m.path===$('model').value);}
function selectedSettingsModel(){return snapshot?.models?.find(m=>m.path===$('settings-model').value)||selected();}
function engineOf(m){return snapshot?.engines?.find(e=>e.id===(m?.engine||'llamacpp'));}
function readyFor(m){return !!m&&!!engineOf(m)?.ready;}
function anyEngineReady(s){return !!s?.engines?.some(e=>e.ready);}
function updateEngineControls(){
  const s=snapshot;if(!s)return;const m=selected(),busy=s.running||s.chatRunning,llama=!m||(m.engine||'llamacpp')==='llamacpp';
  $('start-server').disabled=!readyFor(m)||busy;$('launch').disabled=s.running?!s.active:!readyFor(m)||s.chatRunning;
  $('start-chat').disabled=!llama||!s.engineReady||!s.models.length||busy;$('open-cli-terminal').disabled=!llama||!s.engineReady||!s.models.length||busy;
  const sm=selectedSettingsModel(),engineId=sm?.engine||'llamacpp',tuning=!$('cancel-tune').hidden;
  const beside=!!(s.decider?.running||s.reviewer?.running);
  $('recommend').disabled=!sm||engineId==='strata';$('tune').disabled=!sm||engineId==='strata'||tuning||busy||beside||!readyFor(sm);$('fit-values').disabled=!sm||engineId!=='llamacpp'||!s.engineReady||fitRunning||tuning;
  $('tune-description').textContent=beside&&engineId!=='strata'?'Pare o revisor e o decisor antes do autotuning: modelos ao lado falseiam a medição e podem derrubar os dois.':engineId==='strata'?'O Strata e o PolyStrata não têm autotuning: quantização, contexto e GPU vêm da configuração do instalador deles.':engineId==='vllm'?'Sobe o vLLM várias vezes com valores diferentes e mede tokens/s. Cada tentativa recarrega o modelo: leva vários minutos.':'Mede com llama-bench e, se sobrar tempo, com um llama-server curto (especulativa, threads de prompt, cache MoE).';
  $('fit-values-card').hidden=engineId!=='llamacpp';
}
function fillModelSelectors(models,preferred,keepSettings=false){for(const id of ['model','settings-model']){const select=$(id),own=id==='settings-model'&&keepSettings&&dirty?select.value:'',previous=own||preferred||$('model').value;const empty=document.createElement('option');empty.value='';empty.textContent=models.length?'Selecione um modelo':'Nenhum modelo instalado';select.replaceChildren(empty,...models.map(m=>{const o=document.createElement('option');o.value=m.path;o.textContent=m.name;return o;}));if(models.some(m=>m.path===previous))select.value=previous;else select.value='';}}
function updateModelDetail(){const m=selected();if(!m){const count=snapshot?.models?.length||0;const hint=count?`Escolha um dos ${count} modelos encontrados na lista acima.`:'Nenhum GGUF encontrado. Configure uma pasta ou veja as sugestões compatíveis.';$('model-detail').textContent=hint;$('settings-model-detail').textContent=hint;activePath='';schemaPath='';schema=null;values={};dirty=false;editing='';rememberPicks();loadSchema(false).catch(()=>{});updateEngineControls();return;}
  const engine=engineOf(m),engineText=engine?` · ${engine.label}${engine.ready?'':' (motor pendente)'}`:'';
  const note=m.engine==='strata'?` · contexto, quantização e GPU vêm da configuração do Strata${m.distribution==='PolyStrata'?`; Sessões simultâneas não se aplicam ao PolyStrata (a configuração dele usa ${m.parallel||1})`:''}`:'';
  const detail=`${m.size?`${(m.size/1024**3).toFixed(2)} GB · `:''}${m.path}${m.projector?' · projetor multimodal':''}${engineText}${note}`;$('model-detail').textContent=detail;fillEngineSelects();updateEngineControls();activePath=m.path;
  const dir=settingsEngineDir(),target=`${m.path}|${dir}`,key=profileKeyFor(m,dir),saved=!!savedProfileFor(m,dir);
  $('settings-model-detail').textContent=`${m.name} · ${key?`perfil para ${keyLabel(key)}${saved?' (salvo)':': ainda não salvo, os campos mostram o ajuste padrão deste motor'}`:'instale um motor llama.cpp para salvar o perfil'}.`;
  if(schemaPath!==target){schemaPath=target;schema=null;values=profileOrDefault(m,dir);dirty=false;editing=`${m.name}${key?` · ${keyLabel(key)}`:''}`;$('param-groups').replaceChildren();$('param-unavailable').hidden=true;$('tune-results').hidden=true;$('save-message').textContent='';loadSchema(true).catch(e=>message(e.message,true));}
  rememberPicks();}
// Motor do principal (tela Llama) e motor do perfil editado (Configurações). vLLM e Strata têm um motor só.
function engineOptionsFor(m: any){
  if((m?.engine||'llamacpp')!=='llamacpp'){const label=engineOf(m)?.label||m.engine;return [option('',label)];}
  const list=installedEngines();
  if(!list.length)return [option('','Nenhum motor llama.cpp instalado')];
  // Curto para caber ao lado do modelo: tipo, build e se há perfil salvo. O caminho fica no título.
  return list.map(e=>{const o=option(e.dir,`${e.keyLabel||e.label}${e.release?` · ${e.release}`:''}${m&&snapshot?.config?.engineProfiles?.[m.path]?.[e.key]?' · perfil salvo':m?' · ajuste padrão':''}`);o.title=`${e.label} · ${e.dir}`;return o;});
}
function fillEngineSelects(){
  const s=snapshot;if(!s)return;
  const main=$('main-engine'),m=selected(),llama=(m?.engine||'llamacpp')==='llamacpp';
  // Pasta do principal sem llama-server (apagada, antivírus): mostra o aviso e deixa escolher outro motor instalado.
  const lost=llama&&!!mainEngineDir()&&!installedEngines().some(e=>e.dir===mainEngineDir()),choices=installedEngines().length+(lost?1:0);
  main.replaceChildren(...(lost&&installedEngines().length?[option('','Motor do principal não encontrado: escolha outro')]:[]),...engineOptionsFor(m));main.value=llama&&!lost?mainEngineDir():'';
  main.disabled=!llama||choices<2||!!(s.running||s.chatRunning);
  main.title=!llama?'Este modelo roda no próprio motor.':choices<2?'Só há um motor llama.cpp instalado. Baixe outro tipo em Configurações › 01.':s.running||s.chatRunning?'Pare o servidor e a conversa antes de trocar o motor.':'';
  const sm=selectedSettingsModel(),box=$('settings-engine'),previous=box.value,smLlama=(sm?.engine||'llamacpp')==='llamacpp';
  box.replaceChildren(...engineOptionsFor(sm));
  box.value=smLlama?(installedEngines().some(e=>e.dir===previous)?previous:mainEngineDir()):'';
  box.disabled=!smLlama||installedEngines().length<2;
  box.title=!smLlama?'Este modelo roda no próprio motor.':installedEngines().length<2?'Só há um motor llama.cpp instalado. Baixe outro tipo em Configurações › 01 para ter um perfil para ele.':'';
  for(const select of [main,box])explainDisabled(select);
  // Nota da tela Llama: qual perfil vai valer ao iniciar.
  const note=$('main-profile');note.hidden=!m;if(!m)return;
  const dir=llama?mainEngineDir():'',key=profileKeyFor(m,dir),saved=savedProfileFor(m,dir);
  note.classList.toggle('default',!saved);
  $('main-profile-text').textContent=lost&&installedEngines().length?'O motor do principal não foi encontrado nesta pasta: escolha outro em Motor.':!key?'Instale um motor llama.cpp em Configurações para iniciar este modelo.':saved?`Usa o perfil salvo para ${keyLabel(key)}${profileSummary(saved)}.`:`Sem perfil salvo para ${keyLabel(key)}: usa o ajuste padrão deste motor${profileSummary(defaultProfile(m))||' (o motor decide tudo)'}.`;
}
function profileSummary(p: any){const v=normalized(p),parts=[v.context?`contexto ${v.context}`:'',v.device?`dispositivo ${v.device==='cpu'?'CPU':v.device}`:'',v.gpuLayers?`${v.gpuLayers} camadas na GPU`:'',v.ubatch?`microbatch ${v.ubatch}`:'',v.cpuMoe?`${v.cpuMoe} camadas MoE na CPU`:''].filter(Boolean);return parts.length?` · ${parts.join(' · ')}`:'';}
function bytes(value){if(value==null||!Number.isFinite(Number(value)))return '—';const n=Number(value);if(n<=0)return '0 B';const units=['B','KB','MB','GB','TB'];let x=n,unit=0;while(x>=1024&&unit<units.length-1){x/=1024;unit++;}return `${x.toFixed(unit?1:0)} ${units[unit]}`;}
function renderGuidance(data){guidance=data||null;if(!data){$('guidance-summary').textContent='Não foi possível carregar as recomendações agora.';$('suggestions').replaceChildren();return;}
  const h=data.hardware||{};$('models-memory').textContent=bytes(h.memoryBytes);$('models-cpu').textContent=`${h.logicalCores||'—'} threads`;$('disk-space').textContent=bytes(data.availableDiskBytes);$('guidance-summary').textContent=data.summary||`Sugestões com base em ${h.cpu||'este hardware'} (${h.platform||''} ${h.arch||''}).`;
  const list=$('suggestions');list.replaceChildren();for(const item of data.suggestions||[]){const card=document.createElement('article');card.className='suggestion';const title=document.createElement('strong');title.textContent=item.title||'Sugestão';const detail=document.createElement('p');detail.textContent=item.detail||'';card.append(title,detail);const actions=document.createElement('div');actions.className='suggestion-actions';if(item.buttonText&&item.kind){const hfBtn=document.createElement('button');hfBtn.type='button';hfBtn.className='secondary small';hfBtn.textContent=item.buttonText;hfBtn.onclick=()=>action(()=>window.llama.openHF(item.kind));actions.append(hfBtn);}if(item.exampleUrl){const exBtn=document.createElement('button');exBtn.type='button';exBtn.className='ghost small';exBtn.textContent=`Sugestão: ${item.exampleName||'exemplo'} ↗`;exBtn.onclick=()=>action(()=>window.llama.openModelExample(item.exampleUrl));actions.append(exBtn);}if(actions.childNodes.length)card.append(actions);list.append(card);}
  $('local-count').textContent=String(snapshot?.models?.length||0);$('engine-badge').textContent=snapshot?.engineReady?'Motor pronto':'Motor pendente';
  const local=$('local-models');local.replaceChildren();if(snapshot?.models?.length){const title=document.createElement('h3');title.textContent='Modelos encontrados nestas pastas';local.append(title);for(const m of snapshot.models){const row=document.createElement('div');row.className='local-model-row';const info=document.createElement('span');info.textContent=`${m.name} · ${(m.size/1024**3).toFixed(2)} GB${m.decision?' · modelo de decisão':''}`;const choose=document.createElement('button');choose.className='secondary small';choose.textContent=m.decision?'Usar no Decisor':'Usar modelo';choose.onclick=m.decision?()=>{if(!snapshot?.decider?.running)$('decider-model').value=m.path;showView('llama');$('decider-card').scrollIntoView({behavior:'smooth'});}:()=>action(async()=>{ $('model').value=m.path;$('settings-model').value=m.path;updateModelDetail();await window.llama.selectModel(m.path);showView('llama');});row.append(info,choose);local.append(row);}}
  if(h.gpuName){const gpu=document.createElement('div');gpu.className='hardware-note';gpu.textContent=`GPU detectada: ${h.gpuName}${h.gpuMemoryBytes?` · ${bytes(h.gpuMemoryBytes)} VRAM`:''}`;list.prepend(gpu);}
  const advice=$('engine-advice');advice.replaceChildren();for(const item of data.engines||[]){const card=document.createElement('article');const title=document.createElement('strong');title.textContent=item.title;const detail=document.createElement('p');detail.textContent=item.detail;const actions=document.createElement('div');actions.className='actions';for(const link of item.links||[]){const button=document.createElement('button');button.type='button';button.className='secondary small';button.textContent=link.label;button.onclick=()=>action(()=>window.llama.openEngineLink(link.kind));actions.append(button);}card.append(title,detail,actions);advice.append(card);}
  if(data.caution){const caution=document.createElement('p');caution.className='guidance-caution';caution.textContent=data.caution;list.append(caution);}
  $('analyze-model').disabled=!snapshot?.engineReady||!snapshot?.models?.length;$('copy-guidance-prompt').disabled=!data.prompt;
}
function showUpdate(info?){
  if(info)updateState=info;const u=updateState;
  $('update-badge').textContent=snapshot?.appVersion?'v'+snapshot.appVersion:'—';
  $('update-available').hidden=!u?.available;if(u?.available)$('update-available').textContent=`v${u.version} disponível`;
  $('install-update').hidden=!u?.available||!u.asset;$('install-update').textContent=snapshot?.platform==='darwin'?'Baixar atualização':'Baixar e instalar';
  $('update-release').hidden=!u?.available;if(u?.available)$('update-release').setAttribute('href',u.url);
  $('update-notes').hidden=!u?.available||!u.notes;$('update-notes').textContent=u?.available?u.notes:'';
  $('update-status').textContent=!u?'Nenhuma verificação nesta sessão.':u.available?(u.asset?`A versão ${u.version} está disponível. Você usa a ${u.currentVersion}.`:`A versão ${u.version} está disponível, mas não há pacote para este sistema. Use as notas da versão para baixar.`):`Você já usa a versão mais recente (${u.currentVersion}).`;
}
async function updateAction(fn){const box=$('update-message');box.classList.remove('error');try{await fn();}catch(e){box.textContent=e.message||String(e);box.classList.add('error');}}
async function loadGuidance(){if(typeof window.llama.modelGuidance!=='function')return;try{renderGuidance(await window.llama.modelGuidance());}catch(e){$('guidance-summary').textContent=`Falha ao ler o hardware: ${e.message||e}`;}}
function updateNetwork(){$('network-controls').hidden=$('access-host').value==='127.0.0.1';$('key-value').hidden=true;$('key-value').textContent='';}
function updateReplaceNote(){const id=String($('engine-backend').value||''),family=id.replace(/-.*$/,''),root=String(snapshot?.enginesRoot||'').toLowerCase().replace(/[\\/]+$/,'');
  const old=installedEngines().filter(e=>e.key===family&&root&&e.dir.toLowerCase().startsWith(root)&&/^[\\/]/.test(e.dir.slice(root.length)));
  const note=$('engine-replace-note');note.textContent=old.length?`Substitui ${old.map(e=>e.label).join(', ')}: a pasta antiga é apagada e os perfis continuam valendo.`:'';note.hidden=!old.length;}
function updateBackendHint(){updateReplaceNote();const id=$('engine-backend').value;$('engine-backend-hint').textContent=id.startsWith('cuda-')?'Para placas NVIDIA. O download inclui as bibliotecas CUDA; é necessário um driver NVIDIA compatível.':id.startsWith('rocm-')?'Para placas AMD compatíveis com ROCm; requer driver e runtime compatíveis.':id.startsWith('sycl')?'Para GPUs Intel compatíveis com SYCL; pode exigir runtime Intel.':id==='cpu'?'Executa sem aceleração de GPU.':id==='metal'?'Aceleração Apple Metal.':'Aceleração Vulkan; requer driver compatível.';}
function fillBackends(s){const select=$('engine-backend'),previous=select.value,options=s.backendOptions||[];select.replaceChildren(...options.map(item=>{const option=document.createElement('option');option.value=item.id;option.textContent=item.label;return option;}));const desired=options.find(item=>item.id===previous)||options.find(item=>item.id===s.config.engineBackend)||options[0];select.value=desired?.id||'';select.disabled=s.running||s.chatRunning||!options.length;updateBackendHint();}
// Motores llama.cpp baixados (um por tipo) e o escolhido pelo usuário, com acesso à pasta de cada um.
function fillInstalledEngines(s: any){
  const list=$('installed-engines'),engines: EngineEntry[]=s.llamaEngines||[];$('engine-path').hidden=engines.some(e=>e.main);updateReplaceNote();
  if(!engines.length){const empty=document.createElement('small');empty.textContent='Nenhum motor instalado ainda.';list.replaceChildren(empty);return;}
  list.replaceChildren(...engines.map(e=>{const row=document.createElement('div');row.className='folder engine-row';const data=document.createElement('div');data.className='folder-data';
    if(e.main)row.classList.add('main');const title=document.createElement('strong');title.textContent=e.label+(e.main?' · principal':'');const where=document.createElement('small');where.textContent=e.dir;data.append(title,where);
    const open=document.createElement('button');open.type='button';open.className='ghost small';open.textContent='Abrir';open.onclick=()=>action(()=>window.llama.openEngineDir(e.dir));
    row.append(data,open);return row;}));
}
function fillEngines(s){
  const vllm=s.engines?.find(e=>e.id==='vllm'),strata=s.engines?.find(e=>e.id==='strata'),busy=s.running||s.chatRunning;
  if(vllm){$('vllm-version').textContent=vllm.version?`· ${vllm.version}`:'';$('vllm-badge').textContent=!vllm.supported?'Indisponível':vllm.ready?'Pronto':'Pendente';
    $('vllm-hint').textContent=!vllm.supported?vllm.unsupportedReason:vllm.mode==='venv'?'Linux com GPU NVIDIA (CUDA). O launcher cria um ambiente Python próprio e instala o vLLM com pip; requer python3 e python3-venv. O pacote do pip não traz suporte a AMD ROCm: para AMD, siga a documentação do vLLM e use "Usar ambiente existente".':'Windows pelo Docker Desktop com backend WSL2 e GPU NVIDIA. O launcher baixa a imagem oficial vllm/vllm-openai (cerca de 10 GB).';
    $('vllm-detail').textContent=vllm.detail||(vllm.mode==='venv'?'Nenhum ambiente selecionado':'—');
    $('install-vllm').hidden=!vllm.supported;$('install-vllm').disabled=busy;$('install-vllm').textContent=vllm.mode==='docker'?'Baixar imagem do vLLM':'Instalar vLLM';
    $('select-vllm').hidden=vllm.mode!=='venv';$('select-vllm').disabled=busy;$('refresh-engines').hidden=vllm.mode!=='docker';}
  if(strata){$('strata-badge').textContent=!strata.supported?'Indisponível':strata.ready?'Pronto':'Pendente';$('strata-detail').textContent=strata.detail||'Nenhuma pasta selecionada';
    $('strata-hint').textContent=strata.supported?'Instale pelo instalador oficial (START-HERE.bat ou setup.sh), configure um modelo e depois escolha a pasta aqui.':strata.unsupportedReason;$('select-strata').hidden=!strata.supported;$('select-strata').disabled=busy;}
}
function showConnection(result){$('sharing-controls').hidden=!result?.sharingEndpoint;$('sharing-endpoint').textContent=result?.sharingEndpoint?'API compartilhada: '+result.sharingEndpoint:'';$('connection').hidden=!result;$('firewall-controls').hidden=snapshot?.platform!=='win32'||!result||result.scope==='Local';$('runtime-values').hidden=!result?.runtime||!Object.keys(result.runtime).length;if(result?.runtime){const r=result.runtime,parts=[r.context?`contexto ${r.context}`:'',r.gpuLayers?`camadas na GPU ${r.gpuLayers}`:'',r.slots?`sessões ${r.slots}`:'',r.ubatch?`microbatch ${r.ubatch}`:'',r.kvTokens?`cache KV ${r.kvTokens} tokens`:'',r.concurrency?`concorrência máxima ${r.concurrency}x`:''].filter(Boolean);$('runtime-values').textContent=parts.length?`Em uso: ${parts.join(' · ')}`:'';}
  if(result){$('endpoint').textContent=`API: ${result.endpoint} · Modelo API: ${result.modelId} · Interface: ${result.remoteUrl}`;if(result.scope!=='Local')$('firewall-range').value=result.scope==='Tailscale'?'100.64.0.0/10':result.host.split('.').slice(0,3).join('.')+'.0/24';}}
async function refresh(preferred?: string){snapshot=await window.llama.state();const s=snapshot;renderAudio(s);$('app-version').textContent='· v'+s.appVersion;$('update-check').checked=s.config.updateCheck!==false;showUpdate(s.update);const old=preferred||s.config.selectedModelPath||$('model').value;
  if(currentView===null)showView((!anyEngineReady(s)||!s.models.length||!s.config.selectedModelPath)?'settings':'llama');
  $('memory').textContent=bytes(s.hardware.memoryBytes);$('cpu').textContent=`${s.hardware.logicalCores} threads`;$('models-memory').textContent=bytes(s.hardware.memoryBytes);$('models-cpu').textContent=`${s.hardware.logicalCores} threads`;$('local-count').textContent=String(s.models.length);
  $('firewall-rules-card').hidden=s.platform!=='win32';$('platform').textContent=({win32:'Windows',linux:'Linux',darwin:'macOS'})[s.platform]||s.platform;$('engine-status').textContent=s.engineReady?'Pronto':'Pendente';$('settings-engine-status').textContent=s.engineReady?'Motor pronto':'Motor pendente';$('engine-badge').textContent=s.engineReady?'Motor pronto':'Motor pendente';$('settings-engine-badge').textContent=s.engineReady?'Pronto':'Pendente';$('engine-path').textContent=s.config.engineDir||'Nenhuma pasta selecionada';{const llama=s.engines?.find(e=>e.id==='llamacpp');$('engine-build').textContent=llama?.build?`Motor principal: ${llama.version}`:'';$('engine-build').hidden=!llama?.build;}fillBackends(s);fillInstalledEngines(s);$('folder-0').textContent=s.config.modelDirs[0]||'Não configurado';$('folder-1').textContent=s.config.modelDirs[1]||'Não configurado';
  fillModelSelectors(s.models.filter(m=>!m.decision),old,!preferred);$('setup-hint').hidden=anyEngineReady(s)&&s.models.length>0;updateModelDetail();fillEngines(s);
  $('stop').hidden=!s.running;updateEngineControls();$('save-settings-profile').disabled=!s.models.length;$('stop-chat').hidden=!s.chatRunning;if(!s.chatRunning)$('stop-chat').disabled=false;$('send-chat').disabled=!s.chatReady;
  // Um refresh no meio (outro modelo iniciando) não apaga o endereço e as sessões escolhidos e ainda não usados.
  const access=$('access-host'),typedHost=access.value,savedAccess=`${s.config.accessHost}|${s.config.parallel}`,keepTyped=access.dataset.saved===savedAccess;access.dataset.saved=savedAccess;
  const wantedHost=keepTyped?typedHost:s.config.accessHost;
  $('access-host').replaceChildren(...s.accessOptions.map(item=>{const o=document.createElement('option');o.value=item.host;o.textContent=item.name;return o;}));$('access-host').value=s.accessOptions.some(x=>x.host===wantedHost)?wantedHost:'127.0.0.1';if(!keepTyped)$('parallel').value=s.config.parallel||1;$('access-host').disabled=s.running;$('parallel').disabled=s.running;$('rotate-key').disabled=s.running;updateNetwork();showConnection(s.active);showVerdict('main-resources',s.active?.resources);fillReviewer(s);fillDecider(s);fillControlApi(s);
  await loadGuidance();
}

$('nav-llama').onclick=()=>showView('llama');$('nav-monitor').onclick=()=>showView('monitor');$('nav-models').onclick=()=>showView('models');$('nav-settings').onclick=()=>showView('settings');$('open-settings').onclick=()=>showView('settings');$('open-models').onclick=()=>showView('models');
$('finish-setup').onclick=()=>action(async()=>{await window.llama.completeSetup();await refresh();showView('llama');});
$('model').addEventListener('change',()=>{if(!discardEdits()){restorePicks();return;}const path=$('model').value;$('settings-model').value=path;updateModelDetail();if(path)action(()=>window.llama.selectModel(path));});$('settings-model').addEventListener('change',()=>{if(!discardEdits()){restorePicks();return;}const path=$('settings-model').value;$('model').value=path;$('settings-engine').value='';updateModelDetail();if(path)action(()=>window.llama.selectModel(path));});
$('settings-engine').addEventListener('change',()=>{if(!discardEdits()){restorePicks();return;}updateModelDetail();});
$('main-engine').addEventListener('change',()=>action(async()=>{const dir=$('main-engine').value;if(!dir||dir===mainEngineDir())return;if(!discardEdits()){restorePicks();return;}
  try{await window.llama.setMainEngine(dir);}finally{await refresh();}
  $('settings-engine').value=mainEngineDir();updateModelDetail();
  const m=selected();message(`Motor do principal: ${keyLabel(engineKeyOf(dir))}. ${m&&savedProfileFor(m,dir)?'Usa o perfil salvo deste modelo para ele.':'Este modelo ainda não tem perfil para ele: usa o ajuste padrão.'}`);}));
$('edit-profile').onclick=()=>{const m=selected();if(m&&discardEdits()){$('settings-model').value=m.path;$('settings-engine').value=(m.engine||'llamacpp')==='llamacpp'?mainEngineDir():'';updateModelDetail();}showView('settings');$('settings-model').scrollIntoView({behavior:'smooth',block:'center'});};
$('open-engines-root').onclick=()=>action(()=>window.llama.openEngineDir());
$('refresh').onclick=()=>action(()=>{reviewerCheck.key='';return refresh();});$('refresh-settings-models').onclick=()=>action(()=>refresh());$('refresh-guidance').onclick=()=>action(async()=>{guidance=null;await loadGuidance();});
document.querySelectorAll<HTMLElement>('[data-folder]').forEach(b=>b.onclick=()=>action(async()=>{await window.llama.chooseDir('models',Number(b.dataset.folder));await refresh();}));
document.querySelectorAll<HTMLElement>('[data-clear-folder]').forEach(b=>b.onclick=()=>action(async()=>{await window.llama.clearDir(Number(b.dataset.clearFolder));await refresh();}));
document.querySelectorAll<HTMLElement>('[data-open-folder]').forEach(b=>b.onclick=()=>action(()=>window.llama.openModelDir(Number(b.dataset.openFolder))));
$('select-engine').onclick=()=>action(async()=>{await window.llama.chooseDir('engine');await refresh();});
$('select-strata').onclick=()=>action(async()=>{await window.llama.chooseDir('strata');await refresh();message('Pasta do Strata configurada. As configurações strata-*.json aparecem na lista de modelos.');});
$('select-vllm').onclick=()=>action(async()=>{await window.llama.chooseDir('vllm');await refresh();});
$('refresh-engines').onclick=()=>action(async()=>{await window.llama.refreshEngines();await refresh();});
$('vllm-help').onclick=()=>action(()=>window.llama.openEngineLink(snapshot?.platform==='win32'?'docker':'vllm'));
$('engine-models-link').onclick=()=>{showView('models');$('engine-models').scrollIntoView({behavior:'smooth'});};$('strata-link').onclick=()=>action(()=>window.llama.openEngineLink('strata'));$('polystrata-link').onclick=()=>action(()=>window.llama.openEngineLink('polystrata'));
$('install-vllm').onclick=()=>action(async()=>{message('Preparando o vLLM. O registro do motor mostra o andamento.');$('install-vllm').disabled=true;$('engine-progress').hidden=false;try{await window.llama.installVllm();message('vLLM pronto.');await refresh();}finally{$('install-vllm').disabled=false;$('engine-progress').hidden=true;}});
$('import-profiles').onclick=()=>action(async()=>{const result=await window.llama.importLegacyProfiles();if(!result)return;await refresh();message(`Perfis importados: ${result.imported}. Sem modelo no local configurado: ${result.missing}. Já existentes: ${result.existing}. Linhas inválidas: ${result.invalid}.`);});
$('engine-backend').onchange=updateBackendHint;
$('install-engine').onclick=()=>action(async()=>{message('Buscando release oficial do llama.cpp…');$('install-engine').disabled=true;$('engine-backend').disabled=true;$('download-progress').hidden=false;try{const result=await window.llama.installEngine($('engine-backend').value),done=result?.installed;await refresh();
    message(!done?'Motor instalado.':`Motor ${done.label} instalado${done.replaced?'; o anterior do mesmo tipo foi substituído e os perfis continuam valendo':''}.${done.main?'':' Ele ficou disponível: escolha-o em Motor, na tela Llama, ou no revisor e no decisor.'}${done.failed?.length?` Não foi possível apagar a pasta antiga (${done.failed.join(', ')}); apague-a pelo botão Abrir pasta dos motores.`:''}`,!!done?.failed?.length);}finally{$('install-engine').disabled=false;$('engine-backend').disabled=false;$('download-progress').hidden=true;}});
$('hf-moe').onclick=()=>action(()=>window.llama.openHF('moe'));$('hf-dense').onclick=()=>action(()=>window.llama.openHF('dense'));$('hf-full').onclick=()=>action(()=>window.llama.openHF('full'));const hfQuantized=$('hf-quantized');if(hfQuantized)hfQuantized.onclick=()=>action(()=>window.llama.openHF('quantized'));const hfAll=$('hf-all');if(hfAll)hfAll.onclick=()=>action(()=>window.llama.openHF('all'));
$('update-available').onclick=()=>{showView('settings');$('update-card').scrollIntoView({behavior:'smooth'});};
$('check-update').onclick=()=>updateAction(async()=>{$('check-update').disabled=true;$('update-message').textContent='Consultando releases…';try{showUpdate(await window.llama.checkUpdate());$('update-message').textContent='';}finally{$('check-update').disabled=false;}});
$('update-check').onchange=()=>updateAction(()=>window.llama.setUpdateCheck($('update-check').checked));
$('install-update').onclick=()=>updateAction(async()=>{
  const outcome={restarting:()=>'Atualização instalada. O launcher vai reabrir na versão nova.',installer:()=>'Instalador aberto. O launcher será fechado para concluir a atualização.',opened:()=>'Imagem de disco aberta. Arraste o Llama Desktop Launcher para Aplicativos, substitua a versão atual e abra o app novamente.',appimage:r=>`Nova AppImage salva em ${r.file}. Feche este app e abra a nova versão.`,package:r=>`Pacote verificado salvo em ${r.file}. Feche o launcher e instale com: ${r.command}`,cancelled:r=>`Atualização cancelada. O pacote verificado ficou em ${r.file}.`};
  $('install-update').disabled=true;$('check-update').disabled=true;$('update-progress').hidden=false;$('update-message').textContent='Baixando e conferindo o pacote…';
  try{const result=await window.llama.installUpdate();$('update-message').textContent=outcome[result.action](result);}
  finally{$('install-update').disabled=false;$('check-update').disabled=false;$('update-progress').hidden=true;}
});
$('apply-recipe').onclick=()=>action(async()=>{if(!recipe)return;applySettings(recipe.settings);$('tuning-message').textContent='Receita aplicada aos campos. Confira e salve o perfil deste modelo.';});
document.querySelectorAll<HTMLElement>('[data-engine-link]').forEach(b=>b.onclick=()=>action(()=>window.llama.openEngineLink(b.dataset.engineLink as string)));
document.querySelectorAll<HTMLElement>('[data-doc]').forEach(b=>b.onclick=()=>action(()=>window.llama.openManual(b.dataset.lang as 'pt-BR'|'en',b.dataset.doc as 'MANUAL'|'INTEGRATION'|'DIAGNOSTICS')));
$('guide-integration').onclick=()=>action(()=>window.llama.openManual('pt-BR','INTEGRATION'));$('guide-diagnostics').onclick=()=>action(()=>window.llama.openManual('pt-BR','DIAGNOSTICS'));
async function firewallRulesAction(fn){const box=$('firewall-rules-message');box.classList.remove('error');for(const id of ['list-firewall-rules','remove-firewall-rules'])$(id).disabled=true;try{box.textContent=await fn();}catch(e){box.textContent=e.message||String(e);box.classList.add('error');}finally{for(const id of ['list-firewall-rules','remove-firewall-rules'])$(id).disabled=false;}}
$('list-firewall-rules').onclick=()=>firewallRulesAction(async()=>{const rules=await window.llama.listFirewallRules();return rules.length?`${rules.length} regra(s) do launcher no Windows: ${rules.map(r=>r.displayName||r.name).join(', ')}.`:'Nenhuma regra do launcher no Windows Firewall.';});
$('remove-firewall-rules').onclick=()=>firewallRulesAction(async()=>{$('firewall-rules-message').textContent='Procurando regras do launcher…';const result=await window.llama.removeFirewallRules();if(!result.removed&&!result.remaining)return 'Nenhuma regra do launcher para remover.';return result.remaining?`${result.removed} regra(s) removida(s); ${result.remaining} continuam no Windows. Tente de novo ou remova pelo wf.msc.`:`${result.removed} regra(s) do launcher removida(s).${snapshot?.active&&snapshot.active.scope!=='Local'?' Clientes de outros computadores deixam de conectar até você criar a regra de novo.':''}`;});
$('copy-diagnostics').onclick=()=>action(async()=>{const box=$('diagnostics-message');box.classList.remove('error');$('copy-diagnostics').disabled=true;try{const report=await window.llama.copyDiagnosticReport();$('diagnostics-preview').textContent=report;$('diagnostics-preview').hidden=false;box.textContent='Relatório copiado. Confira o texto abaixo antes de colar em uma issue ou mensagem.';}catch(e){box.textContent=e.message||String(e);box.classList.add('error');}finally{$('copy-diagnostics').disabled=false;}});
$('recommend').onclick=()=>action(async()=>{const m=selectedSettingsModel();if(!m)throw Error('Selecione um modelo para calcular os ajustes.');applySettings(await window.llama.recommend(m.path));await loadSchema(false);
  if((m.engine||'llamacpp')==='vllm'){$('tuning-message').textContent='Sugestão do vLLM aplicada aos campos (config.json e VRAM).';if(confirm('Sugestão aplicada. Quer rodar o autotuning do vLLM agora? Ele sobe o servidor várias vezes, recarregando o modelo a cada tentativa, e leva alguns minutos.'))$('tune').click();return;}
  $('tuning-message').textContent='Sugestão aplicada aos campos. Confira os valores e salve o perfil deste modelo.';});
$('fit-values').onclick=()=>action(()=>computeFit(true));
function tuneErrorSummary(e){const text=String(e).replace(/\s+/g,' ').trim();const prefix=(/^[^:]{0,60}falhou/.exec(text)||[''])[0];const m=/\berror[^:]{0,40}:\s*(.+?)(?=\s+[a-z]+(?:_[a-z0-9]+)+:|$)/i.exec(text);if(m&&m[1].trim())return (prefix?prefix+': ':'')+m[1].trim();return text.length>180?text.slice(0,180)+'…':text;}
function tuneRow(r){const tr=document.createElement('tr');const cells=[r.label,r.method,Number.isFinite(r.promptTps)?r.promptTps.toFixed(1):'—',Number.isFinite(r.generationTps)?r.generationTps.toFixed(1):'—',r.error?r.error:Number.isFinite(r.draftAcceptance)&&r.draftAcceptance!==null?`aceite ${Math.round(r.draftAcceptance*100)}%`:'ok'];cells.forEach((c,i)=>{const td=document.createElement('td');if(i===4&&r.error){const full=String(c);const sum=tuneErrorSummary(full);const head=document.createElement('div');head.className='tune-error';head.textContent=sum;td.append(head);if(sum!==full){const det=document.createElement('details');det.className='tune-log';const s=document.createElement('summary');s.textContent='Mensagem completa';const pre=document.createElement('pre');pre.textContent=full;det.append(s,pre);td.append(det);}}else td.textContent=String(c);if(i>=2&&i<=3)td.className='num';tr.append(td);});if(r.error)tr.className='failed';return tr;}
$('tune').onclick=()=>action(async()=>{const m=selectedSettingsModel();if(!m)throw Error('Selecione um modelo.');
  const vllm=(m.engine||'llamacpp')==='vllm',options={budgetMinutes:Number($('tune-budget').value),priority:$('tune-priority').value as TuneOptions['priority']};
  $('cancel-tune').hidden=false;updateEngineControls();$('tuning-message').textContent=vllm?'Otimizando o vLLM: cada tentativa recarrega o modelo.':'Otimizando: primeiro o teto de memória, depois o llama-bench.';
  try{const result=await window.llama.tune(m.path,settings(),{...options,engineDir:settingsEngineDir()});applySettings(result.settings);await loadSchema(false);
    $('tune-results-body').replaceChildren(...result.results.map(tuneRow));$('tune-results').hidden=false;
    const b=result.best,end=result.stopped==='budget'?' O tempo acabou antes de testar tudo.':result.stopped==='cancelled'?' Cancelado: aplicado o melhor até aqui.':'';
    $('tuning-message').textContent=`Melhor: ${b.label} · geração ${b.generationTps.toFixed(1)} tokens/s · prompt ${b.promptTps.toFixed(1)} tokens/s.${end} Confira os campos e salve o perfil.`;}
  finally{$('cancel-tune').hidden=true;updateEngineControls();}});
$('cancel-tune').onclick=()=>action(async()=>{$('tuning-message').textContent='Cancelando o teste…';await window.llama.cancelTune();});
$('save-settings-profile').onclick=()=>action(async()=>{const box=$('save-message');box.classList.remove('error');box.textContent='Salvando…';
  const m=selectedSettingsModel(),dir=settingsEngineDir();
  try{if(!m)throw Error('Selecione um modelo para salvar os ajustes.');snapshot.config=(await window.llama.saveProfile(m.path,settings(),dir)).config;dirty=false;fillReviewerEffort(snapshot);fillEngineSelects();updateModelDetail();}
  catch(error){box.textContent=error.message;box.classList.add('error');throw error;}
  const text=`Perfil de ${m.name} para ${keyLabel(profileKeyFor(m,dir))} salvo às ${new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}.`;box.textContent=text;$('settings-message').textContent=text;$('message').textContent=text;});
$('access-host').onchange=updateNetwork;
$('show-key').onclick=()=>action(async()=>{if(!$('key-value').hidden){$('key-value').hidden=true;$('key-value').textContent='';return;}$('key-value').textContent=await window.llama.getKey();$('key-value').hidden=false;});
$('copy-key').onclick=()=>action(async()=>{await window.llama.copyKey();message('Chave copiada. Evite colá-la em locais públicos.');});$('rotate-key').onclick=()=>action(async()=>{$('key-value').textContent=await window.llama.rotateKey();$('key-value').hidden=false;message('Nova chave criada. A anterior deixou de funcionar.');});
for(const platform of ['bash','powershell'] as const)$('copy-opencode-'+platform).onclick=()=>action(async()=>{await window.llama.copyClientSetup($('client-application').value,platform,false);message('Comando copiado. Execute na pasta do projeto; a chave será solicitada no terminal.');});
  const clientHints={opencode:'Cole o comando no terminal dentro da pasta do projeto. Requer OpenCode instalado.',aider:'Cole o comando no terminal dentro da pasta do projeto. Requer Aider instalado.',pi:'Mescle a configuração em ~/.pi/agent/models.json e selecione o modelo do provider llama-local em /model.',hermes:'Mescle o bloco model no config.yaml do Hermes. Versões atuais exigem ao menos 64000 tokens por sessão para ferramentas; ajuste o servidor antes de usar.',continue:'Mescle o bloco models no config.yaml do Continue, preservando os modelos existentes.',cline:'Escolha OpenAI Compatible nas configurações do Cline e preencha os campos copiados.',codex:'Experimental: mescle em ~/.codex/config.toml e defina LLAMA_API_KEY. Requer Responses API; conexão ainda não validada com este motor.',generic:'Use os campos copiados em outro cliente OpenAI Compatible. A compatibilidade de ferramentas depende do modelo.'};
  function updateClient(){const selected=$('client-application').value,commands=['opencode','aider'].includes(selected);$('client-hint').textContent=clientHints[selected];for(const id of ['copy-opencode-bash','copy-opencode-powershell','copy-shared-bash','copy-shared-powershell'])$(id).hidden=!commands;}
  $('client-application').onchange=updateClient;updateClient();
  for(const shared of [false,true])$(shared?'copy-shared-config':'copy-client-config').onclick=()=>action(async()=>{await window.llama.copyClientSetup($('client-application').value,'config',shared);message(shared?'Configuração com credencial temporária copiada. Compartilhe apenas com pessoas autorizadas.':'Configuração copiada. No acesso pela rede, substitua o marcador pela chave da API.');});
$('copy-shared-link').onclick=()=>action(async()=>{await window.llama.copySharedLink();message('Link com acesso copiado. Compartilhe na rede interna ou Tailscale.');});
$('revoke-shared-access').onclick=()=>action(async()=>{await window.llama.revokeSharedAccess();message('Links e comandos compartilhados anteriores foram revogados. Copie novos para liberar acesso novamente.');});
for(const platform of ['bash','powershell'] as const)$('copy-shared-'+platform).onclick=()=>action(async()=>{await window.llama.copyClientSetup($('client-application').value,platform,true);message('Comando com acesso copiado. Contém credencial de sessão; compartilhe apenas com quem poderá usar o modelo.');});
$('copy-endpoint').onclick=()=>action(async()=>{await window.llama.copyEndpoint();message('Link da API copiado.');});$('copy-browser-link').onclick=()=>action(async()=>{await window.llama.copyBrowserLink();message('Link da interface copiado. Envie também a chave de API por um canal seguro.');});
$('create-firewall').onclick=()=>action(async()=>{$('create-firewall').disabled=true;try{await window.llama.createFirewallRule($('firewall-range').value.trim());message(snapshot?.active?.engine==='strata'?'Regras criadas. Atenção: no Strata a regra libera o python.exe do sistema nessa porta e faixa, e continua depois que o servidor para. Remova-a quando não precisar mais em Configurações > 07 · Firewall do Windows.':'Regras de firewall criadas para a API e o compartilhamento na faixa informada. Elas continuam no Windows depois que o servidor para; remova em Configurações > 07.');}finally{$('create-firewall').disabled=false;}});
async function launchServer(openBrowser: boolean){
  await action(async()=>{
    const m=selected();if(!m&&!snapshot?.active)throw Error('Escolha um modelo.');
    for(const id of ['start-server','launch','start-chat','open-cli-terminal'])$(id).disabled=true;
    const wasRunning=!!snapshot?.active;
    message(wasRunning?'Abrindo interface…':'Carregando modelo…');
    if(!wasRunning)$('log').textContent=`[launcher] Carregando modelo ${m.name} no servidor...\n`;
    try {
      await window.llama.launch(m?.path||'',null,{host:$('access-host').value,parallel:Number($('parallel').value),openBrowser});
      message(openBrowser?'Interface aberta. O servidor permanece ativo.':'Servidor iniciado. Use o link da API para conectar seu cliente.');
    } finally {await refresh();}
  });
}
$('start-server').onclick=()=>launchServer(false);
$('launch').onclick=()=>launchServer(true);
$('stop').onclick=()=>action(async()=>{await window.llama.stop();message('Encerrando servidor…');});
$('start-chat').onclick=()=>action(async()=>{const m=selected();if(!m)throw Error('Escolha um modelo.');$('chat-output').textContent='Carregando modelo…\n';$('start-chat').disabled=true;$('stop-chat').hidden=false;$('send-chat').disabled=false;$('launch').disabled=true;$('start-server').disabled=true;try{await window.llama.startChat(m.path,null);}catch(e){$('start-chat').disabled=false;$('stop-chat').hidden=true;$('send-chat').disabled=true;$('launch').disabled=false;$('start-server').disabled=false;throw e;}});
$('open-cli-terminal').onclick=()=>action(async()=>{const m=selected();if(!m)throw Error('Escolha um modelo.');await window.llama.openCliTerminal(m.path,null);message('CLI aberto em um terminal separado. Encerre-o nessa janela quando terminar.');});
$('send-chat').onclick=()=>action(async()=>{const value=$('chat-input').value;if(!value.trim())return;await window.llama.sendChat(value);$('chat-input').value='';});$('chat-input').addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();$('send-chat').click();}});$('stop-chat').onclick=()=>action(async()=>{await window.llama.stopChat();$('stop-chat').disabled=true;});
$('copy-guidance-prompt').onclick=()=>action(async()=>{const prompt=await window.llama.copyGuidancePrompt();$('prompt-text').textContent=prompt||guidance?.prompt||'';$('prompt-text').hidden=!$('prompt-text').textContent; $('guidance-message').textContent='Prompt copiado. Você pode colá-lo em qualquer conversa com um modelo.';});
$('analyze-model').onclick=()=>action(async()=>{const m=selected()||snapshot?.models?.[0];if(!m)throw Error('Instale um modelo GGUF antes de pedir a análise.');$('model').value=m.path;$('settings-model').value=m.path;updateModelDetail();await window.llama.selectModel(m.path);showView('llama');$('chat-output').textContent='Análise de hardware e ajustes sugeridos. Revise a resposta antes de alterar configurações.\n\n';$('start-chat').disabled=true;$('stop-chat').hidden=false;$('send-chat').disabled=true;$('launch').disabled=true;$('start-server').disabled=true;try{await window.llama.analyzeWithModel(m.path,null);}catch(e){$('start-chat').disabled=false;$('stop-chat').hidden=true;$('send-chat').disabled=true;$('launch').disabled=false;$('start-server').disabled=false;throw e;}});
window.llama.onProgress(p=>{for(const [bar,text] of [['progress-bar','progress-text'],['engine-progress-bar','engine-progress-text']]){$(bar).style.width=`${Math.min(100,p.percent)}%`;$(text).textContent=`${p.label}: ${p.percent}%`;}});window.llama.onEnginesChanged(()=>{refresh().catch(()=>{});});window.llama.onTuneProgress(text=>{$('tuning-message').textContent=text;});
window.llama.onUpdateAvailable(info=>showUpdate(info));window.llama.onUpdateProgress(p=>{$('update-progress-bar').style.width=`${Math.min(100,p.percent)}%`;$('update-progress-text').textContent=`${p.label}: ${p.percent}%`;});
window.llama.onLog(line=>{const box=$('log');const current=box.textContent.startsWith('Nenhum registro ainda')?'':box.textContent;box.textContent=(current+line).slice(-30000);box.scrollTop=box.scrollHeight;});
window.llama.onStopped(code=>{message(`Servidor encerrado (${code??'sem código'}).`);snapshot.active=null;showConnection(null);$('stop').hidden=true;$('launch').disabled=false;$('access-host').disabled=false;$('parallel').disabled=false;$('rotate-key').disabled=false;refresh().catch(e=>message(e.message,true));});
window.llama.onChatOutput(data=>{const box=$('chat-output');box.textContent=(box.textContent+data.text).slice(-100000);box.scrollTop=box.scrollHeight;});
window.llama.onChatStopped(result=>{$('chat-output').textContent+=`\n[Conversa encerrada: ${result.code??result.signal??'sem código'}]\n`;$('stop-chat').hidden=true;$('stop-chat').disabled=false;$('send-chat').disabled=true;$('start-chat').disabled=false;$('launch').disabled=false;refresh().catch(e=>message(e.message,true));});
// Decisor: segundo llama-server para modelos de decisão (d1-Omni, Julia-1, Kev-4B…), ao lado do principal.
// Cada papel pode usar outro motor llama.cpp: a lista de dispositivos é a do motor de cada um.
type EngineDevice={name: string; description: string; totalMiB: number; freeMiB: number};
type Role='reviewer'|'decider';
const roleDevices: Record<Role,{dir: string; list: EngineDevice[] | null; loading: boolean}>={reviewer:{dir:'',list:null,loading:false},decider:{dir:'',list:null,loading:false}};
function roleEngineDir(s: any,role: Role){return String(s?.roleEngines?.[role]?.dir||s?.config?.engineDir||'');}
function loadRoleDevices(s: any,role: Role){
  const dir=roleEngineDir(s,role),entry=roleDevices[role];
  if(entry.dir!==dir){entry.dir=dir;entry.list=null;}
  if(entry.list||entry.loading||!s.engineReady)return;
  entry.loading=true;
  window.llama.deciderDevices(role).then(list=>{if(entry.dir===dir)entry.list=list||[];}).catch(()=>{if(entry.dir===dir)entry.list=[];})
    .finally(()=>{entry.loading=false;if(snapshot){fillDecider(snapshot);fillReviewer(snapshot);}});
}
// "Mesmo do principal" e os outros motores já baixados (cada download fica na própria pasta).
function fillRoleEngine(s: any,role: Role,running: boolean){
  const select=$(`${role}-engine`),engines=s.llamaEngines||[],main=engines.find((e: any)=>e.main);
  const others=engines.filter((e: any)=>!e.main);
  const same=option('',`Igual ao principal${main?` (${main.keyLabel||main.label})`:''}`);same.title=main?`Mesmo motor do principal: ${main.label}`:'Mesmo motor do principal';
  select.replaceChildren(same,...others.map((e: any)=>{const item=option(e.dir,e.label);item.title=e.label;return item;}));
  const info=s.roleEngines?.[role]||{};
  select.value=info.same?'':String(info.dir||'');
  select.disabled=running||!others.length;
  select.title=!others.length?'Só há um motor instalado. Para usar outro aqui (ex.: Vulkan para a GPU integrada), baixe-o em Configurações e volte o principal para o que preferir: os dois ficam disponíveis.':
    info.missing?'O motor escolhido não existe mais: usando o do principal.':'';
  explainDisabled(select);
}
// Campo desativado não mostra a dica ao passar o mouse: a etiqueta em volta dele repete o motivo.
function explainDisabled(select: HTMLElement){const label=select.closest('label');if(label)label.title=(select as HTMLSelectElement).disabled?select.title:'';}
function deciderMessage(text: string,error=false){const box=$('decider-message');box.textContent=text;box.classList.toggle('error',error);}
async function deciderAction(fn: () => Promise<any>){try{await fn();}catch(e){deciderMessage(e.message||String(e),true);}}
function option(value: string,text: string){const o=document.createElement('option');o.value=value;o.textContent=text;return o;}
// O "free" do --list-devices ignora o que os outros processos usam: aqui vai só o total.
function deviceOptions(role: Role){return [option('','Automático'),...(roleDevices[role].list||[]).map(x=>option(x.name,`${x.name} — ${x.description} (${(x.totalMiB/1024).toFixed(1)} GB no total)`)),option('cpu','Só CPU')];}
function showVerdict(id: string,result?: {level: string; text: string} | null,prefix=''){const box=$(id);box.hidden=!result;box.className=`resources${result?` ${result.level}`:''}`;box.textContent=result?prefix+result.text:'';}
function renderDeciderModels(container: HTMLElement,s: any){
  const local=(s.models||[]).filter((m: any)=>m.decision);container.replaceChildren();
  for(const item of s.decider?.models||[]){const card=document.createElement('article');card.className='suggestion';const title=document.createElement('strong');title.textContent=item.name;
    const have=local.some((m: any)=>new RegExp(item.match,'i').test(m.name));if(have){const tag=document.createElement('span');tag.className='local-tag';tag.textContent='nas suas pastas';title.append(tag);}
    const facts=document.createElement('p');facts.textContent=`${item.size} · ${item.media} · ${item.languages}`;const note=document.createElement('p');note.textContent=item.note;
    const actions=document.createElement('div');actions.className='suggestion-actions';const open=document.createElement('button');open.type='button';open.className='secondary small';open.textContent='Ver no Hugging Face ↗';open.onclick=()=>action(()=>window.llama.openEngineLink(item.id));actions.append(open);
    card.append(title,facts,note,actions);container.append(card);}
}
function fillDecider(s: any){
  const d=s.decider||{},cfg=d.config||{},running=!!d.running,models=(s.models||[]).filter((m: any)=>m.decision);
  const modelSelect=$('decider-model'),previous=modelSelect.value||cfg.modelPath||'';
  modelSelect.replaceChildren(...(models.length?models.map((m: any)=>option(m.path,`${m.name} · ${(m.size/1024**3).toFixed(1)} GB`)):[option('','Nenhum modelo de decisão nas pastas')]));
  if(models.some((m: any)=>m.path===(d.active?.modelPath||previous)))modelSelect.value=d.active?.modelPath||previous;
  const deviceSelect=$('decider-device'),wanted=deviceSelect.dataset.ready?deviceSelect.value:String(cfg.device||'');deviceSelect.dataset.ready='1';
  fillRoleEngine(s,'decider',running);loadRoleDevices(s,'decider');
  deviceSelect.replaceChildren(...deviceOptions('decider'));
  if(wanted&&![...deviceSelect.options].some(o=>o.value===wanted))deviceSelect.append(option(wanted,wanted));deviceSelect.value=d.active?.device??wanted;
  if(!$('decider-context').value||d.active)$('decider-context').value=d.active?.context||cfg.context||'4096';
  const hostSelect=$('decider-host'),host=d.active?.host||hostSelect.value||cfg.host||'127.0.0.1';
  hostSelect.replaceChildren(...(s.accessOptions||[]).map((x: any)=>option(x.host,x.name)));hostSelect.value=(s.accessOptions||[]).some((x: any)=>x.host===host)?host:'127.0.0.1';
  for(const id of ['decider-model','decider-device','decider-context','decider-host'])$(id).disabled=running;
  // O processo existe antes de o modelo carregar: até lá não há endereço (active), só "Carregando…".
  const ready=running&&!!d.active;
  $('start-decider').hidden=running;$('start-decider').disabled=!models.length||!s.engineReady;$('stop-decider').hidden=!running;$('copy-decider-endpoint').hidden=!ready;$('test-decider').disabled=!ready;
  $('decider-badge').textContent=ready?`Ativo · ${d.active.scope||''}`:running?'Carregando…':'Parado';
  $('decider-endpoint').hidden=!ready;$('decider-endpoint').textContent=ready?`API: ${d.active.endpoint} · ${d.active.name} · dispositivo ${d.active.device==='cpu'?'CPU':d.active.device||'automático'} · contexto ${d.active.context}`:'';
  showVerdict('decider-resources',d.active?.resources);
  const mainDevice=String(s.config?.engineProfiles?.[s.config?.selectedModelPath]?.[s.mainEngineKey]?.device||'');
  const chosen=models.find((m: any)=>m.path===modelSelect.value),small=!!chosen&&chosen.size<=(d.cpuMaxBytes||0);
  $('decider-hint').textContent=!s.engineReady?'Instale o llama.cpp em Configurações para usar o decisor.':!models.length?'Nenhum GGUF de decisão nas pastas de modelos. Baixe um dos modelos sugeridos abaixo para uma das pastas e clique em Atualizar lista.':
    small?(deviceSelect.value==='cpu'?'Modelo muito pequeno: responde rápido na CPU e deixa as GPUs para o principal e o revisor.':'Este modelo é muito pequeno: escolha Só CPU. Ele responde rápido e deixa as GPUs para o principal e o revisor.'):
    mainDevice&&mainDevice===deviceSelect.value?`O modelo principal também usa ${mainDevice}: os dois dividem a memória dessa placa. Prefira outra GPU (como a integrada) ou Só CPU.`:'Escolha uma placa que o modelo principal não usa (a GPU integrada, por exemplo) ou Só CPU, para os dois rodarem juntos sem disputar memória.';
  renderDeciderModels($('decider-models'),s);renderDeciderModels($('models-decider-list'),s);
}
for(const id of ['decider-model','decider-device'])$(id).addEventListener('change',()=>{if(snapshot)fillDecider(snapshot);});
$('start-decider').onclick=()=>deciderAction(async()=>{const path=$('decider-model').value;if(!path)throw Error('Escolha um modelo de decisão.');
  $('start-decider').disabled=true;deciderMessage('Carregando o modelo de decisão…');$('decider-log').textContent='';
  try{await window.llama.startDecider(path,{device:$('decider-device').value,context:$('decider-context').value.trim(),host:$('decider-host').value});deciderMessage('Decisor pronto. Use o link da API ou teste uma decisão abaixo.');$('decider-test-box').open=true;}
  finally{await refresh();}});
$('stop-decider').onclick=()=>deciderAction(async()=>{await window.llama.stopDecider();deciderMessage('Encerrando o decisor…');});
$('copy-decider-endpoint').onclick=()=>deciderAction(async()=>{await window.llama.copyDeciderEndpoint();deciderMessage(snapshot?.decider?.active?.scope==='Local'?'Link da API copiado.':'Link da API copiado. Na rede, envie também a chave de API (a mesma do servidor principal).');});
$('decider-guide').onclick=()=>action(()=>window.llama.openEngineLink('deciderAll'));
$('test-decider').onclick=()=>deciderAction(async()=>{$('test-decider').disabled=true;deciderMessage('Perguntando ao decisor…');
  try{const r=await window.llama.testDecider({state:$('decider-state').value,question:$('decider-question').value,options:$('decider-options').value});
    const box=$('decider-result');const head=document.createElement('strong');head.textContent=r.headline;box.replaceChildren(head,...r.rows.map(([label,p])=>{const row=document.createElement('div');row.className='decider-row';const name=document.createElement('span');name.textContent=label;const bar=document.createElement('span');const fill=document.createElement('i');fill.style.width=`${Math.max(1,Math.round(p*100))}%`;bar.append(fill);const value=document.createElement('span');value.textContent=`${(p*100).toFixed(1)}%`;row.append(name,bar,value);return row;}));box.hidden=false;
    deciderMessage(`Resposta em ${r.ms} ms.`);}
  finally{$('test-decider').disabled=!snapshot?.decider?.active;}});
window.llama.onDeciderLog(line=>{const box=$('decider-log');const current=box.textContent.startsWith('Nenhum registro ainda')?'':box.textContent;box.textContent=(current+line).slice(-30000);box.scrollTop=box.scrollHeight;});
// Revisor: segundo modelo que gera texto, com a conta de memória antes de iniciar.
let reviewerCheck: {key: string; result: {level: string; text: string} | null}={key:'',result:null},reviewerTimer: any=null,trio: any=null,trioLoading=false;
function plainError(e: any){return String(e?.message||e).replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'');}
function reviewerMessage(text: string,error=false){const box=$('reviewer-message');box.textContent=text;box.classList.toggle('error',error);}
async function reviewerAction(fn: () => Promise<any>){try{await fn();}catch(e){reviewerMessage(plainError(e),true);}}
function reviewerOptions(){return {device:$('reviewer-device').value,context:$('reviewer-context').value.trim(),host:$('reviewer-host').value||'127.0.0.1'};}
function deviceName(device: string,role: Role='reviewer'){const found=roleDevices[role].list?.find(x=>x.name===device);return device==='cpu'?'CPU':found?`${found.name} (${found.description})`:device||'automático';}
function updateReviewerStart(){
  const s=snapshot;if(!s)return;
  $('start-reviewer').disabled=!$('reviewer-model').value||!s.engineReady||reviewerCheck.result?.level==='no';
}
// Mede de novo só quando muda o que entra na conta: modelo, dispositivo, contexto ou o que está rodando.
function scheduleReviewerCheck(){
  const s=snapshot;if(!s)return;
  if(s.reviewer?.running){clearTimeout(reviewerTimer);reviewerCheck={key:'',result:null};showVerdict('reviewer-resources',s.reviewer.active?.resources);updateReviewerStart();return;}
  const path=$('reviewer-model').value,options=reviewerOptions();
  const key=JSON.stringify([path,options,s.engineReady,s.running,s.active?.modelPath,s.chatRunning,s.decider?.running,s.decider?.active?.modelPath,s.config?.engineDir,roleEngineDir(s,'reviewer')]);
  if(key===reviewerCheck.key){updateReviewerStart();return;}
  clearTimeout(reviewerTimer);reviewerCheck={key,result:null};updateReviewerStart();
  if(!path||!s.engineReady){showVerdict('reviewer-resources',null);return;}
  showVerdict('reviewer-resources',{level:'checking',text:'Medindo a memória…'});
  reviewerTimer=setTimeout(async()=>{
    try{const r=await window.llama.checkReviewer(path,options);if(reviewerCheck.key!==key)return;reviewerCheck.result=r.result;
      showVerdict('reviewer-resources',r.result,options.device||r.result.level==='no'?'':`${deviceName(r.device)} · `);}
    catch(e){if(reviewerCheck.key!==key)return;showVerdict('reviewer-resources',{level:'unknown',text:`Sem medição: ${plainError(e)}`});}
    updateReviewerStart();
  },400);
}
function fillReviewer(s: any){
  const r=s.reviewer||{},cfg=r.config||{},running=!!r.running,ready=running&&!!r.active;
  const models=(s.models||[]).filter((m: any)=>!m.decision&&(m.engine||'llamacpp')==='llamacpp');
  const modelSelect=$('reviewer-model'),wantedModel=r.active?.modelPath||(modelSelect.dataset.ready?modelSelect.value:cfg.modelPath)||'';modelSelect.dataset.ready='1';
  modelSelect.replaceChildren(option('',models.length?'Selecione um modelo':'Nenhum GGUF nas pastas'),...models.map((m: any)=>option(m.path,`${m.name} · ${(m.size/1024**3).toFixed(1)} GB`)));
  modelSelect.value=models.some((m: any)=>m.path===wantedModel)?wantedModel:'';
  // O campo guarda o que foi pedido; com Automático, o dispositivo escolhido aparece no endereço.
  const deviceSelect=$('reviewer-device'),wanted=deviceSelect.dataset.ready?deviceSelect.value:String(cfg.device||'');deviceSelect.dataset.ready='1';
  fillRoleEngine(s,'reviewer',running);loadRoleDevices(s,'reviewer');
  deviceSelect.replaceChildren(...deviceOptions('reviewer'));
  if(wanted&&![...deviceSelect.options].some(o=>o.value===wanted))deviceSelect.append(option(wanted,wanted));deviceSelect.value=wanted;
  if(!$('reviewer-context').value||r.active)$('reviewer-context').value=r.active?.context||cfg.context||'8192';
  const hostSelect=$('reviewer-host'),host=r.active?.host||(hostSelect.dataset.ready?hostSelect.value:cfg.host)||'127.0.0.1';
  hostSelect.dataset.ready='1';
  hostSelect.replaceChildren(...s.accessOptions.map(item=>option(item.host,item.name)));
  hostSelect.value=s.accessOptions.some(item=>item.host===host)?host:'127.0.0.1';
  $('reviewer-network').hidden=hostSelect.value==='127.0.0.1';
  for(const id of ['reviewer-model','reviewer-device','reviewer-context','reviewer-host'])$(id).disabled=running;
  fillReviewerEffort(s);
  $('start-reviewer').hidden=running;$('check-reviewer').hidden=running;$('stop-reviewer').hidden=!running;$('copy-reviewer-endpoint').hidden=!ready;
  $('reviewer-badge').textContent=ready?`Ativo · ${r.active.scope||'Local'}`:running?'Carregando…':'Parado';
  $('reviewer-endpoint').hidden=!ready;$('reviewer-endpoint').textContent=ready?`API: ${r.active.endpoint} · Modelo API: ${r.active.modelId} · ${r.active.name} · ${deviceName(r.active.device)} · contexto ${r.active.context}${r.active.effort?` · esforço ${effortText[r.active.effort]||r.active.effort}`:''}`:'';
  scheduleReviewerCheck();fillTrio(s);
}
// O esforço é do perfil do modelo: o card só dá acesso ao perfil de quem é o revisor, sem trocar o principal.
let effortSeq=0;
async function fillReviewerEffort(s: any){
  const select=$('reviewer-effort'),path=$('reviewer-model').value,seq=++effortSeq;
  const key=String(s.roleEngines?.reviewer?.key||''),dir=String(s.roleEngines?.reviewer?.dir||''),profile=s.config?.engineProfiles?.[path]?.[key]||null;
  const saved=String(profile?.effort||''),running=!!s.reviewer?.running;
  let field: ParameterField|undefined;
  if(path&&s.engineReady)try{field=(await window.llama.parameterSchema(path,profile||{},dir)).fields.find(f=>f.key==='effort');}catch{}
  if(seq!==effortSeq)return;
  const choices=field?.applicable?field.options||[]:[];
  select.replaceChildren(option('',field&&!field.applicable?'Não se aplica':'Automático'),...choices.map(x=>option(x,effortText[x]||x)));
  if(saved&&!choices.includes(saved))select.append(option(saved,`${effortText[saved]||saved} (não aceito)`));
  select.value=saved;select.disabled=running||!field||(!field.applicable&&!saved);
  select.title=(field?.applicable?field.hint:field?.reason)||'';
}
$('reviewer-effort').onchange=()=>reviewerAction(async()=>{
  const path=$('reviewer-model').value,effort=$('reviewer-effort').value;if(!path)return;
  try{
    // Lê o perfil na hora: o principal pode ter salvado outros ajustes do mesmo modelo.
    const fresh=await window.llama.state(),key=String(fresh.roleEngines?.reviewer?.key||''),dir=String(fresh.roleEngines?.reviewer?.dir||'');
    const now=fresh.config.engineProfiles?.[path]?.[key],saved=await window.llama.saveProfile(path,{...normalized(now||fresh.profileDefaults?.llamacpp||defaultProfiles.llamacpp),effort},dir);
    snapshot.config=saved.config;
    if(selectedSettingsModel()?.path===path&&engineKeyOf(settingsEngineDir())===key){values={...settings(),effort};if(schema)renderParams(schema);}
    reviewerMessage(`Esforço salvo no perfil deste modelo para ${keyLabel(key)}. Vale no próximo início dele.`);
  }finally{await fillReviewerEffort(snapshot);}
});
function fillTrio(s: any){
  $('suggest-trio').disabled=trioLoading||!s.engineReady;
  $('trio').hidden=!trio;if(!trio)return;
  const row=(role: string,text: string)=>{const line=document.createElement('div');line.className='trio-row';const b=document.createElement('b');b.textContent=role;const span=document.createElement('span');span.textContent=text;line.append(b,span);return line;};
  $('trio-lines').replaceChildren(row('Principal',trio.main.name),row('Revisor',`${trio.reviewer.name} · ${deviceName(trio.reviewer.device)}`),row('Decisor',trio.decider?`${trio.decider.name} · ${deviceName(trio.decider.device,'decider')}${trio.decider.small?' (muito pequeno: basta a CPU)':''}`:'nenhum modelo de decisão coube'));
  const light=trio.cpuDecider;$('use-trio-cpu').hidden=!light;
  if(light)$('trio-lines').append(row('Ou na CPU',`${light.name} como decisor: é muito pequeno, responde rápido e deixa as GPUs para o principal e o revisor. ${light.result.text}`));
  showVerdict('trio-resources',trio.result);
  const busy=!!(s.running||s.chatRunning||s.decider?.running||s.reviewer?.running);
  $('use-trio').disabled=busy;$('use-trio-cpu').disabled=busy;
  $('trio-note').textContent=busy?'A conta considera parados os modelos do launcher em execução. Pare-os para usar este trio.':'Usar este trio só preenche os campos; inicie o principal, o revisor e o decisor quando quiser.';
}
// Trocar o motor muda os nomes dos dispositivos (CUDA0, Vulkan1…): o campo volta para Automático.
for(const role of ['reviewer','decider'] as Role[])$(`${role}-engine`).onchange=()=>(role==='decider'?deciderAction:reviewerAction)(async()=>{
  const next=await window.llama.setRoleEngine(role,$(`${role}-engine`).value);snapshot=next;
  roleDevices[role].list=null;roleDevices[role].dir='';const device=$(`${role}-device`);if(device.value!=='cpu')device.value='';device.dataset.ready='1';
  if(role==='decider')fillDecider(next);else{reviewerCheck.key='';fillReviewer(next);}
  (role==='decider'?deciderMessage:reviewerMessage)('Motor salvo. Confira o dispositivo: os nomes mudam de um motor para outro (Só CPU continua valendo).');
});
for(const id of ['reviewer-model','reviewer-device'])$(id).onchange=()=>{scheduleReviewerCheck();if(id==='reviewer-model'&&snapshot)fillReviewerEffort(snapshot);};
$('reviewer-context').oninput=()=>scheduleReviewerCheck();
$('check-reviewer').onclick=()=>{reviewerCheck.key='';scheduleReviewerCheck();};
$('reviewer-host').onchange=()=>{$('reviewer-network').hidden=$('reviewer-host').value==='127.0.0.1';};
$('copy-reviewer-key').onclick=()=>reviewerAction(async()=>{await window.llama.copyKey();reviewerMessage('Chave copiada.');});
$('start-reviewer').onclick=()=>reviewerAction(async()=>{const path=$('reviewer-model').value;if(!path)throw Error('Escolha o modelo revisor.');
  $('start-reviewer').disabled=true;reviewerMessage('Conferindo a memória e carregando o revisor…');$('reviewer-log').textContent='';
  try{await window.llama.startReviewer(path,reviewerOptions());reviewerMessage('Revisor pronto. Use o link da API no seu cliente (no DepTriagem, campo Revisor local).');}
  finally{reviewerCheck.key='';await refresh();}});
$('stop-reviewer').onclick=()=>reviewerAction(async()=>{await window.llama.stopReviewer();reviewerMessage('Encerrando o revisor…');});
$('copy-reviewer-endpoint').onclick=()=>reviewerAction(async()=>{await window.llama.copyReviewerEndpoint();reviewerMessage('Link da API copiado. O nome do modelo na API é modelo-revisor.');});
$('suggest-trio').onclick=()=>reviewerAction(async()=>{
  trio=null;trioLoading=true;fillTrio(snapshot);reviewerMessage('Calculando os trios que cabem juntos… pode levar um minuto.');
  try{trio=await window.llama.suggestTrio();reviewerMessage(trio?'':'Nenhum trio dos modelos das suas pastas cabe junto neste computador. Tente modelos ou contextos menores.',!trio);}
  finally{trioLoading=false;fillTrio(snapshot);}});
const applyTrio=(cpu: boolean)=>reviewerAction(async()=>{
  if(!trio)return;
  const t={...trio,decider:cpu?trio.cpuDecider:trio.decider};
  $('model').value=t.main.path;$('settings-model').value=t.main.path;updateModelDetail();await window.llama.selectModel(t.main.path);
  snapshot.config.selectedModelPath=t.main.path;
  const pick=(id: string,value: string)=>{const select=$(id);if(![...select.options].some(o=>o.value===value))select.append(option(value,value));select.value=value;};
  pick('reviewer-model',t.reviewer.path);pick('reviewer-device',t.reviewer.device);$('reviewer-context').value=t.reviewer.context;
  if(t.decider){pick('decider-model',t.decider.path);pick('decider-device',t.decider.device);$('decider-context').value=t.decider.context;}
  fillDecider(snapshot);fillReviewerEffort(snapshot);
  scheduleReviewerCheck();reviewerMessage('Campos preenchidos. Inicie o principal, o revisor e o decisor.');});
$('use-trio').onclick=()=>applyTrio(false);
$('use-trio-cpu').onclick=()=>applyTrio(true);
window.llama.onReviewerLog(line=>{const box=$('reviewer-log');const current=box.textContent.startsWith('Nenhum registro ainda')?'':box.textContent;box.textContent=(current+line).slice(-30000);box.scrollTop=box.scrollHeight;});
window.llama.onReviewerStopped(code=>{reviewerMessage(code==null?'Revisor encerrado.':`Revisor encerrado (${code}).`);refresh().catch(e=>message(e.message,true));});
function fillControlApi(s: any){const c=s.controlApi||{};$('control-api').checked=!!c.enabled;
  const badge=$('control-api-badge');badge.textContent=c.running?'Ativa':c.enabled?'Com erro':'Desligada';badge.classList.toggle('off',!c.enabled);badge.classList.toggle('error',!!c.enabled&&!c.running);
  const address=$('control-api-address');address.classList.toggle('error',!!c.error);
  address.textContent=c.error?c.error:c.running?`${c.address}/v1/control`:'Desligada: nenhuma porta aberta.';
  $('control-api-detail').textContent=c.tokenSource==='env'?`Token: variável ${c.envVar} deste usuário (o cliente precisa ter o mesmo valor). Para trocar, mude a variável e reabra o launcher.`:`Token: gerado pelo launcher. Copie-o e defina ${c.envVar} com esse valor no DepTriagem.`;
  $('rotate-control-token').disabled=c.tokenSource==='env';}
async function controlAction(fn){const box=$('control-api-message');box.classList.remove('error');box.textContent='';try{await fn();}catch(e){box.textContent=e.message||String(e);box.classList.add('error');}}
$('control-api').onchange=()=>controlAction(async()=>{try{fillControlApi((snapshot=await window.llama.setControlApi($('control-api').checked)));}finally{await refresh();}});
$('copy-control-token').onclick=()=>controlAction(async()=>{const source=await window.llama.copyControlToken();$('control-api-message').textContent=source==='env'?'Token copiado (o mesmo da variável de ambiente).':'Token copiado. Defina-o na variável DEPTRIAGEM_LAUNCHER_TOKEN do DepTriagem; não o compartilhe.';});
$('rotate-control-token').onclick=()=>controlAction(async()=>{await window.llama.rotateControlToken();await refresh();$('control-api-message').textContent='Novo token gerado; o anterior deixou de valer. Atualize DEPTRIAGEM_LAUNCHER_TOKEN no DepTriagem.';});
window.llama.onControlChanged(()=>{refresh().catch(e=>message(e.message,true));});
window.llama.onDeciderStopped(code=>{deciderMessage(`Decisor encerrado (${code??'sem código'}).`);$('decider-result').hidden=true;refresh().catch(e=>message(e.message,true));});
// Cada card mostra só o título (a função); a descrição abre pela seta ao lado do título.
function setupDescriptions(){
  for(const title of Array.from(document.querySelectorAll<HTMLElement>('.card h2, .tune-head h3'))){
    const card=title.closest('.card');if(!card||title.querySelector('.desc-toggle'))continue;
    if(title.tagName==='H2'&&card.querySelector('h2')!==title)continue;
    const holder=title.parentElement;
    const candidates=[...(title.tagName==='H2'?Array.from(card.children):[]),...(holder&&holder!==card?Array.from(holder.children):[])];
    const desc=candidates.find(el=>el.tagName==='P'&&!el.id) as HTMLElement|undefined;if(!desc)continue;
    const button=document.createElement('button');button.type='button';button.className='desc-toggle';
    const show=(open: boolean)=>{desc.hidden=!open;button.textContent=open?'▾':'▸';button.setAttribute('aria-expanded',String(open));const label=open?'Esconder descrição':'Mostrar descrição';button.setAttribute('aria-label',label);button.title=label;};
    button.onclick=()=>show(desc.hidden!==false);show(false);title.append(button);
  }
}
// Tema: Sistema (segue o Windows) → Claro → Escuro; a escolha fica salva neste computador.
const THEMES=[['system','◐ Sistema'],['light','☀ Claro'],['dark','☾ Escuro']];
function applyTheme(theme: string){
  const index=Math.max(0,THEMES.findIndex(([id])=>id===theme)),[id,label]=THEMES[index];
  if(id==='system')delete document.documentElement.dataset.theme;else document.documentElement.dataset.theme=id;
  const button=$('theme-toggle');button.textContent=label;button.title=`Tema: ${label.slice(2)}. Clique para trocar.`;
  try{localStorage.setItem('theme',id);}catch{}
  return id;
}
let theme='system';try{theme=localStorage.getItem('theme')||'system';}catch{}
theme=applyTheme(theme);
$('theme-toggle').onclick=()=>{theme=applyTheme(THEMES[(THEMES.findIndex(([id])=>id===theme)+1)%THEMES.length][0]);};
setupDescriptions();
refresh().catch(e=>message(e.message,true));

// Tela Monitor: lê o processo principal a cada 3 s só enquanto está aberta.
let monitorTimer: any=null,monitorBusy=false;
const mb=(v)=>v==null?'—':v>=1024?`${(v/1024).toFixed(1).replace('.',',')} GB`:`${Math.round(v)} MB`;
const when=(iso)=>{if(!iso)return '—';const d=new Date(iso);const s=Math.max(0,Math.round((Date.now()-d.getTime())/1000));const ago=s<60?`${s} s`:s<3600?`${Math.floor(s/60)} min`:`${Math.floor(s/3600)} h ${Math.floor(s%3600/60)} min`;return `${d.toLocaleTimeString()} (há ${ago})`;};
function cell(row,text){const td=document.createElement('td');td.textContent=text;row.appendChild(td);return td;}
function button(td,label,cls,fn){const b=document.createElement('button');b.className=`${cls} small`;b.textContent=label;b.onclick=()=>action(fn);td.appendChild(b);}
function tile(title,value,detail,ratio){const box=document.createElement('div');const t=document.createElement('small');t.textContent=title;const v=document.createElement('b');v.textContent=value;box.append(t,v);if(detail){const d=document.createElement('small');d.textContent=detail;box.appendChild(d);}if(ratio!=null){const m=document.createElement('div');m.className='meter';const i=document.createElement('i');i.style.width=`${Math.min(100,Math.max(0,ratio*100)).toFixed(0)}%`;m.appendChild(i);box.appendChild(m);}return box;}
function emptyRow(body,cols,text){const r=document.createElement('tr');const td=cell(r,text);td.colSpan=cols;td.style.textAlign='left';body.appendChild(r);}
function renderMonitor(m){renderCloud({cloud:{...(snapshotCloud||{}),running:!!m.cloud,endpoint:m.cloud?.endpoint||null}});
  $('monitor-time').textContent=`Lido às ${new Date(m.at).toLocaleTimeString()}`;$('monitor-note').textContent=m.note||'';
  const res=$('monitor-resources');res.replaceChildren();
  if(m.ram)res.appendChild(tile('RAM',`${mb(m.ram.used)} de ${mb(m.ram.total)}`,null,m.ram.used/m.ram.total));
  if(m.cpu!=null)res.appendChild(tile('CPU',`${Math.round(m.cpu)}%`,null,m.cpu/100));
  for(const a of m.adapters){const parts=[a.total>0?`de ${mb(a.total)}`:null,a.shared!=null?`compartilhada em uso ${mb(a.shared)}`:null,a.util!=null?`uso ${Math.round(a.util)}%`:null].filter(Boolean);res.appendChild(tile(a.name,a.dedicated!=null?`${mb(a.dedicated)} dedicada`:a.util!=null?`${Math.round(a.util)}% em uso`:'—',parts.join(' · ')||null,a.total>0&&a.dedicated!=null?a.dedicated/a.total:a.util!=null?a.util/100:null));}
  const pb=$('monitor-processes');pb.replaceChildren();
  for(const p of m.processes){const r=document.createElement('tr');cell(r,String(p.pid));cell(r,p.label);cell(r,mb(p.workingSet));cell(r,mb(p.gpu));cell(r,mb(p.gpuShared));cell(r,when(p.started));const td=cell(r,'');if(p.role)button(td,'Encerrar processo','danger',async()=>{if(await window.llama.monitorKill(p.pid)){message(`PID ${p.pid} encerrado.`);monitorTick(true);}});else td.textContent='não gerenciado';pb.appendChild(r);}
  if(!m.processes.length)emptyRow(pb,7,m.platform==='win32'||m.platform==='linux'?'Nenhum llama-server em execução.':'Lista de processos disponível no Windows e no Linux.');
  const sb=$('monitor-slots');sb.replaceChildren();
  const label=(role)=>m.servers.find(s=>s.role===role)?.label||role;
  for(const s of m.slots){const r=document.createElement('tr');cell(r,label(s.role));cell(r,String(s.id));cell(r,s.busy?'Ocupado':'Livre');cell(r,s.task==null?'—':String(s.task));cell(r,s.busy?String(s.decoded):'—');cell(r,s.speed==null?'—':String(s.speed).replace('.',','));cell(r,s.context?String(s.context):'—');const td=cell(r,'');button(td,'Limpar slot','ghost',async()=>{const x=await window.llama.monitorEraseSlot(s.role,s.id);message(x.ok?`Slot ${s.id} limpo.`:`O llama-server respondeu ${x.status}: ${x.text}`,!x.ok);});sb.appendChild(r);}
  for(const e of m.slotErrors)emptyRow(sb,8,`${label(e.role)}: ${e.error}`);
  if(!m.slots.length&&!m.slotErrors.length)emptyRow(sb,8,'Nenhum servidor do launcher com /slots em execução.');
  const cb=$('monitor-connections');cb.replaceChildren();
  const kinds={control:'API de controle',proxy:'Proxy de rede',share:'Acesso compartilhado',cloud:'Ponte de nuvem'};
  for(const c of m.proxied){const r=document.createElement('tr');cell(r,`${kinds[c.kind]||c.kind} · porta ${c.localPort}`);cell(r,`${c.remoteAddress}:${c.remotePort}`);cell(r,when(c.since));const td=cell(r,'');button(td,'Derrubar conexão','danger',async()=>{if(!confirm(`Derrubar a conexão de ${c.remoteAddress}:${c.remotePort}? O pedido em andamento será interrompido.`))return;await window.llama.monitorDropConnection(c.id);message('Conexão derrubada.');monitorTick(true);});cb.appendChild(r);}
  for(const c of m.connections){const r=document.createElement('tr');cell(r,`${c.label} · porta ${c.localPort}`);cell(r,`${c.remoteAddress}:${c.remotePort}`);cell(r,when(c.since));cell(r,'direta');cb.appendChild(r);}
  if(!m.proxied.length&&!m.connections.length)emptyRow(cb,4,'Nenhuma conexão ativa.');
  const qb=$('monitor-cloud');qb.replaceChildren();$('monitor-cloud-info').textContent=m.cloud?`${m.cloud.endpoint} · até ${m.cloud.limit} ao mesmo tempo`:'Ponte desligada';
  for(const j of m.cloud?.jobs||[]){const r=document.createElement('tr');cell(r,String(j.id));cell(r,j.model);cell(r,j.client);cell(r,j.state==='running'?'Em andamento':'Na fila');cell(r,j.pid?String(j.pid):'—');cell(r,when(j.since));const td=cell(r,'');button(td,'Cancelar pedido','danger',async()=>{if(!confirm(`Cancelar o pedido ${j.id} (${j.model}) de ${j.client}?`))return;await window.llama.monitorCancelCloud(j.id);message('Pedido cancelado.');monitorTick(true);});qb.appendChild(r);}
  if(!(m.cloud?.jobs||[]).length)emptyRow(qb,7,m.cloud?'Nenhum pedido em andamento.':'Ligue a ponte na tela Llama.');
}
async function monitorTick(force=false){
  clearTimeout(monitorTimer);monitorTimer=null;
  if(currentView!=='monitor')return;
  if(!monitorBusy){monitorBusy=true;try{renderMonitor(await window.llama.monitorSnapshot());}catch(e){message(e.message||String(e),true);}finally{monitorBusy=false;}}
  if(currentView==='monitor'&&$('monitor-auto').checked)monitorTimer=setTimeout(()=>monitorTick(),3000);
}
$('monitor-refresh').onclick=()=>monitorTick(true);$('monitor-auto').onchange=()=>monitorTick(true);
// Cartão da ponte de nuvem (opencode).
let snapshotCloud=null;
function cloudMessage(text,error=false){const box=$('cloud-message');box.textContent=text;box.classList.toggle('error',error);}
function renderCloud(st){const c=st?.cloud;if(!c)return;if('models' in c)snapshotCloud=c;$('cloud-badge').textContent=c.running?'Ligada':'Desligada';$('cloud-start').hidden=c.running;$('cloud-stop').hidden=!c.running;$('cloud-copy-endpoint').hidden=!c.running;$('cloud-endpoint').hidden=!c.running;$('cloud-endpoint').textContent=c.endpoint?`API: ${c.endpoint}`:'';$('cloud-models').disabled=c.running;if(document.activeElement!==$('cloud-models')&&!$('cloud-models').value)$('cloud-models').value=c.models||'';if(c.opencode===false&&!c.running)cloudMessage('opencode não encontrado no PATH.',true);}
const cloudAction=fn=>async()=>{try{await fn();}catch(e){cloudMessage(e.message||String(e),true);}};
$('cloud-start').onclick=cloudAction(async()=>{renderCloud(await window.llama.cloudStart($('cloud-models').value));cloudMessage('Ponte ligada. No cliente, use o link da API e a chave do launcher.');});
$('cloud-stop').onclick=cloudAction(async()=>{renderCloud(await window.llama.cloudStop());cloudMessage('Ponte desligada; pedidos em andamento foram cancelados.');});
$('cloud-copy-endpoint').onclick=cloudAction(async()=>{await window.llama.cloudCopyEndpoint();cloudMessage('Link da API copiado.');});
$('cloud-copy-key').onclick=cloudAction(async()=>{await window.llama.copyKey();cloudMessage('Chave copiada.');});
window.llama.state().then(renderCloud).catch(()=>{});

// Cartão Áudio (tela Modelos): modelos de voz abrem no app Voz com o motor certo.
function renderAudio(st){
  const a=st?.audio;if(!a)return;
  const list=$('audio-list');list.replaceChildren();
  $('audio-badge').textContent=a.voz?'Voz instalado':'Voz não encontrado';
  for(const m of a.models){
    const row=document.createElement('div');row.className='audio-row';
    const info=document.createElement('div');const title=document.createElement('strong');title.textContent=m.label;const detail=document.createElement('small');
    detail.textContent=`${m.name}${m.size?` · ${(m.size/1024**3).toFixed(1).replace('.',',')} GB`:''} · ${m.source==='gguf'?m.path:'cache do Hugging Face'}`;info.append(title,detail);
    const b=document.createElement('button');b.className='secondary small';b.textContent='Abrir no Voz';b.disabled=!a.voz;if(!a.voz)b.title='Instale o app Voz (botão "Baixar o Voz no GitHub").';
    b.onclick=async()=>{const box=$('audio-message');try{const r=await window.llama.openInVoz(m.key);box.textContent=`Voz aberto com ${r.label}.`;box.classList.remove('error');}catch(e){box.textContent=e.message||String(e);box.classList.add('error');}};
    row.append(info,b);list.appendChild(row);
  }
  if(!a.models.length){const p=document.createElement('p');p.textContent='Nenhum modelo de voz encontrado nas pastas de modelos nem no cache do Hugging Face.';list.appendChild(p);}
  $('audio-download').hidden=a.voz;
  if(!a.voz){$('audio-message').textContent='App Voz não encontrado em %LOCALAPPDATA%\\Programs\\Voz: baixe e instale pelo botão abaixo para abrir os modelos.';}
}
// Cartões Revisor, Decisor e Nuvem: recolhidos quando parados; abertos enquanto rodam.
// A escolha de cada um fica no localStorage; padrão: recolhido.
function makeCollapsible(cardId: string){
  const card=$(cardId),head=card.querySelector('.section-head') as HTMLElement,h2=head.querySelector('h2') as HTMLElement,badge=head.querySelector('.badge') as HTMLElement;
  const body=document.createElement('div');body.className='collapse-body';body.id=`${cardId}-body`;
  for(const node of [...card.children])if(node!==head)body.appendChild(node);
  card.appendChild(body);
  const btn=document.createElement('button');btn.type='button';btn.className='collapse-toggle';btn.setAttribute('aria-controls',body.id);
  const chevron=document.createElement('span');chevron.className='chevron';chevron.setAttribute('aria-hidden','true');chevron.textContent='▸';
  const text=document.createElement('span');const descToggle=h2.querySelector('.desc-toggle');text.textContent=[...h2.childNodes].filter(n=>n.nodeType===Node.TEXT_NODE).map(n=>n.textContent).join('').trim();btn.append(chevron,text);h2.replaceChildren(btn);if(descToggle)h2.append(descToggle);
  const key=`launcher.collapse.${cardId}`;
  const running=()=>{const t=(badge?.textContent||'').trim();return !!t&&!/^(Parado|Desligada|—)/.test(t);};
  const apply=()=>{const open=running()||localStorage.getItem(key)==='open';card.classList.toggle('collapsed',!open);btn.setAttribute('aria-expanded',String(open));btn.title=running()?'Em execução: fica aberto':open?'Recolher':'Abrir para escolher e iniciar';};
  btn.onclick=()=>{if(running())return;localStorage.setItem(key,btn.getAttribute('aria-expanded')==='true'?'closed':'open');apply();};
  if(badge)new MutationObserver(apply).observe(badge,{childList:true,characterData:true,subtree:true});
  apply();
}
for(const id of ['reviewer-card','decider-card','cloud-card'])makeCollapsible(id);
window.llama.state().then(renderAudio).catch(()=>{});
const openAppLink=(kind,box)=>async()=>{try{await window.llama.openEngineLink(kind);}catch(e){const m=$(box);m.textContent=e.message||String(e);m.classList.add('error');}};
$('audio-download').onclick=openAppLink('voz','audio-message');
$('download-deptriagem').onclick=openAppLink('deptriagem','control-api-message');
})();
