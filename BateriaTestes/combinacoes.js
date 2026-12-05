'use strict';
// Testa combinações "um modelo gera, outro revisa": pega as respostas já salvas de um gerador (resultados/<gerador>.json),
// sobe o revisor com os mesmos argumentos da rodada dele na bateria e pede que revise e devolva a resposta final.
// A resposta revisada passa pela mesma verificação da bateria.
// Uso (na raiz do repositório, com o servidor do launcher parado):
//   $env:REVISOR='gemma-4-26B_q4_0-it-otimizado'; $env:GERADORES='Qwen4-35B-A3B-IQ4_XS-mtp;gemma-4-E4B-it-Q4_K_M'; node .\BateriaTestes\combinacoes.js
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),{spawn}=require('node:child_process');
const dir=path.join(__dirname,'resultados'),src=fs.readFileSync(path.join(__dirname,'bateria-testes.js'),'utf8');
const {TESTS}=new Function('require','process','__dirname',src.slice(0,src.indexOf('\n(async()=>{'))+'\nreturn {TESTS};')(require,{env:{}},__dirname);
const port=Number(process.env.PORT||8097),reviewer=process.env.REVISOR,generators=String(process.env.GERADORES||'').split(';').filter(Boolean);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

function post(body){
  return new Promise((resolve,reject)=>{const data=Buffer.from(JSON.stringify(body));
    const req=http.request(`http://127.0.0.1:${port}/v1/chat/completions`,{method:'POST',headers:{'content-type':'application/json','content-length':data.length}},res=>{
      let s='';res.setEncoding('utf8');res.on('data',d=>s+=d);res.on('end',()=>{try{resolve(JSON.parse(s));}catch{reject(Error(s.slice(0,200)));}});});
    req.setTimeout(900000,()=>req.destroy(Error('tempo esgotado')));req.on('error',reject);req.end(data);});
}
const reviewPrompt=(q,a)=>`Outro assistente respondeu à pergunta abaixo. Revise a resposta com cuidado: confira contas, lógica, código e se o formato pedido foi seguido. Depois escreva a resposta final correta, exatamente no formato que a pergunta pede, sem comentários sobre a revisão.

### Pergunta
${q}

### Resposta do outro assistente
${a}`;

(async()=>{
  const ref=JSON.parse(fs.readFileSync(path.join(dir,reviewer+'.json'),'utf8'));
  const log=fs.readFileSync(path.join(dir,reviewer+'.server.log'),'utf8').split('\n');
  // MOTOR=<pasta> troca o llama.cpp quando o da rodada original foi atualizado ou removido.
  const engine=process.env.MOTOR||log[0].replace(/^motor: /,'').replace(/ \(.*\)$/,'').trim();
  const args=log[1].replace(/^args: /,'').split(' ');args[args.indexOf('--port')+1]=String(port);
  const serverLog=path.join(dir,'combinacoes',reviewer+'.server.log');fs.mkdirSync(path.dirname(serverLog),{recursive:true});
  let child,exited;
  async function start(){
    fs.appendFileSync(serverLog,`
=== motor: ${engine}
args: ${args.join(' ')}
`);
    child=spawn(path.join(engine,'llama-server.exe'),args,{cwd:engine,windowsHide:true});exited=false;
    child.on('error',e=>{exited=true;fs.appendFileSync(serverLog,String(e));});child.on('exit',c=>{exited=true;fs.appendFileSync(serverLog,`
=== saiu com código ${c}
`);});
    for(const st of [child.stdout,child.stderr])st.on('data',d=>fs.appendFileSync(serverLog,d));
    for(let i=0;i<600&&!exited;i++){await sleep(1000);try{if((await fetch(`http://127.0.0.1:${port}/health`)).ok)return;}catch{}}
    throw Error('revisor não subiu; veja '+serverLog);
  }
  await start();
  console.log(`revisor ${reviewer} pronto (${ref.model})`);
  try{
    for(const g of generators){
      const gen=JSON.parse(fs.readFileSync(path.join(dir,g+'.json'),'utf8'));
      // ONLY=id1,id2 refaz só esses testes e mantém os demais do arquivo de combinação já salvo.
      const outFile=path.join(dir,'combinacoes',`${g}__revisado-por__${reviewer}.json`),only=String(process.env.ONLY||'').split(',').filter(Boolean);
      const results=only.length&&fs.existsSync(outFile)?JSON.parse(fs.readFileSync(outFile,'utf8')).results:[];
      const put=row=>{const i=results.findIndex(x=>x.id===row.id);if(i>=0)results[i]=row;else results.push(row);};
      for(const t of TESTS){
        if(only.length&&!only.includes(t.id))continue;
        const before=gen.results.find(x=>x.id===t.id);
        if(!t.check||t.id==='ferramenta'){put({id:t.id,area:t.area,before:before?.verdict??null,verdict:before?.verdict??null,skipped:true});continue;}
        if(exited){console.log('servidor caiu; reiniciando');await start();}
        const t0=Date.now();let r;
        try{const j=await post({messages:[{role:'user',content:reviewPrompt(t.prompt,before.answer)}],max_tokens:4000,temperature:0.3});
          const m=j.choices?.[0]?.message||{};if(j.error)throw Error(JSON.stringify(j.error).slice(0,300));r={content:m.content||'',reasoning:m.reasoning_content||'',toolCalls:[],finish:j.choices?.[0]?.finish_reason,tokens:j.usage?.completion_tokens};}
        catch(e){r={content:'',reasoning:'',toolCalls:[],error:String(e)};}
        const c=await t.check(r);const verdict=typeof c==='object'?c.ok:!!c;
        put({id:t.id,area:t.area,before:before.verdict,verdict,secs:+((Date.now()-t0)/1000).toFixed(1),tokens:r.tokens,finish:r.finish,answer:r.content,error:r.error||''});
        console.log(`${g} → ${reviewer}: ${t.id.padEnd(22)} ${before.verdict?'OK':'XX'} → ${verdict?'OK':'XX'} ${((Date.now()-t0)/1000).toFixed(0)}s`);
        fs.mkdirSync(path.join(dir,'combinacoes'),{recursive:true});
        fs.writeFileSync(outFile,JSON.stringify({generator:g,reviewer,results},null,2));
      }
    }
  }finally{child.kill();}
})().catch(e=>{console.error('FALHA',e.stack||e);process.exitCode=1;});
