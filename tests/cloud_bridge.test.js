'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const cloud = require('../build/app/cloud_bridge');

// opencode falso: lê o prompt da entrada padrão, espera FAKE_DELAY ms e responde no formato --format json.
const FAKE = `
let input='';process.stdin.on('data',c=>input+=c);process.stdin.on('end',()=>{
  const model=process.argv[process.argv.indexOf('--model')+1];
  setTimeout(()=>{
    if(model==='falha/modelo'){console.log(JSON.stringify({type:'error',error:{name:'ProviderError',data:{message:'sem crédito'}}}));process.exit(1);}
    console.log(JSON.stringify({type:'text',part:{text:'eco: '}}));
    console.log(JSON.stringify({type:'text',part:{text:input.slice(0,40)}}));
    console.log(JSON.stringify({type:'step_finish',part:{reason:'stop',cost:0.001,tokens:{input:12,output:5,reasoning:2}}}));
  },Number(process.env.FAKE_DELAY||0));
});`;

function setup(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ponte-'));
  const script = path.join(dir, 'fake.js');
  fs.writeFileSync(script, FAKE);
  const calls = [], children = [];
  const spawnFn = (_file, args, opts) => { calls.push(args); const child = spawn(process.execPath, [script, ...args], { ...opts, env: { ...process.env, FAKE_DELAY: String(extra.delay || 0) } }); children.push(child); return child; };
  const bridge = cloud.createBridge({ opencode: 'opencode', workDir: path.join(dir, 'work'), models: ['openrouter/qwen/qwen4-35b-a3b', 'falha/modelo', 'outro/modelo'], key: 'segredo', limit: 2, spawnFn, ...extra.options });
  t.after(() => { bridge.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
  return { bridge, calls, dir, children };
}
async function post(port, body, key = 'segredo', headers = {}) {
  const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers }, body: JSON.stringify(body) });
  return { status: res.status, text: await res.text() };
}

test('lista de modelos aceita só nomes seguros e sem repetição', () => {
  assert.deepEqual(cloud.parseModels(' openrouter/qwen/qwen4-35b-a3b\r\nopenrouter/qwen/qwen4-35b-a3b, anthropic/claude-x \n'), ['openrouter/qwen/qwen4-35b-a3b', 'anthropic/claude-x']);
  assert.throws(() => cloud.parseModels('modelo & calc'), /inválido/);
  assert.throws(() => cloud.parseModels('-modelo'), /inválido/);
});

