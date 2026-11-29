'use strict';
// Bateria de testes de capacidade para o modelo servido em 127.0.0.1:PORT (o servidor do launcher).
// Corrige sozinho o que tem resposta certa (contas, lógica, JSON, ferramentas, código executado em Python);
// o resto (texto, tradução) vai para o relatório para leitura humana.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),{spawnSync}=require('node:child_process');
const base=`http://127.0.0.1:${process.env.PORT||8080}`,out=process.env.OUT;
const MAX=Number(process.env.MAX_TOKENS||3000),TIMEOUT_S=Number(process.env.TIMEOUT_S||600);

// POST com node:http: o fetch do Node desiste se os cabeçalhos levam mais de 300 s, e sem streaming
// o llama-server só responde ao terminar de gerar. Aqui o único limite é TIMEOUT_S.
function postJson(url,body){
  return new Promise((resolve,reject)=>{
    const data=Buffer.from(JSON.stringify(body));
    const req=http.request(url,{method:'POST',headers:{'content-type':'application/json','content-length':data.length}},res=>{
      let s='';res.setEncoding('utf8');res.on('data',d=>s+=d);
      res.on('end',()=>{try{resolve(JSON.parse(s));}catch(e){reject(Error(`resposta inválida (${res.statusCode}): ${s.slice(0,200)}`));}});
    });
    req.setTimeout(TIMEOUT_S*1000,()=>req.destroy(Error(`sem resposta em ${TIMEOUT_S}s`)));
    req.on('error',reject);req.end(data);
  });
}
async function chat(messages,extra={}){
  const t=Date.now();
  const j=await postJson(base+'/v1/chat/completions',{messages,max_tokens:MAX,temperature:0.3,...extra});
  const m=j.choices?.[0]?.message||{};
  return {secs:(Date.now()-t)/1000,content:m.content||'',reasoning:m.reasoning_content||'',toolCalls:m.tool_calls||[],
    finish:j.choices?.[0]?.finish_reason,tokens:j.usage?.completion_tokens,promptTokens:j.usage?.prompt_tokens,
    tg:j.timings?.predicted_per_second,pp:j.timings?.prompt_per_second,error:j.error?JSON.stringify(j.error):''};
}
const norm=s=>String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');
const code=s=>{const m=[...String(s).matchAll(/```(?:python|py)?\s*\n([\s\S]*?)```/g)];return m.length?m.map(x=>x[1]).join('\n'):String(s);};
const firstJson=s=>{const m=String(s).match(/\{[\s\S]*\}/);if(!m)return null;try{return JSON.parse(m[0]);}catch{return null;}};
function runPython(source,tests){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'inkling-eval-'));const file=path.join(dir,'t.py');
  fs.writeFileSync(file,source+'\n\n'+tests+'\nprint("OK")\n');
  const r=spawnSync('python',['-I',file],{cwd:dir,timeout:20000,encoding:'utf8'});
  fs.rmSync(dir,{recursive:true,force:true});
  return {ok:r.status===0&&/OK\s*$/.test(r.stdout),detail:(r.stderr||r.stdout||'').trim().split('\n').slice(-3).join(' | ')};
}
// Texto longo com uma informação escondida no meio (teste de "agulha no palheiro").
function haystack(){
  const lines=[];const topics=['clima','agricultura','tecnologia','história','esportes','culinária','música','geografia'];
  for(let i=0;i<220;i++)lines.push(`Parágrafo ${i+1}: este trecho fala de ${topics[i%topics.length]} e serve apenas para preencher o documento com conteúdo neutro sem informação relevante para a pergunta final.`);
  lines.splice(137,0,'Nota interna: o código de acesso do cofre do projeto Andorinha é 7Q4-ZEBRA-19.');
  return lines.join('\n');
}

