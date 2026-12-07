'use strict';
// Monitor no Linux, sem root e sem shell: conexões por /proc/net/tcp(6), processos llama-server por /proc/<pid>,
// memória de GPU por processo pelo fdinfo do DRM (amdgpu, i915, xe) e pelo nvidia-smi, e a placa pelo
// `nvtop -s` (quando instalado), pelo nvidia-smi ou pelo sysfs do amdgpu. Cada fonte é opcional: o que faltar fica vazio.
const fs=require('node:fs');
const {execFile}=require('node:child_process');

const MIB=1024**2;
const CLK_TCK=100;
const TOOL_DIRS=['/usr/bin','/usr/local/bin','/bin','/snap/bin'];

interface Io {
  read(file: string): string|null;
  list(dir: string): string[];
  link(file: string): string|null;
  exists(file: string): boolean;
  run(command: string,args: string[],timeout: number): Promise<string|null>;
}
const realIo: Io={
  read:file=>{try{return fs.readFileSync(file,'utf8');}catch{return null;}},
  list:dir=>{try{return fs.readdirSync(dir);}catch{return [];}},
  link:file=>{try{return fs.readlinkSync(file);}catch{return null;}},
  exists:file=>{try{return fs.existsSync(file);}catch{return false;}},
  run:(command,args,timeout)=>new Promise(resolve=>{
    execFile(command,args,{timeout,maxBuffer:4*MIB,env:{...process.env,LC_ALL:'C'}},(error: any,stdout: string)=>resolve(error?null:stdout));
  }),
};

// Endereços de /proc/net/tcp: IPv4 em hexa little-endian; IPv6 em quatro palavras de 32 bits little-endian.
function hexAddress(hex: string): string {
  const swap=(word: string)=>word.match(/../g)!.reverse();
  if(hex.length===8)return swap(hex).map(b=>parseInt(b,16)).join('.');
  if(hex.length!==32)return hex;
  const bytes=hex.match(/.{8}/g)!.flatMap(swap).map(b=>parseInt(b,16));
  if(bytes.slice(0,10).every(b=>b===0)&&bytes[10]===255&&bytes[11]===255)return bytes.slice(12).join('.');
  const groups=[];for(let i=0;i<16;i+=2)groups.push(((bytes[i]<<8)|bytes[i+1]).toString(16));
  let best=-1,bestLen=1;
  for(let i=0;i<8;i++){let j=i;while(j<8&&groups[j]==='0')j++;if(j-i>bestLen){best=i;bestLen=j-i;}}
  return best<0?groups.join(':'):`${groups.slice(0,best).join(':')}::${groups.slice(best+bestLen).join(':')}`;
}

// Só conexões estabelecidas (estado 01) cuja porta local é de um servidor do launcher.
function parseProcNetTcp(text: string|null,ports: Set<number>) {
  const out: {localPort: number; remoteAddress: string; remotePort: number; inode: string}[]=[];
  for(const line of String(text||'').split('\n').slice(1)){
    const f=line.trim().split(/\s+/);if(f.length<10||f[3]!=='01')continue;
    const [, localPortHex]=f[1].split(':'),[remoteHex,remotePortHex]=f[2].split(':');
    const localPort=parseInt(localPortHex,16);if(!ports.has(localPort))continue;
    out.push({localPort,remoteAddress:hexAddress(remoteHex),remotePort:parseInt(remotePortHex,16),inode:f[9]});
  }
  return out;
}

const UNITS: Record<string,number>={'':1/MIB,b:1/MIB,kib:1/1024,kb:1/1024,mib:1,mb:1,gib:1024,gb:1024};
const toMiB=(value: string,unit: string)=>Number(value)*(UNITS[unit.toLowerCase()]??1/MIB);

