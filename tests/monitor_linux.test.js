'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ml = require('../build/app/monitor_linux');

test('converte endereços de /proc/net/tcp (IPv4, IPv6 e IPv4 mapeado)', () => {
  assert.equal(ml.hexAddress('0100007F'), '127.0.0.1');
  assert.equal(ml.hexAddress('6514A8C0'), '192.168.20.101');
  assert.equal(ml.hexAddress('00000000000000000000000001000000'), '::1');
  assert.equal(ml.hexAddress('0000000000000000FFFF00006514A8C0'), '192.168.20.101');
  assert.equal(ml.hexAddress('B80D0120000000000000000001000000'), '2001:db8::1');
});

const TCP = [
  '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
  '   0: 0100007F:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 111 1 0 100 0 0 10 0',
  '   1: 0100007F:1F90 6514A8C0:D431 01 00000000:00000000 00:00000000 00000000  1000        0 222 1 0 20 4 30 10 -1',
  '   2: 0100007F:2328 6514A8C0:D432 01 00000000:00000000 00:00000000 00000000  1000        0 333 1 0 20 4 30 10 -1',
].join('\n');

test('lista só conexões estabelecidas nas portas do launcher', () => {
  const list = ml.parseProcNetTcp(TCP, new Set([8080]));
  assert.deepEqual(list, [{ localPort: 8080, remoteAddress: '192.168.20.101', remotePort: 54321, inode: '222' }]);
  assert.deepEqual(ml.parseProcNetTcp(null, new Set([8080])), []);
});

test('fdinfo do DRM: dedicada e compartilhada, preferindo resident', () => {
  const amd = 'pos:\t0\ndrm-driver:\tamdgpu\ndrm-client-id:\t7\ndrm-memory-vram:\t2048 KiB\ndrm-memory-gtt:\t1024 KiB\ndrm-memory-cpu:\t0 KiB\n';
  assert.deepEqual(ml.parseFdinfo(amd), { client: '7', dedicated: 2, shared: 1 });
  const intel = 'drm-driver:\ti915\ndrm-client-id:\t3\ndrm-total-system0:\t4 GiB\ndrm-resident-system0:\t512 MiB\n';
  assert.deepEqual(ml.parseFdinfo(intel), { client: '3', dedicated: 0, shared: 512 });
  assert.equal(ml.parseFdinfo('pos:\t0\nflags:\t02\n'), null);
  assert.equal(ml.parseFdinfo('drm-driver:\tnvidia-drm\ndrm-client-id:\t1\n'), null);
});

test('/proc/<pid>/stat com espaço no nome', () => {
  const stat = '4242 (llama server) S 1 4242 4242 0 -1 4194304 100 0 0 0 250 50 0 0 20 0 8 0 12345 0 0';
  assert.deepEqual(ml.parseProcStat(stat), { cpuSeconds: 3, startTicks: 12345 });
  assert.equal(ml.parseProcStat(''), null);
});

test('nvtop -s e nvidia-smi', () => {
  const nvtop = JSON.stringify([{ device_name: 'AMD Radeon Graphics', gpu_util: '37%', mem_total: String(2 * 1024 ** 3), mem_used: String(512 * 1024 ** 2) }]);
  assert.deepEqual(ml.parseNvtop(nvtop), [{ luid: 'nvtop-0', name: 'AMD Radeon Graphics', total: 2048, dedicated: 512, shared: null, util: 37 }]);
  assert.deepEqual(ml.parseNvtop('nvtop: invalid option -- s'), []);
  assert.equal(ml.parseNvtop(JSON.stringify([{ device_name: 'X' }]))[0].dedicated, null, 'sem memória fica vazio');
  assert.deepEqual(ml.parseNvidiaGpus('0, NVIDIA GeForce RTX 3060, 1500, 12288, 40\n'), [{ luid: 'nvidia-0', name: 'NVIDIA GeForce RTX 3060', dedicated: 1500, total: 12288, shared: null, util: 40 }]);
  assert.deepEqual([...ml.parseNvidiaApps('4242, 900\n4242, 100\n77, 5\n')], [[4242, 1000], [77, 5]]);
});