test('mensagens viram um prompt com papéis; uma pergunta simples passa como está', () => {
  assert.equal(cloud.promptFromMessages([{ role: 'user', content: 'oi' }]), 'oi');
  const p = cloud.promptFromMessages([{ role: 'system', content: 'seja breve' }, { role: 'user', content: [{ type: 'text', text: 'oi' }] }, { role: 'assistant', content: 'olá' }, { role: 'user', content: 'e aí?' }]);
  assert.match(p, /### Sistema\nseja breve/);
  assert.match(p, /### Usuário\noi/);
  assert.match(p, /### Assistente\n$/);
  assert.throws(() => cloud.promptFromMessages([]), /não vazia/);
  assert.throws(() => cloud.promptFromMessages([{ role: 'hacker', content: 'x' }]), /inválido/);
});

test('acha o opencode.exe que o opencode.cmd do npm chama', () => {
  const want = path.join('C://npm', 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe');
  assert.equal(cloud.resolveOpencode({ PATH: 'C://x;C://npm' }, 'win32', f => f === want), want);
  assert.equal(cloud.resolveOpencode({ PATH: '' }, 'win32', () => false), null);
});

test('responde no formato OpenAI, exige a chave e recusa navegador e modelo não liberado', async t => {
  const { bridge, calls, dir } = setup(t);
  const port = await bridge.listen(0);
  assert.ok(fs.existsSync(path.join(dir, 'work', 'opencode.json')));
  const ok = await post(port, { model: 'openrouter/qwen/qwen4-35b-a3b', messages: [{ role: 'user', content: 'olá mundo' }] });
  assert.equal(ok.status, 200);
  const body = JSON.parse(ok.text);
  assert.equal(body.choices[0].message.content, 'eco: olá mundo');
  assert.deepEqual([body.usage.prompt_tokens, body.usage.completion_tokens], [12, 7]);
  assert.deepEqual(calls[0], ['run', '--archived', '--agent', 'launcher', '--model', 'openrouter/qwen/qwen4-35b-a3b', '--format', 'json']);
  assert.equal((await post(port, { model: 'openrouter/qwen/qwen4-35b-a3b', messages: [{ role: 'user', content: 'x' }] }, null)).status, 401);
  assert.equal((await post(port, { model: 'openrouter/qwen/qwen4-35b-a3b', messages: [{ role: 'user', content: 'x' }] }, 'errada')).status, 401);
  assert.equal((await post(port, { model: 'openrouter/qwen/qwen4-35b-a3b', messages: [{ role: 'user', content: 'x' }] }, 'segredo', { origin: 'https://site.mal' })).status, 403);
  assert.equal((await post(port, { model: 'nao/liberado', messages: [{ role: 'user', content: 'x' }] })).status, 404);
  const err = await post(port, { model: 'falha/modelo', messages: [{ role: 'user', content: 'x' }] });
  assert.equal(err.status, 502);
  assert.match(err.text, /sem crédito/);
  const models = await (await fetch(`http://127.0.0.1:${port}/v1/models`, { headers: { authorization: 'Bearer segredo' } })).json();
  assert.equal(models.data.length, 3);
  assert.equal(calls.length, 2, 'pedidos recusados não abrem o opencode');
});

test('streaming manda pedaços SSE e termina com [DONE]', async t => {
  const { bridge } = setup(t);
  const port = await bridge.listen(0);
  const r = await post(port, { model: 'outro/modelo', stream: true, messages: [{ role: 'user', content: 'abc' }] });
  const events = r.text.split('\n\n').filter(Boolean);
  assert.equal(events.at(-1), 'data: [DONE]');
  const deltas = events.slice(0, -1).map(e => JSON.parse(e.slice(6))).map(e => e.choices[0].delta.content || '').join('');
  assert.equal(deltas, 'eco: abc');
});

test('duas sessões rodam juntas, a terceira espera e um cancelamento libera a vaga', async t => {
  const { bridge, calls } = setup(t, { delay: 400 });
  const port = await bridge.listen(0);
  const msg = c => ({ model: 'openrouter/qwen/qwen4-35b-a3b', messages: [{ role: 'user', content: c }] });
  const a = post(port, msg('a')), b = post(port, { ...msg('b'), model: 'outro/modelo' }), c = post(port, msg('c'));
  while (bridge.jobs().length < 3) await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(bridge.jobs().map(j => j.state).sort(), ['queued', 'running', 'running']);
  assert.equal(calls.length, 2);
  const queued = bridge.jobs().find(j => j.state === 'queued');
  assert.equal(bridge.cancel(queued.id), true);
  const results = await Promise.allSettled([a, b, c]);
  const ok = results.filter(r => r.status === 'fulfilled' && r.value.status === 200);
  assert.equal(ok.length, 2);
  assert.equal(calls.length, 2, 'o pedido cancelado na fila nunca abriu o opencode');
  assert.equal(bridge.jobs().length, 0);
});

test('cliente que desiste cancela o processo do pedido', async t => {
  const { bridge, children } = setup(t, { delay: 5000 });
  const port = await bridge.listen(0);
  const ctrl = new AbortController();
  const p = fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST', signal: ctrl.signal, headers: { authorization: 'Bearer segredo', 'content-type': 'application/json' }, body: JSON.stringify({ model: 'outro/modelo', messages: [{ role: 'user', content: 'x' }] }) }).catch(() => null);
  while (bridge.jobs().length < 1) await new Promise(r => setTimeout(r, 10));
  ctrl.abort();
  await p;
  for (let i = 0; i < 100 && bridge.jobs().length; i++) await new Promise(r => setTimeout(r, 20));
  assert.equal(bridge.jobs().length, 0);
  await Promise.all(children.map(c => c.exitCode !== null || c.signalCode ? null : new Promise(r => c.once('close', r))));
  assert.notEqual(children[0].exitCode, 0, 'o opencode do pedido foi encerrado antes de responder');
});
