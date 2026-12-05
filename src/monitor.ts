'use strict';
// Monitor de conexões e recursos. Lê, numa só chamada ao PowerShell, a memória das placas (dedicada e
// compartilhada), a RAM, a CPU, os processos llama-server e as conexões TCP aos servidores do launcher.
// Os slots vêm do /slots de cada llama-server. Só os processos iniciados pelo launcher podem ser encerrados.
const http=require('node:http');
const os=require('node:os');
const {execFile}=require('node:child_process');

const MIB=1024**2;
const MAX_IDS=64;

interface Conn {pid: number; localPort: number; remoteAddress: string; remotePort: number; since: string|null}
interface Proc {pid: number; name: string; workingSet: number; cpuSeconds: number; started: string|null; path: string; gpu: number|null; gpuShared: number|null}
interface Adapter {luid: string; name: string; total: number; dedicated: number; shared: number}

const intList=(values: unknown[])=>values.map(Number).filter(v=>Number.isSafeInteger(v)&&v>0&&v<65536*65536).slice(0,MAX_IDS);

// Só inteiros entram no script. As classes CIM têm o mesmo nome em qualquer idioma do Windows.
function monitorScript(ports: number[]) {
  const list=intList(ports).filter(p=>p<65536).join(',');
  return [
    "$ErrorActionPreference='SilentlyContinue'",
    "$d=@(Get-ChildItem 'HKLM:\\SOFTWARE\\Microsoft\\DirectX' | ForEach-Object { $p=Get-ItemProperty $_.PSPath; if($p.AdapterLuid){ [pscustomobject]@{luid=('{0:X16}' -f [int64]$p.AdapterLuid);name=$p.Description;total=[double]$p.DedicatedVideoMemory} } })",
    "$u=@(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory | ForEach-Object { [pscustomobject]@{name=$_.Name;dedicated=[double]$_.DedicatedUsage;shared=[double]$_.SharedUsage} })",
    "$pr=@(Get-Process -Name 'llama-server' | ForEach-Object { [pscustomobject]@{id=$_.Id;name=$_.ProcessName;workingSet=[double]$_.WorkingSet64;cpu=[double]$_.CPU;started=$(if($_.StartTime){$_.StartTime.ToString('o')}else{$null});path=$_.Path} })",
    "$g=@(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory | Where-Object { $_.Name -match '^pid_(\\d+)_' -and ($pr.id -contains [int]$Matches[1]) } | ForEach-Object { [pscustomobject]@{name=$_.Name;dedicated=[double]$_.DedicatedUsage;shared=[double]$_.SharedUsage} })",
    `$ports=@(${list})`,
    "$c=@();if($ports.Count){$c=@(Get-NetTCPConnection -State Established | Where-Object { $ports -contains $_.LocalPort } | ForEach-Object { [pscustomobject]@{pid=$_.OwningProcess;localPort=$_.LocalPort;remoteAddress=$_.RemoteAddress;remotePort=$_.RemotePort;since=$(if($_.CreationTime){$_.CreationTime.ToString('o')}else{$null})} })}",
    "$os=Get-CimInstance Win32_OperatingSystem",
    "$cpu=(Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average",
    "[pscustomobject]@{totalKiB=$os.TotalVisibleMemorySize;freeKiB=$os.FreePhysicalMemory;cpu=$cpu;adapters=$d;adapterUsage=$u;processes=$pr;processUsage=$g;connections=$c} | ConvertTo-Json -Compress -Depth 4",
  ].join(';');
}

const list=(v: any)=>Array.isArray(v)?v:v?[v]:[];
const luidOf=(name: string)=>{const m=/luid_0x([0-9a-f]{8})_0x([0-9a-f]{8})/i.exec(String(name));return m?(m[1]+m[2]).toUpperCase():null;};

function parseMonitor(text: string) {
  let data: any;try{data=JSON.parse(text);}catch{return null;}
  if(!data||typeof data!=='object')return null;
  const usage=new Map<string,{dedicated: number; shared: number}>();
  for(const item of list(data.adapterUsage)){
    const id=luidOf(item.name);if(!id)continue;
    const prev=usage.get(id)||{dedicated:0,shared:0};
    usage.set(id,{dedicated:prev.dedicated+Number(item.dedicated||0)/MIB,shared:prev.shared+Number(item.shared||0)/MIB});
  }
  const adapters: Adapter[]=list(data.adapters).filter((a: any)=>usage.has(String(a.luid)))
    .map((a: any)=>({luid:String(a.luid),name:String(a.name||''),total:Number(a.total||0)/MIB,...usage.get(String(a.luid)) as any}));
  const perPid=new Map<number,{gpu: number; gpuShared: number}>();
  for(const item of list(data.processUsage)){
    const pid=Number(/^pid_(\d+)_/.exec(String(item.name))?.[1]);if(!pid)continue;
    const prev=perPid.get(pid)||{gpu:0,gpuShared:0};
    perPid.set(pid,{gpu:prev.gpu+Number(item.dedicated||0)/MIB,gpuShared:prev.gpuShared+Number(item.shared||0)/MIB});
  }
  const processes: Proc[]=list(data.processes).map((p: any)=>({pid:Number(p.id),name:String(p.name||''),workingSet:Number(p.workingSet||0)/MIB,
    cpuSeconds:Number(p.cpu||0),started:p.started?String(p.started):null,path:String(p.path||''),...(perPid.get(Number(p.id))||{gpu:null,gpuShared:null})}));
  const connections: Conn[]=list(data.connections).map((c: any)=>({pid:Number(c.pid),localPort:Number(c.localPort),
    remoteAddress:String(c.remoteAddress||''),remotePort:Number(c.remotePort),since:c.since?String(c.since):null}));
  const total=Number(data.totalKiB)/1024,free=Number(data.freeKiB)/1024;
  return {ram:total>0?{total,used:Math.max(0,total-free)}:null,cpu:Number.isFinite(Number(data.cpu))&&data.cpu!==null?Number(data.cpu):null,
    adapters,processes,connections};
}