function fakeIo(files, links = {}, runs = {}) {
  const dirs = new Map();
  for (const name of [...Object.keys(files), ...Object.keys(links)]) {
    const parts = name.split('/');
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/') || '/', child = parts[i];
      if (!dirs.has(dir)) dirs.set(dir, new Set());
      dirs.get(dir).add(child);
    }
  }
  return {
    read: f => files[f] ?? null,
    list: d => [...(dirs.get(d) || [])],
    link: f => links[f] ?? null,
    exists: f => f in files || f in runs,
    run: async (cmd, args) => runs[cmd]?.(args) ?? null,
  };
}

test('amostra do Linux: processo, GPU por processo, placa e dono da conexão', async () => {
  const files = {
    '/proc/stat': 'cpu 1 2 3\nbtime 1765000000\n',
    '/proc/4242/comm': 'llama-server\n',
    '/proc/4242/stat': '4242 (llama-server) S 1 4242 4242 0 -1 0 0 0 0 0 250 50 0 0 20 0 8 0 1000 0 0',
    '/proc/4242/status': 'Name:\tllama-server\nVmRSS:\t  2097152 kB\n',
    '/proc/4242/fdinfo/5': 'drm-driver:\tamdgpu\ndrm-client-id:\t9\ndrm-memory-vram:\t1048576 KiB\ndrm-memory-gtt:\t524288 KiB\n',
    '/proc/4242/fdinfo/6': 'drm-driver:\tamdgpu\ndrm-client-id:\t9\ndrm-memory-vram:\t1048576 KiB\ndrm-memory-gtt:\t524288 KiB\n',
    '/proc/4242/fdinfo/7': 'pos:\t0\n',
    '/proc/99/comm': 'bash\n',
    '/proc/net/tcp': TCP,
    '/proc/net/tcp6': null,
    '/sys/class/drm/card0/device/mem_info_vram_total': String(512 * 1024 ** 2),
    '/sys/class/drm/card0/device/mem_info_vram_used': String(256 * 1024 ** 2),
    '/sys/class/drm/card0/device/mem_info_gtt_used': String(1024 ** 3),
  };
  const links = { '/proc/4242/exe': '/opt/llama/llama-server', '/proc/4242/fd/3': 'socket:[222]', '/proc/4242/fd/4': '/dev/dri/renderD128' };
  const seen = new Map();
  const s = await ml.linuxSample([8080], { io: fakeIo(files, links), seen, now: Date.parse('2026-12-06T10:00:00Z'), selfPid: 1 });
  assert.equal(s.processes.length, 1);
  const p = s.processes[0];
  assert.deepEqual([p.pid, p.workingSet, p.cpuSeconds, p.gpu, p.gpuShared, p.path], [4242, 2048, 3, 1024, 512, '/opt/llama/llama-server']);
  assert.equal(p.started, new Date((1765000000 + 10) * 1000).toISOString());
  assert.deepEqual(s.adapters, [{ luid: 'drm-card0', name: 'GPU card0', total: 512, dedicated: 256, shared: 1024, util: null }]);
  assert.deepEqual(s.connections, [{ pid: 4242, localPort: 8080, remoteAddress: '192.168.20.101', remotePort: 54321, since: '2026-12-06T10:00:00.000Z' }]);
  const again = await ml.linuxSample([8080], { io: fakeIo(files, links), seen, now: Date.parse('2026-12-06T10:05:00Z'), selfPid: 1 });
  assert.equal(again.connections[0].since, '2026-12-06T10:00:00.000Z', 'mantém a primeira leitura');
  await ml.linuxSample([9999], { io: fakeIo(files, links), seen, now: 0, selfPid: 1 });
  assert.equal(seen.size, 0, 'esquece conexões que fecharam');
});

test('nvtop instalado tem preferência sobre o sysfs e roda sem shell', async () => {
  const calls = [];
  const io = fakeIo({ '/proc/stat': '' }, {}, {
    '/usr/bin/nvtop': args => { calls.push(args); return JSON.stringify([{ device_name: 'Intel Graphics', gpu_util: '5%' }]); },
  });
  const s = await ml.linuxSample([8080], { io, seen: new Map(), selfPid: 1 });
  assert.deepEqual(calls, [['-s']]);
  assert.equal(s.adapters[0].name, 'Intel Graphics');
  assert.equal(s.sources.nvtop, true);
  assert.deepEqual(s.connections, []);
});
