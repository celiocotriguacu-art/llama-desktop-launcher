'use strict';
// Roda a bateria em vários modelos, um de cada vez: sobe o llama-server com o perfil salvo no launcher
// (mesmos argumentos do launcher, via build/app/core), espera ficar pronto, roda bateria-testes.js e derruba o servidor.
// Uso (PowerShell, na raiz do repositório, com o servidor do launcher parado):
//   $env:MODELOS='C:\models\a.gguf;C:\models\b.gguf'; node .\BateriaTestes\rodar-todos.js
// CONTEXTO força o mesmo contexto em todos (padrão 12288, para o teste de contexto longo caber).
const fs=require('node:fs'),path=require('node:path'),{spawn,spawnSync}=require('node:child_process');
const repo=path.resolve(__dirname,'..'),app=n=>require(path.join(repo,'build','app',n));
const core=app('core'),params=app('params'),profiles=app('profiles'),roleEngines=app('role_engines');
const data=path.join(process.env.APPDATA,'llama-desktop-launcher');
const config=JSON.parse(fs.readFileSync(path.join(data,'settings.json'),'utf8'));
const port=Number(process.env.PORT||8097),context=process.env.CONTEXTO||'12288';
const outDir=path.join(__dirname,'resultados');fs.mkdirSync(outDir,{recursive:true});
const engines=roleEngines.listInstalled(path.join(data,'engines'),config.engineDir,{mainRelease:config.engineVersion,extra:config.externalEngines});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// SUFIXO separa os resultados de uma variação (ex.: -sem-raciocinio) dos originais.
const slug=p=>path.basename(p,'.gguf')+(process.env.SUFIXO||'');

// Motor: o do tipo em que o modelo tem perfil salvo (prefere Vulkan, depois ROCm); sem perfil, o Vulkan.
function pick(modelPath){
  const saved=config.engineProfiles?.[modelPath]||{};
  // MOTOR=<pasta> força outro llama.cpp (ex.: um build mais novo fora da lista do launcher), com o perfil Vulkan.
  if(process.env.MOTOR)return {engine:process.env.MOTOR,key:'vulkan',settings:{...profiles.settingsOf(config.engineProfiles,modelPath,'vulkan','llamacpp'),context}};
  for(const key of [...Object.keys(saved),'vulkan']){
    const engine=engines.find(e=>e.key===key);
    if(engine)return {engine:engine.dir,key,settings:{...profiles.settingsOf(config.engineProfiles,modelPath,key,'llamacpp'),context}};
  }
  throw Error('nenhum motor para '+modelPath);
}

async function testOne(modelPath){
  const {engine,key,settings}=pick(modelPath);
  // ESFORCO=off desliga o raciocínio (--reasoning off), como o campo Esforço do launcher.
  if(process.env.ESFORCO)settings.effort=process.env.ESFORCO;
  // PERFIL='{"cpuMoe":"23"}' testa um perfil candidato sem gravá-lo no launcher (campos do perfil, mesclados por cima).
  if(process.env.PERFIL)Object.assign(settings,JSON.parse(process.env.PERFIL),{context});
  const args=core.argsForModel({path:modelPath},settings,'server',port,{host:'127.0.0.1',parallel:1});
  const log=path.join(outDir,slug(modelPath)+'.server.log');
  fs.writeFileSync(log,`motor: ${engine} (${key})\nargs: ${args.join(' ')}\n`);
  const child=spawn(path.join(engine,'llama-server.exe'),args,{cwd:engine,env:{...process.env,...params.llamaEnv(settings)},windowsHide:true});
  for(const s of [child.stdout,child.stderr])s.on('data',d=>fs.appendFileSync(log,d));
  let exited=null;child.on('exit',c=>{exited=`saiu com código ${c}`;});
  const t0=Date.now();let ready=false;
  for(let i=0;i<600&&!exited;i++){await sleep(1000);try{if((await fetch(`http://127.0.0.1:${port}/health`)).ok){ready=true;break;}}catch{}}
  const load=((Date.now()-t0)/1000).toFixed(0);
  console.log(`\n=== ${slug(modelPath)} · ${key} · carga ${load}s ${ready?'':'· FALHOU '+(exited||'tempo esgotado')}`);
  if(ready){
    const out=path.join(outDir,slug(modelPath)+'.json');
    spawnSync(process.execPath,[path.join(__dirname,'bateria-testes.js')],{stdio:'inherit',env:{...process.env,PORT:String(port),OUT:out}});
    try{const j=JSON.parse(fs.readFileSync(out,'utf8'));j.engine=key;j.loadSecs=Number(load);j.args=args.slice(2).join(' ');fs.writeFileSync(out,JSON.stringify(j,null,2));}catch{}
  }else{
    fs.writeFileSync(path.join(outDir,slug(modelPath)+'.json'),JSON.stringify({model:modelPath,engine:key,loadFailed:exited||'tempo esgotado',
      logTail:fs.readFileSync(log,'utf8').split('\n').filter(l=>/error|fail|unknown|unsupported/i.test(l)).slice(-6)},null,2));
  }
  child.kill();for(let i=0;i<20&&!exited;i++)await sleep(500);
}

(async()=>{
  const models=String(process.env.MODELOS||'').split(';').map(s=>s.trim()).filter(Boolean);
  if(!models.length)throw Error('Defina MODELOS com os caminhos dos .gguf separados por ;');
  for(const m of models)await testOne(m);
})().catch(e=>{console.error('FALHA',e.stack||e);process.exitCode=1;});
