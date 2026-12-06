'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const audio = require('../build/app/audio');

test('reconhece arquitetura de voz pelo GGUF', () => {
  assert.equal(audio.isAudioArchitecture('higgs-tts'), true);
  assert.equal(audio.isAudioArchitecture('qwen3'), false);
  assert.equal(audio.isAudioArchitecture(''), false);
  assert.equal(audio.isAudioArchitecture(undefined), false);
});

test('acha o cache do Hugging Face pela ordem das variáveis', () => {
  assert.equal(audio.hfCacheDir({ HF_HUB_CACHE: 'X:/hub' }, 'H:/'), 'X:/hub');
  assert.equal(audio.hfCacheDir({ HF_HOME: 'Y:/hf' }, 'H:/'), path.join('Y:/hf', 'hub'));
  assert.equal(audio.hfCacheDir({}, 'H:/'), path.join('H:/', '.cache', 'huggingface', 'hub'));
});

test('lista Chatterbox, Qwen3-TTS e Kokoro do cache e ignora modelos de texto', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const name of ['models--ResembleAI--chatterbox', 'models--Qwen--Qwen3-TTS-12Hz-0.6B-Base', 'models--hexgrad--Kokoro-82M', 'models--Qwen--Qwen3-8B', 'datasets--x--chatterbox'])
    fs.mkdirSync(path.join(dir, name));
  const found = audio.scanHfAudio(dir);
  assert.deepEqual(found.map(m => m.engine).sort(), ['chatterbox', 'kokoro', 'qwen']);
  assert.equal(found.find(m => m.engine === 'qwen').name, 'Qwen/Qwen3-TTS-12Hz-0.6B-Base');
  assert.ok(found.every(m => m.source === 'hf' && m.key.startsWith('hf:')));
  assert.deepEqual(audio.scanHfAudio(path.join(dir, 'nao-existe')), []);
});

test('GGUF de voz vira higgs com o caminho', () => {
  const list = audio.ggufAudio([
    { path: 'C:/models/HiggsTTS3/higgs-v3-tts-q8_0.gguf', name: 'higgs-v3-tts-q8_0.gguf', size: 10, architecture: 'higgs-tts' },
    { path: 'C:/models/q.gguf', name: 'q.gguf', architecture: 'qwen3' },
  ]);
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].engine, list[0].source, list[0].key], ['higgs', 'gguf', 'gguf:C:/models/HiggsTTS3/higgs-v3-tts-q8_0.gguf']);
});

test('argumentos do Voz: --model só no higgs e como um argumento só', () => {
  const p = 'C:/models/Higgs TTS/higgs v3.gguf';
  assert.deepEqual(audio.vozArgs({ engine: 'higgs', path: p, source: 'gguf' }), ['--engine=higgs', `--model=${p}`]);
  assert.deepEqual(audio.vozArgs({ engine: 'qwen', path: 'x', source: 'hf' }), ['--engine=qwen']);
  assert.throws(() => audio.vozArgs({ engine: 'calc.exe', source: 'hf' }), /Motor/);
});

test('acha o Voz instalado em LOCALAPPDATA', () => {
  const want = path.join('L:/local', 'Programs', 'Voz', 'Voz.exe');
  assert.equal(audio.findVoz({ LOCALAPPDATA: 'L:/local' }, f => f === want), want);
  assert.equal(audio.findVoz({ LOCALAPPDATA: 'L:/local' }, () => false), null);
  assert.equal(audio.findVoz({}, () => true), null);
});

test('links de download apontam para a última versão no GitHub do projeto', () => {
  assert.equal(audio.APP_LINKS.voz, 'https://github.com/valmorbida4-eng/Voz/releases/latest');
  assert.equal(audio.APP_LINKS.deptriagem, 'https://github.com/valmorbida4-eng/DepTriagem/releases/latest');
  assert.ok(Object.isFrozen(audio.APP_LINKS));
});
