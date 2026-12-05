'use strict';
// Roda as mesmas perguntas e verificações de BateriaTestes/bateria-testes.js em modelos de nuvem via `opencode run`
// (agente "bateria" sem ferramentas). O teste de ferramenta fica de fora: o opencode não expõe ferramentas customizadas aqui.
// Uso (nesta pasta, que traz o agente em opencode.json): node bateria-opencode.js <provedor/modelo> <saida.json>
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const repo=path.join(__dirname,'..','bateria-testes.js');
const src=fs.readFileSync(repo,'utf8');const head=src.slice(0,src.indexOf('\n(async()=>{'));
const {TESTS}=new Function('require','process','__dirname',head+'\nreturn {TESTS};')(require,{env:{}},path.dirname(repo));
const [model,out]=process.argv.slice(2);const cwd=__dirname;

function run(prompt){
  return new Promise(resolve=>{
    const t=Date.now();
    const p=spawn('opencode',['run','--archived','--agent','bateria','--model',model,'--format','json'],{cwd,shell:true,windowsHide:true});
    let s='',e='';p.stdout.on('data',d=>s+=d);p.stderr.on('data',d=>e+=d);
    const timer=setTimeout(()=>p.kill(),600000);
    p.on('close',()=>{clearTimeout(timer);
      let content='',tokens=0,reasoning=0,cost=0,finish='',err='';
      for(const line of s.split('\n')){let j;try{j=JSON.parse(line);}catch{continue;}
        if(j.type==='text')content+=j.part.text;
        if(j.type==='step_finish'){tokens+=j.part.tokens.output+(j.part.tokens.reasoning||0);reasoning+=j.part.tokens.reasoning||0;cost+=j.part.cost||0;finish=j.part.reason;}
        if(j.type==='error')err=JSON.stringify(j.error||j);}
      resolve({secs:(Date.now()-t)/1000,content,reasoning:'',reasoningTokens:reasoning,toolCalls:[],tokens,cost,finish,error:err||(!content?e.slice(-300):'')});});
    p.stdin.end(prompt);
  });
}

(async()=>{
  const results=[];
  for(const t of TESTS){
    if(t.id==='ferramenta'){results.push({id:t.id,area:t.area,verdict:null,detail:'não aplicável via opencode'});continue;}
    let r=await run(t.prompt);
    if(!r.content&&!r.error)r=await run(t.prompt);
    let verdict=null,detail='';
    if(t.check){try{const c=await t.check(r);verdict=typeof c==='object'?c.ok:!!c;detail=typeof c==='object'?c.detail:'';}catch(x){verdict=false;detail=String(x);}}
    results.push({id:t.id,area:t.area,verdict,detail,secs:+r.secs.toFixed(1),tokens:r.tokens,reasoningTokens:r.reasoningTokens,cost:r.cost,finish:r.finish,answer:r.content,error:r.error});
    console.log(`${model.split('/').pop()} ${verdict===null?'--':verdict?'OK':'XX'} ${t.id} ${r.secs.toFixed(1)}s ${r.tokens} tok ${r.error?'ERRO '+r.error.slice(0,120):''}`);
    fs.writeFileSync(out,JSON.stringify({model,via:'opencode',results},null,2));
  }
})();
