'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const monitor = require('../build/app/monitor');

const MIB = 1024 ** 2;

test('o script só aceita portas inteiras', () => {
  const script = monitor.monitorScript([8080, '8081', 'x;Stop-Computer', -1, 1.5, 70000]);
  assert.match(script, /\$ports=@\(8080,8081\)/);
  assert.doesNotMatch(script, /Stop-Computer/);
});

test('lê VRAM dedicada e compartilhada, processos e conexões', () => {
  const raw = JSON.stringify({
    totalKiB: 32 * 1024 * 1024, freeKiB: 20 * 1024 * 1024, cpu: 37,
    adapters: [{ luid: '00000000000ABCDE', name: 'AMD Radeon RX 6600', total: 8 * 1024 * MIB }, { luid: 'FFFF', name: 'Antiga', total: 1 }],
    adapterUsage: [
      { name: 'luid_0x00000000_0x000ABCDE_phys_0', dedicated: 2048 * MIB, shared: 100 * MIB },
      { name: 'luid_0x00000000_0x000ABCDE_phys_1', dedicated: 1024 * MIB, shared: 0 },
    ],
    processes: { id: 4242, name: 'llama-server', workingSet: 512 * MIB, cpu: 12.5, started: '2026-12-05T10:00:00Z', path: 'C:\\llama\\llama-server.exe' },
    processUsage: [{ name: 'pid_4242_luid_0x00000000_0x000ABCDE_phys_0', dedicated: 3000 * MIB, shared: 50 * MIB }],
    connections: { pid: 4242, localPort: 8080, remoteAddress: '127.0.0.1', remotePort: 51000, since: '2026-12-05T10:01:00Z' },
  });
  const m = monitor.parseMonitor(raw);
  assert.deepEqual(m.ram, { total: 32768, used: 12288 });
  assert.equal(m.cpu, 37);
  assert.equal(m.adapters.length, 1);
  assert.equal(m.adapters[0].dedicated, 3072);
  assert.equal(m.adapters[0].shared, 100);
  assert.equal(m.processes[0].pid, 4242);
  assert.equal(m.processes[0].gpu, 3000);
  assert.equal(m.processes[0].gpuShared, 50);
  assert.equal(m.connections[0].remotePort, 51000);
  assert.equal(monitor.parseMonitor('não é json'), null);
});

test('tokens/s vem da diferença entre duas leituras da mesma tarefa', () => {
  const history = new Map();
  const slot = (decoded, task = 7, busy = true) => [{ id: 0, id_task: task, is_processing: busy, n_ctx: 8192, next_token: [{ n_decoded: decoded }] }];
  assert.equal(monitor.summarizeSlots(slot(10), history, 'chat', 1000)[0].speed, null);
  const second = monitor.summarizeSlots(slot(40), history, 'chat', 3000)[0];
  assert.equal(second.speed, 15);
  assert.equal(second.busy, true);
  assert.equal(monitor.summarizeSlots(slot(5, 8), history, 'chat', 4000)[0].speed, null, 'outra tarefa reinicia a medição');
  const idle = monitor.summarizeSlots(slot(0, -1, false), history, 'chat', 5000)[0];
  assert.equal(idle.busy, false);
  assert.equal(history.size, 0);
});

test('o registro de sockets lista e derruba só a conexão pedida', async () => {
  const tracker = monitor.createSocketTracker();
  const server = http.createServer(() => {});
  tracker.watch(server, 'control');
  tracker.watch(server, 'control');
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const a = net.connect(port, '127.0.0.1'), b = net.connect(port, '127.0.0.1');
  await Promise.all([a, b].map(s => new Promise(r => s.once('connect', r))));
  while (tracker.size() < 2) await new Promise(r => setTimeout(r, 10));
  const list = tracker.list();
  assert.equal(list.length, 2);
  assert.equal(list[0].kind, 'control');
  const closed = new Promise(r => a.once('close', r));
  assert.equal(tracker.drop(list.find(c => c.remotePort === a.localPort).id), true);
  await closed;
  assert.equal(b.destroyed, false);
  assert.equal(tracker.drop(9999), false);
  b.destroy();
  await new Promise(r => server.close(r));
});

test('lê /slots e limpa um slot com a chave', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push([req.method, req.url, req.headers.authorization]);
    if (req.url === '/slots') { res.end(JSON.stringify([{ id: 0, is_processing: false }])); return; }
    res.end('{"id_slot":0}');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  assert.deepEqual((await monitor.fetchSlots('127.0.0.1', port, 'k')).slots, [{ id: 0, is_processing: false }]);
  assert.equal((await monitor.eraseSlot('127.0.0.1', port, 'k', 0)).ok, true);
  await assert.rejects(monitor.eraseSlot('127.0.0.1', port, null, -1));
  assert.deepEqual(seen, [['GET', '/slots', 'Bearer k'], ['POST', '/slots/0?action=erase', 'Bearer k']]);
  await new Promise(r => server.close(r));
});