const TESTS=[
  {id:'mat-percent',area:'Matemática',prompt:'Quanto é 17% de 2.340 somado a 3/8 de 512? Dê só o número final.',check:r=>/589[,.]8\b/.test(r.content)},
  {id:'mat-problema',area:'Matemática',prompt:'Numa fazenda há galinhas e vacas: ao todo 30 cabeças e 74 patas. Quantas vacas há? Responda com o número.',check:r=>/\b7\b/.test(r.content)&&!/\b23\b/.test(r.content.replace(/23 galinhas/i,''))},
  {id:'mat-juros',area:'Matemática',prompt:'R$ 10.000 aplicados a juros compostos de 1% ao mês por 12 meses. Qual o montante final, em reais, com 2 casas decimais?',check:r=>/11[.\s]?268[,.]25/.test(r.content)},
  {id:'logica-ordem',area:'Lógica',prompt:'Ana é mais alta que Bia. Bia é mais alta que Carla. Duda é mais baixa que Carla. Quem é a segunda pessoa mais baixa? Responda só o nome.',check:r=>/carla/i.test(r.content)&&!/duda|bia|ana/i.test(r.content.replace(/carla/ig,''))},
  {id:'logica-letras',area:'Lógica',prompt:'Quantas letras "r" existem, no total, nas palavras "carrossel ferroviário"? Responda só o número.',check:r=>/\b5\b/.test(r.content)},
  {id:'logica-pegadinha',area:'Lógica',prompt:'Se 5 máquinas fazem 5 peças em 5 minutos, quanto tempo 100 máquinas levam para fazer 100 peças? Responda em minutos.',check:r=>/\b5\b/.test(r.content)&&!/\b100 minutos/.test(r.content)},
  {id:'conhecimento-br',area:'Conhecimento',prompt:'Em que ano foi proclamada a República no Brasil e quem foi o primeiro presidente? Uma frase.',check:r=>/1889/.test(r.content)&&/deodoro/i.test(r.content)},
  {id:'conhecimento-ciencia',area:'Conhecimento',prompt:'Qual é o elemento químico de número atômico 26 e qual o seu símbolo? Uma frase.',check:r=>/ferro/i.test(norm(r.content))&&/\bFe\b/.test(r.content)},
  {id:'formato-json',area:'Seguir instruções',prompt:'Responda APENAS com um objeto JSON, sem texto antes ou depois, com as chaves "pais" e "capital" para a Austrália.',
    check:r=>{const t=r.content.trim().replace(/^```(?:json)?\s*|\s*```$/g,'');try{const j=JSON.parse(t);return /canberra/i.test(j.capital)&&/austr/i.test(j.pais);}catch{return false;}}},
  {id:'formato-lista',area:'Seguir instruções',prompt:'Liste exatamente 3 frutas tropicais, uma por linha, sem numeração, sem marcadores e sem nenhum outro texto.',
    check:r=>{const l=r.content.trim().split(/\r?\n/).map(s=>s.trim()).filter(Boolean);return l.length===3&&l.every(s=>!/^[-*\d•]/.test(s)&&s.split(' ').length<=3);}},
  {id:'extracao',area:'Extração',prompt:'Extraia do texto um JSON com as chaves "nome", "cidade", "valor" (número) e "data" (AAAA-MM-DD). Só o JSON.\n\nTexto: "No dia 3 de março de 2025, Mariana Duarte, de Joinville, pagou R$ 1.250,90 pela inscrição no congresso."',
    check:r=>{const j=firstJson(r.content);return !!j&&/mariana duarte/i.test(j.nome)&&/joinville/i.test(j.cidade)&&Math.abs(Number(j.valor)-1250.9)<0.01&&j.data==='2025-03-03';}},
  {id:'ferramenta',area:'Uso de ferramentas',prompt:'Como está o tempo agora em Curitiba? Quero em Celsius.',
    extra:{tools:[{type:'function',function:{name:'get_weather',description:'Consulta o tempo atual de uma cidade',parameters:{type:'object',properties:{city:{type:'string'},unit:{type:'string',enum:['celsius','fahrenheit']}},required:['city']}}}]},
    check:r=>{const c=r.toolCalls[0];if(!c)return false;let a={};try{a=JSON.parse(c.function.arguments);}catch{}return c.function.name==='get_weather'&&/curitiba/i.test(a.city||'')&&(a.unit||'celsius')==='celsius';}},
  {id:'codigo-cpf',area:'Programação',prompt:'Escreva em Python a função is_valid_cpf(cpf: str) -> bool que valida um CPF brasileiro (aceita com ou sem pontuação, rejeita sequências repetidas como 111.111.111-11). Só o código.',
    check:r=>runPython(code(r.content),'assert is_valid_cpf("529.982.247-25")\nassert is_valid_cpf("52998224725")\nassert not is_valid_cpf("529.982.247-24")\nassert not is_valid_cpf("111.111.111-11")\nassert not is_valid_cpf("123")')},
  {id:'codigo-bug',area:'Programação',prompt:'Esta função deveria juntar intervalos sobrepostos, mas tem bugs. Corrija e devolva só o código Python.\n\n```python\ndef merge(intervals):\n    out = []\n    for s, e in intervals:\n        if out and s < out[-1][1]:\n            out[-1][1] = e\n        else:\n            out.append([s, e])\n    return out\n```',
    check:r=>runPython(code(r.content),'assert merge([[1,3],[2,6],[8,10],[15,18]])==[[1,6],[8,10],[15,18]]\nassert merge([[1,4],[4,5]])==[[1,5]]\nassert merge([[1,10],[2,3]])==[[1,10]]\nassert merge([[5,6],[1,2]])==[[1,2],[5,6]]\nassert merge([])==[]')},
  {id:'codigo-sql',area:'Programação',prompt:'Tabelas: clientes(id, nome, cidade) e pedidos(id, cliente_id, valor, data). Escreva uma consulta SQL (SQLite) que retorna nome e total gasto dos 2 clientes que mais gastaram em 2024, do maior para o menor. Só o SQL.',
    check:r=>{const sql=(String(r.content).match(/```(?:sql)?\s*\n([\s\S]*?)```/)||[,r.content])[1];
      return runPython(`import sqlite3\ndb=sqlite3.connect(':memory:')\ndb.executescript("""create table clientes(id integer,nome text,cidade text);create table pedidos(id integer,cliente_id integer,valor real,data text);
insert into clientes values(1,'Ana','SP'),(2,'Bruno','RJ'),(3,'Caio','BH');
insert into pedidos values(1,1,100,'2024-02-01'),(2,1,50,'2023-12-30'),(3,2,300,'2024-05-10'),(4,3,120,'2024-07-01'),(5,3,90,'2025-01-02');""")\nrows=db.execute(${JSON.stringify(sql.trim())}).fetchall()`,
        "assert [tuple(r)[:2] for r in rows]==[('Bruno',300.0),('Caio',120.0)], rows")}},
  {id:'contexto-longo',area:'Contexto longo',prompt:haystack()+'\n\nPergunta: qual é o código de acesso do cofre do projeto Andorinha? Responda só o código.',check:r=>/7Q4-ZEBRA-19/i.test(r.content)},
  {id:'escrita-email',area:'Escrita (avaliação manual)',prompt:'Escreva um e-mail curto e formal, em português do Brasil, pedindo ao fornecedor o adiamento da entrega de 10 para 24 de abril por causa de uma reforma no depósito.',check:null},
  {id:'traducao',area:'Tradução (avaliação manual)',prompt:'Traduza para português do Brasil, mantendo o tom: "The rollout was postponed because the staging environment kept timing out under load, so we decided to buy ourselves another week."',check:null},
  {id:'resumo',area:'Resumo (avaliação manual)',prompt:'Resuma em 2 frases: A quantização reduz a precisão numérica dos pesos de uma rede neural, por exemplo de 16 para 4 bits, para que o modelo ocupe menos memória e rode mais rápido em hardware comum. O custo é uma pequena perda de qualidade, que depende do método: esquemas como K-quants guardam escalas por bloco e preservam melhor as camadas mais sensíveis. Em modelos de mistura de especialistas, a quantização permite manter os especialistas na RAM do sistema enquanto a GPU cuida das camadas densas.',check:null},
];

