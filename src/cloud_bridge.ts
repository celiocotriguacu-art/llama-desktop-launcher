'use strict';
// Ponte de nuvem: servidor compatível com OpenAI em 127.0.0.1 que atende cada pedido com um `opencode run`
// (agente sem ferramentas). As credenciais ficam no opencode; o launcher só passa o nome do modelo.
// No máximo `limit` processos ao mesmo tempo; os outros pedidos esperam na fila. Cada pedido é independente:
// o histórico vem nas `messages`, então vários clientes podem usar um ou mais modelos sem misturar contexto.
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawn,execFile}=require('node:child_process');

const HOST='127.0.0.1';
const PORTS=Object.freeze({first:8180,last:8189});
const AGENT='launcher';
const MODEL=/^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,199}$/;
const MAX_BODY=4*1024*1024;
const MAX_QUEUE=32;
const DEFAULT_TIMEOUT=10*60*1000;

const AGENT_CONFIG=Object.freeze({
  $schema:'https://opencode.ai/config.json',
  agent:{[AGENT]:{mode:'primary',description:'Ponte do Llama Desktop Launcher: responde sem ferramentas',
    prompt:'Você é um assistente. Responda à conversa abaixo como o Assistente, diretamente, sem usar ferramentas.',tools:{'*':false}}},
});

function parseModels(text: unknown): string[] {
  const out: string[]=[];
  for(const raw of String(text||'').split(/[\r\n,]+/)){const id=raw.trim();if(!id)continue;if(!MODEL.test(id))throw Error(`Nome de modelo inválido: ${id}`);if(!out.includes(id))out.push(id);}
  if(out.length>16)throw Error('No máximo 16 modelos.');
  return out;
}

// O npm do Windows instala opencode.cmd, que só chama o .exe; chamar o .exe direto dispensa o shell.
function resolveOpencode(env: Record<string,string|undefined>=process.env,platform=process.platform,exists=(f: string)=>fs.existsSync(f)): string|null {
  const dirs=String(env.PATH||env.Path||'').split(platform==='win32'?';':':').filter(Boolean);
  for(const dir of dirs){
    if(platform==='win32'){
      const exe=path.join(dir,'node_modules','@opencode','cli','bin','opencode.exe');if(exists(exe))return exe;
      const direct=path.join(dir,'opencode.exe');if(exists(direct))return direct;
    } else {const bin=path.join(dir,'opencode');if(exists(bin))return bin;}
  }
  return null;
}

function contentText(content: any): string {
  if(typeof content==='string')return content;
  if(Array.isArray(content))return content.map(p=>typeof p==='string'?p:p?.type==='text'?String(p.text||''):'').join('');
  return '';
}
// As mensagens viram um texto só: o opencode run recebe um prompt, não uma lista de papéis.
function promptFromMessages(messages: any): string {
  if(!Array.isArray(messages)||!messages.length)throw Error('messages precisa ser uma lista não vazia.');
  const label: Record<string,string>={system:'Sistema',developer:'Sistema',user:'Usuário',assistant:'Assistente',tool:'Ferramenta'};
  const parts=messages.map((m: any)=>{const role=label[m?.role];if(!role)throw Error(`Papel de mensagem inválido: ${m?.role}`);return {role,text:contentText(m.content)};});
  if(parts.length===1&&parts[0].role==='Usuário')return parts[0].text;
  return parts.map((p: any)=>`### ${p.role}\n${p.text}`).join('\n\n')+'\n\n### Assistente\n';
}

// Saída do --format json: uma linha por evento. "text" traz o texto; "step_finish", tokens e custo.
function createEventReader(onText: (text: string)=>void) {
  let buffer='';const result={text:'',input:0,output:0,reasoning:0,cost:0,finish:'',error:''};
  const line=(raw: string)=>{let j: any;try{j=JSON.parse(raw);}catch{return;}
    if(j.type==='text'&&typeof j.part?.text==='string'){result.text+=j.part.text;onText(j.part.text);}
    else if(j.type==='step_finish'){const t=j.part?.tokens||{};result.input+=Number(t.input||0);result.output+=Number(t.output||0);result.reasoning+=Number(t.reasoning||0);result.cost+=Number(j.part?.cost||0);result.finish=String(j.part?.reason||'');}
    else if(j.type==='error')result.error=String(j.error?.data?.message||j.error?.message||j.error?.name||'Erro do opencode.');};
  return {push(chunk: string){buffer+=chunk;let i;while((i=buffer.indexOf('\n'))>=0){line(buffer.slice(0,i));buffer=buffer.slice(i+1);}},end(){if(buffer.trim())line(buffer);buffer='';return result;}};
}

