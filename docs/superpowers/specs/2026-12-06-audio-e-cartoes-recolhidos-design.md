# Seção Áudio e cartões recolhidos (v0.19.0) — desenho curto

Aprovado pelo usuário em 6/12/2026.

## Por quê
- O Higgs TTS (`C:\models\HiggsTTS3\higgs-v3-tts-q8_0.gguf`) aparece como modelo de texto e não roda no llama-server. Modelos de voz devem ficar à parte e abrir no app Voz.
- A tela Llama fica longa com Revisor, Decisor e Nuvem sempre abertos mesmo parados.

## Abordagens consideradas (Áudio)
- **Escolhida:** o launcher lista e chama `Voz.exe --engine=<id> [--model=<gguf>]`. Contrato combinado com a sessão do Voz.
- Protocolo `voz://`: exige registrar o protocolo no Windows sem ganho prático.
- O launcher rodar a voz: duplicaria o Voz.

## Desenho — Áudio
- Detecção: GGUF cuja arquitetura contém `tts` (ex.: `higgs-tts`) → id `higgs`, com `--model=<caminho>`. Cache do Hugging Face (`HF_HUB_CACHE`, `HF_HOME/hub` ou `~/.cache/huggingface/hub`): `models--ResembleAI--chatterbox*` → `chatterbox`, `models--Qwen--Qwen3-TTS*` → `qwen`, `models--hexgrad--Kokoro*` → `kokoro`. Quem confere se o motor funciona é o Voz.
- Esses modelos saem da lista de texto, das telas Llama/Configurações, do revisor/decisor e do catálogo da API de controle (contrato inalterado: só some um item que não rodava).
- `selectedModelPath` apontando para um modelo de voz é ignorado em tempo de execução; sem migrar o settings.json.
- Cartão "Áudio" na tela Modelos: uma linha por modelo (nome, motor, tamanho/local) e botão "Abrir no Voz". Voz procurado em `%LOCALAPPDATA%\Programs\Voz\Voz.exe`; sem ele, botão desligado com o motivo. O Voz já aberto troca de motor (second-instance, lado do Voz, versão 0.2.0).
- Fora: abrir vários motores de uma vez.

## Desenho — cartões recolhidos
- Revisor, Decisor e Modelos de nuvem: parados → só título e estado; o título é um botão com `aria-expanded` (Enter/Espaço). Rodando → abre e fica aberto. Ao parar, volta à escolha do usuário.
- A escolha aberto/fechado fica no `localStorage` do app (não no settings.json). Padrão: recolhido.
- Conferir temas claro e escuro e janela estreita.

## Fica com o construtor
- Estilo exato do cabeçalho recolhido, seguindo os `details` de registro existentes.