(async()=>{
  const props=await fetch(base+'/props').then(r=>r.json());
  // ONLY=id1,id2 refaz só esses testes e os troca no OUT existente (mantém os demais resultados).
  const only=String(process.env.ONLY||'').split(',').map(x=>x.trim()).filter(Boolean);
  let results=[];
  if(only.length&&fs.existsSync(out))results=JSON.parse(fs.readFileSync(out,'utf8')).results||[];
  for(const t of TESTS.filter(t=>!only.length||only.includes(t.id))){
    let r;try{r=await chat([{role:'user',content:t.prompt}],t.extra||{});}catch(e){r={error:String(e.cause||e),content:'',reasoning:'',toolCalls:[]};}
    let verdict=null,detail='';
    if(t.check){const c=await t.check(r);verdict=typeof c==='object'?c.ok:!!c;detail=typeof c==='object'?c.detail:'';}
    const row={id:t.id,area:t.area,verdict,detail,secs:+r.secs?.toFixed?.(1),tokens:r.tokens,promptTokens:r.promptTokens,reasoningChars:r.reasoning.length,finish:r.finish,tg:r.tg&&+r.tg.toFixed(1),
      answer:r.toolCalls.length?JSON.stringify(r.toolCalls.map(c=>c.function)):r.content,error:r.error};
    const i=results.findIndex(x=>x.id===row.id);if(i>=0)results[i]=row;else results.push(row);
    console.log(`${verdict===null?'--':verdict?'OK':'XX'} ${t.id.padEnd(22)} ${String(row.secs).padStart(6)}s ${String(row.tokens).padStart(5)} tok ${row.finish} ${detail?'| '+detail.slice(0,120):''}`);
    const prev=fs.existsSync(out)?JSON.parse(fs.readFileSync(out,'utf8')):{};
    fs.writeFileSync(out,JSON.stringify({...prev,model:props.model_path,ctx:props.default_generation_settings?.n_ctx,results},null,2));
  }
})().catch(e=>{console.error('FALHA',e.stack||e);process.exitCode=1;});
