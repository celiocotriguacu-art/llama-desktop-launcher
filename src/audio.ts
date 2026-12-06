'use strict';
// Modelos de voz (TTS). Não rodam no llama-server: ficam fora da lista de texto e abrem no app Voz,
// que recebe o motor por argumento (`--engine=<id>`; `--model=<gguf>` só no higgs). Quem confere se o
// motor funciona é o Voz; aqui só se lista e se monta a linha de comando.
const fs=require('node:fs');
const path=require('node:path');

const ENGINES=Object.freeze(['higgs','chatterbox','qwen','kokoro']);
const LABELS: Record<string,string>=Object.freeze({higgs:'Higgs TTS',chatterbox:'Chatterbox',qwen:'Qwen3-TTS',kokoro:'Kokoro'});
// Pastas do cache do Hugging Face: models--<dono>--<nome>.
const HF_PATTERNS: [RegExp,string][]=[[/^models--ResembleAI--chatterbox/i,'chatterbox'],[/^models--Qwen--Qwen3-TTS/i,'qwen'],[/^models--hexgrad--Kokoro/i,'kokoro']];

// Páginas da última versão no GitHub: o usuário vê a versão e as notas antes de baixar; o launcher não baixa nada.
const APP_LINKS: Record<string,string>=Object.freeze({voz:'https://github.com/valmorbida4-eng/Voz/releases/latest',deptriagem:'https://github.com/valmorbida4-eng/DepTriagem/releases/latest'});

interface AudioModel {key: string; engine: string; label: string; name: string; path: string; source: 'gguf'|'hf'; size?: number}

const isAudioArchitecture=(arch: unknown)=>/tts/i.test(String(arch||''));

function hfCacheDir(env: Record<string,string|undefined>=process.env,home: string=require('node:os').homedir()) {
  if(env.HF_HUB_CACHE)return env.HF_HUB_CACHE;
  if(env.HF_HOME)return path.join(env.HF_HOME,'hub');
  return path.join(home,'.cache','huggingface','hub');
}

function scanHfAudio(dir: string,readdir: (d: string)=>string[]=d=>fs.readdirSync(d)): AudioModel[] {
  let names: string[];try{names=readdir(dir);}catch{return [];}
  const out: AudioModel[]=[];
  for(const entry of names){
    const hit=HF_PATTERNS.find(([re])=>re.test(entry));if(!hit)continue;
    const engine=hit[1],name=entry.replace(/^models--/,'').split('--').join('/');
    out.push({key:`hf:${entry}`,engine,label:LABELS[engine],name,path:path.join(dir,entry),source:'hf'});
  }
  return out;
}

function ggufAudio(models: any[]): AudioModel[] {
  return models.filter(m=>isAudioArchitecture(m.architecture))
    .map(m=>({key:`gguf:${m.path}`,engine:'higgs',label:LABELS.higgs,name:m.name||path.basename(m.path),path:m.path,source:'gguf' as const,size:m.size}));
}

function findVoz(env: Record<string,string|undefined>=process.env,exists: (f: string)=>boolean=f=>fs.existsSync(f)): string|null {
  if(!env.LOCALAPPDATA)return null;
  const exe=path.join(env.LOCALAPPDATA,'Programs','Voz','Voz.exe');
  return exists(exe)?exe:null;
}

function vozArgs(model: {engine: string; path?: string; source?: string}): string[] {
  if(!ENGINES.includes(model.engine))throw Error(`Motor de voz inválido: ${model.engine}`);
  const args=[`--engine=${model.engine}`];
  if(model.engine==='higgs'&&model.source==='gguf'&&model.path)args.push(`--model=${model.path}`);
  return args;
}

module.exports={APP_LINKS,ENGINES,LABELS,isAudioArchitecture,hfCacheDir,scanHfAudio,ggufAudio,findVoz,vozArgs};