// Fora do Windows: só RAM e CPU pelo Node; sem conexões nem VRAM.
function basicSample(previousCpu: any=null) {
  const cpus=os.cpus().map((c: any)=>c.times);
  const sum=(t: any)=>t.user+t.nice+t.sys+t.idle+t.irq;
  const now={total:cpus.reduce((a: number,t: any)=>a+sum(t),0),idle:cpus.reduce((a: number,t: any)=>a+t.idle,0)};
  const cpu=previousCpu&&now.total>previousCpu.total?Math.round(100*(1-(now.idle-previousCpu.idle)/(now.total-previousCpu.total))):null;
  return {sample:{ram:{total:os.totalmem()/MIB,used:(os.totalmem()-os.freemem())/MIB},cpu,adapters:[],processes:[],connections:[]},cpuTimes:now};
}

// /slots do llama-server. A velocidade é a diferença de tokens gerados entre duas leituras do mesmo pedido.
function summarizeSlots(slots: any,previous: Map<string,{task: number; decoded: number; at: number}>,role: string,at: number) {
  return list(slots).map((s: any)=>{
    const id=Number(s.id),task=Number(s.id_task??s.task_id??-1),busy=s.is_processing===true||s.state===1;
    const decoded=Number(s.next_token?.[0]?.n_decoded??s.n_decoded??0);
    const key=`${role}:${id}`,prev=previous.get(key);
    let speed: number|null=null;
    if(busy&&prev&&prev.task===task&&at>prev.at&&decoded>=prev.decoded)speed=(decoded-prev.decoded)/((at-prev.at)/1000);
    if(busy)previous.set(key,{task,decoded,at});else previous.delete(key);
    return {role,id,busy,task:task>=0?task:null,decoded,context:Number(s.n_ctx||0)||null,speed:speed===null?null:Math.round(speed*10)/10};
  });
}

function fetchSlots(host: string,port: number,key: string|null,timeout=2000): Promise<any> {
  return new Promise(resolve=>{
    const req=http.get({hostname:host,port,path:'/slots',headers:key?{Authorization:`Bearer ${key}`}:{},timeout},(res: any)=>{
      let body='';res.setEncoding('utf8');res.on('data',(c: string)=>{if(body.length<1e6)body+=c;});
      res.on('end',()=>{if(res.statusCode!==200){resolve({error:res.statusCode===501?'O /slots está desligado neste servidor (--no-slots).':`/slots respondeu ${res.statusCode}.`});return;}
        try{resolve({slots:JSON.parse(body)});}catch{resolve({error:'Resposta inválida do /slots.'});}});
    });
    req.on('timeout',()=>req.destroy(Error('timeout')));req.on('error',()=>resolve({error:'Sem resposta do /slots.'}));
  });
}

// "erase" apaga o cache do slot. Com um pedido em andamento o llama-server só o executa depois que o pedido termina;
// para interromper já, derrube a conexão (quando passa por um proxy do launcher) ou encerre o processo.
function eraseSlot(host: string,port: number,key: string|null,id: number,timeout=5000): Promise<{ok: boolean; status: number; text: string}> {
  if(!Number.isSafeInteger(id)||id<0||id>255)return Promise.reject(Error('Slot inválido.'));
  return new Promise((resolve,reject)=>{
    const req=http.request({hostname:host,port,method:'POST',path:`/slots/${id}?action=erase`,headers:{'content-type':'application/json',...(key?{Authorization:`Bearer ${key}`}:{})},timeout},(res: any)=>{
      let body='';res.setEncoding('utf8');res.on('data',(c: string)=>{if(body.length<1e5)body+=c;});
      res.on('end',()=>resolve({ok:res.statusCode===200,status:res.statusCode,text:body.slice(0,500)}));
    });
    req.on('timeout',()=>req.destroy(Error('Tempo esgotado.')));req.on('error',reject);req.end('{}');
  });
}

// Registro dos sockets que passam por servidores do próprio launcher (API de controle e proxies de rede).
function createSocketTracker(now: ()=>number=Date.now) {
  let next=1;const sockets=new Map<number,{socket: any; kind: string; since: number}>();
  return {
    watch(server: any,kind: string){
      if(!server||server.__monitorWatched)return;server.__monitorWatched=true;
      server.on('connection',(socket: any)=>{const id=next++;sockets.set(id,{socket,kind,since:now()});socket.once('close',()=>sockets.delete(id));});
    },
    list(){return [...sockets.entries()].map(([id,s])=>({id,kind:s.kind,remoteAddress:String(s.socket.remoteAddress||'').replace(/^::ffff:/,''),remotePort:Number(s.socket.remotePort||0),localPort:Number(s.socket.localPort||0),since:new Date(s.since).toISOString()}));},
    drop(id: number){const s=sockets.get(Number(id));if(!s)return false;s.socket.destroy();sockets.delete(Number(id));return true;},
    size(){return sockets.size;},
  };
}

function runScript(script: string,timeout=20000): Promise<string|null> {
  return new Promise(resolve=>{
    execFile('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout,maxBuffer:4*MIB},(error: any,stdout: string)=>resolve(error?null:stdout));
  });
}

module.exports={monitorScript,parseMonitor,basicSample,summarizeSlots,fetchSlots,eraseSlot,createSocketTracker,runScript};
