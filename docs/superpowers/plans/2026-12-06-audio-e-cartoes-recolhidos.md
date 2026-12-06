# Seção Áudio e cartões recolhidos — plano

> **Para agentes:** use superpowers:executing-plans. Execução nativa nesta sessão (o usuário já autorizou implementar).

**Objetivo:** tirar os modelos de voz da lista de texto, listá-los num cartão Áudio que abre o Voz com o motor certo, e recolher os cartões Revisor, Decisor e Nuvem quando parados.

**Arquitetura:** módulo puro `src/audio.ts` (detecção e argumentos do Voz) testado em Node; `main.ts` filtra `allModels()` e expõe `state().audio` e a IPC `open-in-voz`; `renderer.ts` desenha o cartão e o recolhimento.

**Spec:** `docs/superpowers/specs/2026-12-06-audio-e-cartoes-recolhidos-design.md`

## Restrições globais
- Contrato da API de controle inalterado (`/v1/control`).
- Ids do Voz: `higgs`, `chatterbox`, `qwen`, `kokoro`; `--model=` só com `higgs`.
- Sem editar o settings.json; versão 0.19.0 (`npm run version:check`).
- Textos em pt-BR.

## Foco de revisão
1. `selectedModelPath` apontando para o Higgs → a tela Llama cai no primeiro modelo de texto, sem erro.
2. Cache do HF ausente ou ilegível → lista de áudio vazia, sem exceção.
3. Voz não instalado → botão desligado com o motivo; a IPC recusa.
4. Caminho do GGUF com espaços → vai como um só argumento (spawn sem shell).
5. Cartão recolhido com servidor iniciando pela API de controle → abre sozinho ao ficar ativo.

---

### Tarefa 1: `src/audio.ts`
**Produz:** `isAudioArchitecture(arch: string): boolean`; `hfCacheDir(env, home): string`; `scanHfAudio(dir, readdir?): AudioModel[]`; `ggufAudio(models): AudioModel[]`; `findVoz(env, exists?): string|null`; `vozArgs(model: AudioModel): string[]`. `AudioModel={key,engine,name,path,source:'gguf'|'hf',size?}`.
- [ ] Testes em `tests/audio.test.js`: `higgs-tts`→true, `qwen3`→false; cache com `models--ResembleAI--chatterbox`, `models--Qwen--Qwen3-TTS-12Hz-0.6B-Base`, `models--hexgrad--Kokoro-82M`, `models--Qwen--Qwen3-8B` → três de áudio, ids certos; pasta inexistente → `[]`; `vozArgs` do higgs = `['--engine=higgs','--model=<path>']`, do qwen = `['--engine=qwen']`; `findVoz` com `LOCALAPPDATA`.
- [ ] Implementar; `npm test` verde.

### Tarefa 2: `main.ts`, preload e tipos
- [ ] `allModels()` sem GGUF de voz; `audioModels()`; `state().audio={models,voz:boolean}`; `config.selectedModelPath` vazio no estado quando aponta para fora da lista.
- [ ] IPC `open-in-voz(key)`: acha o modelo pela `key`, `spawn(voz, vozArgs, {detached, stdio:'ignore'}).unref()`.

### Tarefa 3: cartão Áudio (tela Modelos)
- [ ] Cartão com uma linha por modelo e botão "Abrir no Voz"; sem Voz, botão desligado e aviso.

### Tarefa 4: cartões recolhíveis
- [ ] Revisor, Decisor e Nuvem: cabeçalho vira botão com `aria-expanded`; corpo oculto quando recolhido; rodando → aberto; escolha no `localStorage` (`launcher.collapse.<id>`), padrão recolhido.
- [ ] Conferir no Electron: claro, escuro e janela estreita.

### Tarefa 5: versão e verificação
- [ ] `npm version 0.19.0 --no-git-tag-version`; `npm test`; `npm run version:check`; `graphify update .`.