// fdinfo do DRM: dedicada = vram/local; compartilhada = gtt/system/stolen. Prefere "resident", depois "memory", depois "total".
function parseFdinfo(text: string|null) {
  const t=String(text||'');if(!/^drm-driver:/m.test(t))return null;
  const client=/^drm-client-id:\s*(\S+)/m.exec(t)?.[1]||null;
  const regions=new Map<string,{rank: number; mib: number}>();
  const rank: Record<string,number>={resident:3,memory:2,total:1};
  for(const m of t.matchAll(/^drm-(resident|memory|total)-([\w-]+):\s*(\d+)\s*([KMG]i?B)?/gim)){
    const prev=regions.get(m[2]),r=rank[m[1]];
    if(!prev||r>prev.rank)regions.set(m[2],{rank:r,mib:toMiB(m[3],m[4]||'')});
  }
  let dedicated=0,shared=0,seen=false;
  for(const [region,{mib}] of regions){
    if(/^(vram|local)/i.test(region)){dedicated+=mib;seen=true;}
    else if(/^(gtt|system|stolen)/i.test(region)){shared+=mib;seen=true;}
  }
  return seen?{client,dedicated,shared}:null;
}

// /proc/<pid>/stat: os campos depois do nome entre parênteses; utime=14, stime=15, starttime=22.
function parseProcStat(text: string|null) {
  const t=String(text||''),end=t.lastIndexOf(')');if(end<0)return null;
  const f=t.slice(end+2).split(' ');
  const utime=Number(f[11]),stime=Number(f[12]),start=Number(f[19]);
  return Number.isFinite(utime)&&Number.isFinite(stime)?{cpuSeconds:(utime+stime)/CLK_TCK,startTicks:Number.isFinite(start)?start:null}:null;
}

const num=(v: unknown)=>{const m=/-?\d+(\.\d+)?/.exec(String(v??''));return m?Number(m[0]):null;};

// `nvtop -s` (3.1+) imprime um JSON com uma entrada por placa; memória em bytes, uso em "%".
function parseNvtop(text: string|null) {
  let data: any;try{data=JSON.parse(String(text||''));}catch{return [];}
  if(!Array.isArray(data))return [];
  return data.map((g: any,i: number)=>{
    const total=num(g.mem_total),used=num(g.mem_used);
    return {luid:`nvtop-${i}`,name:String(g.device_name||`GPU ${i}`),total:total==null?0:total/MIB,dedicated:used==null?null:used/MIB,shared:null,util:num(g.gpu_util)};
  });
}
// nvidia-smi --query-gpu=index,name,memory.used,memory.total,utilization.gpu --format=csv,noheader,nounits
function parseNvidiaGpus(text: string|null) {
  return String(text||'').split('\n').map(l=>l.split(',').map(s=>s.trim())).filter(f=>f.length>=5&&f[1])
    .map(f=>({luid:`nvidia-${f[0]}`,name:f[1],dedicated:num(f[2]),total:num(f[3])||0,shared:null,util:num(f[4])}));
}
// nvidia-smi --query-compute-apps=pid,used_memory --format=csv,noheader,nounits
function parseNvidiaApps(text: string|null) {
  const out=new Map<number,number>();
  for(const line of String(text||'').split('\n')){const [pid,used]=line.split(',').map(s=>num(s));if(pid&&used!=null)out.set(pid,(out.get(pid)||0)+used);}
  return out;
}

// Placas AMD pelo sysfs (bytes); integradas aparecem com pouca VRAM reservada e o GTT como compartilhada.
function sysfsAdapters(io: Io) {
  const out: any[]=[];
  for(const card of io.list('/sys/class/drm').filter(n=>/^card\d+$/.test(n))){
    const dir=`/sys/class/drm/${card}/device`,read=(f: string)=>num(io.read(`${dir}/${f}`));
    const total=read('mem_info_vram_total');if(total==null)continue;
    const name=(io.read(`${dir}/product_name`)||'').trim()||`GPU ${card}`;
    out.push({luid:`drm-${card}`,name,total:total/MIB,dedicated:(read('mem_info_vram_used')||0)/MIB,shared:read('mem_info_gtt_used')==null?null:read('mem_info_gtt_used')!/MIB,util:read('gpu_busy_percent')});
  }
  return out;
}

const findTool=(io: Io,name: string)=>TOOL_DIRS.map(d=>`${d}/${name}`).find(f=>io.exists(f))||null;