function killTree(child: any) {
  if(!child||child.exitCode!==null||child.killed&&child.signalCode)return;
  if(process.platform==='win32'&&child.pid)execFile('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true},()=>{});
  else try{child.kill();}catch{}
}

function sameSecret(a: string,b: string){const x=Buffer.from(String(a)),y=Buffer.from(String(b));return x.length===y.length&&crypto.timingSafeEqual(x,y);}

function createBridge(options: {opencode: string; workDir: string; models: string[]; key: string; limit?: number; timeoutMs?: number; spawnFn?: any; now?: ()=>number}) {
  const limit=Math.max(1,Math.min(8,Number(options.limit)||2));
  const timeoutMs=options.timeoutMs||DEFAULT_TIMEOUT;
  const spawnFn=options.spawnFn||spawn,now=options.now||Date.now;
  fs.mkdirSync(options.workDir,{recursive:true});
  fs.writeFileSync(path.join(options.workDir,'opencode.json'),JSON.stringify(AGENT_CONFIG,null,2));
  let nextId=1;
  const jobs=new Map<number,any>(),queue: any[]=[];
  const running=()=>[...jobs.values()].filter(j=>j.child).length;

  function pump(){while(queue.length&&running()<limit){const job=queue.shift();if(!job.cancelled)job.start();}}

  function run(job: any){
    job.start=()=>{
      job.startedAt=now();
      const child=spawnFn(options.opencode,['run','--archived','--agent',AGENT,'--model',job.model,'--format','json'],{cwd:options.workDir,windowsHide:true,stdio:['pipe','pipe','pipe']});
      job.child=child;job.pid=child.pid||null;
      const reader=createEventReader(job.onText);let stderr='';
      child.stdout.setEncoding('utf8');child.stdout.on('data',(c: string)=>reader.push(c));
      child.stderr.setEncoding('utf8');child.stderr.on('data',(c: string)=>{if(stderr.length<8000)stderr+=c;});
      const timer=setTimeout(()=>{job.error='Tempo esgotado no opencode.';killTree(child);},timeoutMs);
      child.on('error',(e: Error)=>{job.error=`Não foi possível iniciar o opencode: ${e.message}`;});
      child.on('close',(code: number|null)=>{clearTimeout(timer);const r=reader.end();jobs.delete(job.id);
        if(!job.cancelled){const error=job.error||r.error||(!r.text&&code!==0?(stderr.trim().split(/\r?\n/).pop()||`opencode saiu com código ${code}.`):'');job.done({...r,error});}
        pump();});
      child.stdin.on('error',()=>{});child.stdin.end(job.prompt);
    };
    jobs.set(job.id,job);
    if(running()<limit)job.start();else if(queue.length>=MAX_QUEUE){jobs.delete(job.id);throw Object.assign(Error('Fila cheia.'),{status:429});}else queue.push(job);
  }

  function cancel(id: number){
    const job=jobs.get(Number(id));if(!job)return false;
    job.cancelled=true;jobs.delete(job.id);
    const i=queue.indexOf(job);if(i>=0)queue.splice(i,1);
    if(job.child)killTree(job.child);
    job.abort?.();
    pump();return true;
  }

  function send(res: any,status: number,payload: any){if(res.headersSent){res.end();return;}res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(payload));}
  const fail=(res: any,status: number,message: string,type='invalid_request_error')=>send(res,status,{error:{message,type}});

  function completion(req: any,res: any,body: any){
    const model=String(body?.model||'');
    if(!options.models.includes(model)){fail(res,404,`Modelo não liberado na ponte: ${model||'(vazio)'}. Disponíveis: ${options.models.join(', ')}`,'model_not_found');return;}
    let prompt: string;try{prompt=promptFromMessages(body.messages);}catch(e: any){fail(res,400,e.message);return;}
    const id=nextId++,created=Math.floor(now()/1000),cid=`chatcmpl-ponte-${id}`,stream=body.stream===true;
    const chunk=(delta: any,finish: string|null=null)=>`data: ${JSON.stringify({id:cid,object:'chat.completion.chunk',created,model,choices:[{index:0,delta,finish_reason:finish}]})}\n\n`;
    let opened=false;
    const open=()=>{if(opened)return;opened=true;res.writeHead(200,{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-store',connection:'keep-alive'});res.write(chunk({role:'assistant',content:''}));};
    const job: any={id,model,prompt,client:`${String(req.socket.remoteAddress||'').replace(/^::ffff:/,'')}:${req.socket.remotePort||0}`,since:now(),startedAt:null,
      onText:(text: string)=>{if(stream){open();res.write(chunk({content:text}));}},
      abort:()=>{try{res.destroy();}catch{}},
      done:(r: any)=>{
        const usage={prompt_tokens:r.input,completion_tokens:r.output+r.reasoning,total_tokens:r.input+r.output+r.reasoning,completion_tokens_details:{reasoning_tokens:r.reasoning}};
        if(r.error&&!r.text){if(stream&&opened){res.write(`data: ${JSON.stringify({error:{message:r.error,type:'upstream_error'}})}\n\n`);res.end('data: [DONE]\n\n');}else fail(res,502,r.error,'upstream_error');return;}
        const finish=r.finish==='length'?'length':'stop';
        if(stream){open();res.write(`data: ${JSON.stringify({id:cid,object:'chat.completion.chunk',created,model,choices:[{index:0,delta:{},finish_reason:finish}],usage,x_cost:r.cost})}\n\n`);res.end('data: [DONE]\n\n');}
        else send(res,200,{id:cid,object:'chat.completion',created,model,choices:[{index:0,message:{role:'assistant',content:r.text},finish_reason:finish}],usage,x_cost:r.cost});
      }};
    res.on('close',()=>{if(!res.writableFinished&&jobs.has(id))cancel(id);});
    try{run(job);}catch(e: any){fail(res,e.status||500,e.message,'rate_limit_exceeded');}
  }

  const server=http.createServer((req: any,res: any)=>{
    // Só este computador, sem navegador de outro site, e com a chave do launcher: cada pedido custa dinheiro.
    if(req.headers.origin||req.headers['sec-fetch-site']==='cross-site'){fail(res,403,'Pedido de navegador recusado.');return;}
    const auth=String(req.headers.authorization||'');const token=auth.startsWith('Bearer ')?auth.slice(7).trim():'';
    if(!token||!sameSecret(token,options.key)){fail(res,401,'Chave ausente ou inválida. Use a chave do launcher (Copiar chave).','authentication_error');return;}
    const url=String(req.url||'').split('?')[0];
    if(req.method==='GET'&&url==='/v1/models'){send(res,200,{object:'list',data:options.models.map(id=>({id,object:'model',owned_by:'opencode'}))});return;}
    if(req.method==='POST'&&url==='/v1/chat/completions'){
      let raw='',size=0;req.setEncoding('utf8');
      req.on('data',(c: string)=>{size+=c.length;if(size>MAX_BODY){fail(res,413,'Pedido grande demais.');req.destroy();return;}raw+=c;});
      req.on('end',()=>{if(res.headersSent)return;let body: any;try{body=JSON.parse(raw);}catch{fail(res,400,'JSON inválido.');return;}completion(req,res,body);});
      return;
    }
    fail(res,404,'Rota inexistente. Use /v1/models ou /v1/chat/completions.');
  });
  server.requestTimeout=0;server.headersTimeout=10000;

  return {
    server,limit,
    models:()=>options.models.slice(),
    jobs:()=>[...jobs.values()].map(j=>({id:j.id,model:j.model,client:j.client,since:new Date(j.since).toISOString(),state:j.child?'running':'queued',pid:j.pid||null,startedAt:j.startedAt?new Date(j.startedAt).toISOString():null})),
    cancel,
    listen(port: number){return new Promise<number>((resolve,reject)=>{server.once('error',reject);server.listen(port,HOST,()=>{server.off('error',reject);resolve(server.address().port);});});},
    close(){for(const id of [...jobs.keys()])cancel(id);server.close();server.closeAllConnections?.();},
  };
}

module.exports={HOST,PORTS,AGENT,AGENT_CONFIG,parseModels,resolveOpencode,promptFromMessages,createEventReader,createBridge};