// Primeiro visto: /proc não guarda quando a conexão abriu; o monitor marca a primeira leitura em que ela apareceu.
async function linuxSample(ports: number[],{io=realIo,seen=new Map<string,number>(),now=Date.now(),selfPid=process.pid}: {io?: Io; seen?: Map<string,number>; now?: number; selfPid?: number}={}) {
  const portSet=new Set(ports.filter(p=>Number.isInteger(p)&&p>0&&p<65536));
  const nvtop=findTool(io,'nvtop'),smi=findTool(io,'nvidia-smi');
  const [nvtopOut,smiGpus,smiApps]=await Promise.all([
    nvtop?io.run(nvtop,['-s'],4000):Promise.resolve(null),
    smi?io.run(smi,['--query-gpu=index,name,memory.used,memory.total,utilization.gpu','--format=csv,noheader,nounits'],4000):Promise.resolve(null),
    smi?io.run(smi,['--query-compute-apps=pid,used_memory','--format=csv,noheader,nounits'],4000):Promise.resolve(null),
  ]);
  // Placas: a nvtop cobre NVIDIA, AMD e Intel; sem ela, nvidia-smi e sysfs do amdgpu.
  let adapters=parseNvtop(nvtopOut);
  if(!adapters.length)adapters=[...parseNvidiaGpus(smiGpus),...sysfsAdapters(io)];

  const btime=num(/^btime\s+(\d+)/m.exec(io.read('/proc/stat')||'')?.[1]);
  const pids=io.list('/proc').filter(n=>/^\d+$/.test(n)).map(Number);
  const nvApps=parseNvidiaApps(smiApps);
  const processes=[];
  for(const pid of pids){
    if((io.read(`/proc/${pid}/comm`)||'').trim()!=='llama-server')continue;
    const stat=parseProcStat(io.read(`/proc/${pid}/stat`));
    const rss=num(/^VmRSS:\s*(\d+)/m.exec(io.read(`/proc/${pid}/status`)||'')?.[1]);
    const clients=new Map<string,{dedicated: number; shared: number}>();let anon=0;
    for(const fd of io.list(`/proc/${pid}/fdinfo`)){
      const info=parseFdinfo(io.read(`/proc/${pid}/fdinfo/${fd}`));if(!info)continue;
      clients.set(info.client??`anon-${anon++}`,{dedicated:info.dedicated,shared:info.shared});
    }
    let gpu: number|null=null,gpuShared: number|null=null;
    if(clients.size){gpu=0;gpuShared=0;for(const c of clients.values()){gpu+=c.dedicated;gpuShared+=c.shared;}}
    if(nvApps.has(pid))gpu=(gpu||0)+nvApps.get(pid)!;
    const started=btime!=null&&stat?.startTicks!=null?new Date((btime+stat.startTicks/CLK_TCK)*1000).toISOString():null;
    processes.push({pid,name:'llama-server',workingSet:rss==null?0:rss/1024,cpuSeconds:stat?.cpuSeconds??0,started,path:io.link(`/proc/${pid}/exe`)||'',gpu,gpuShared});
  }

  // Dono de cada conexão: o processo cujo /proc/<pid>/fd aponta para socket:[inode] (llama-server ou o próprio launcher).
  const raw=[...parseProcNetTcp(io.read('/proc/net/tcp'),portSet),...parseProcNetTcp(io.read('/proc/net/tcp6'),portSet)];
  const owner=new Map<string,number>();
  if(raw.length)for(const pid of [selfPid,...processes.map(p=>p.pid)]){
    for(const fd of io.list(`/proc/${pid}/fd`)){const m=/^socket:\[(\d+)\]$/.exec(io.link(`/proc/${pid}/fd/${fd}`)||'');if(m)owner.set(m[1],pid);}
  }
  const alive=new Set<string>();
  const connections=raw.map(c=>{
    const key=`${c.localPort}|${c.remoteAddress}|${c.remotePort}|${c.inode}`;alive.add(key);
    if(!seen.has(key))seen.set(key,now);
    return {pid:owner.get(c.inode)??0,localPort:c.localPort,remoteAddress:c.remoteAddress,remotePort:c.remotePort,since:new Date(seen.get(key)!).toISOString()};
  });
  for(const key of [...seen.keys()])if(!alive.has(key))seen.delete(key);
  return {adapters,processes,connections,sources:{nvtop:!!nvtopOut&&adapters.some(a=>a.luid.startsWith('nvtop-')),nvidiaSmi:!!smiGpus}};
}

module.exports={hexAddress,parseProcNetTcp,parseFdinfo,parseProcStat,parseNvtop,parseNvidiaGpus,parseNvidiaApps,sysfsAdapters,linuxSample,realIo};
