# Relatório geral — bateria de testes dos modelos locais

Data: 26/11/2026 · Máquina: RX 6600 8 GB + Ryzen 5 PRO 4650G, 32 GB DDR4.

## Método

- 19 perguntas em 11 áreas (`bateria-testes.js`):
  - 16 têm correção automática; o código gerado é executado em Python contra testes fixos.
  - 3 tiveram avaliação manual: e-mail formal, tradução e resumo.
- Cada modelo subiu sozinho com o perfil salvo no launcher (`rodar-todos.js`), com contexto de 12K e limite de 3.000 tokens por resposta.
- Motores:
  - Inkling 2 Mini: ROCm (fork Unsloth b12675).
  - Demais modelos: Vulkan b12359.
- Velocidade: mediana de geração (tok/s) entre as respostas.
- Tempo total: soma das 19 respostas.

## Classificação

| # | Modelo | Automáticos | Manuais | Velocidade | Tempo total | Observação |
|---|---|---|---|---|---|---|
| 1 | **Inkling 2 Mini** (Q4_K_M, ROCm) | **16/16** | 3/3 | 7,9 tok/s | 17,8 min | Acertou tudo, mas é lento |
| 2 | **gpt-oss-20b** (MXFP4) | 15/16 | 2/3 | 24,6 tok/s | 6,2 min | Respostas curtas e objetivas; melhor e-mail |
| 3 | **Gemma 4 E4B** (Q4_K_M) | 15/16 | 3/3 | **43,8 tok/s** | **4,6 min** | O mais rápido, com nota alta |
| 4 | Gemma 4 E4B heretic (Q4_K_M) | 15/16 | 2/3 | 42,4 tok/s | 5,1 min | Igual ao E4B normal, tradução mais literal |
| 5 | Gemma 4 12B QAT (Q4_0) | 15/16 | 3/3 | 11,7 tok/s | 19,8 min | Bom texto, 4× mais lento que o E4B sem ganhar nota |
| 6 | Qwen3-30B-A3B (Q4_K_M) | 14/16 | 3/3 | 15,9 tok/s | 21,9 min | Raciocina demais e estourou o limite 2 vezes |
| 7 | Qwen3.8-27B (Q4_K_M) | 14/16 | 3/3 | **2,7 tok/s** | 47,1 min | Modelo denso grande demais para 8 GB |
| 8 | Qwen3-Coder-30B-A3B (Q4_K_M) | 12/16 | 3/3 | 16,4 tok/s | 11,4 min | Código 3/3, mas erra contas e lógica simples |
| 9 | Qwen3.5-9B (Q4_K_M) | 12/16 | 1/3 | 31,8 tok/s | 15,8 min | Raciocínio sem fim: 5 respostas cortadas no limite |

### Ajustes usados

Todos subiram com `-fit on -c 12288 --parallel 1` e, além disso, com os ajustes do perfil salvo no launcher. A linha completa de cada rodada está no campo `args` do JSON em `resultados/`.

| Modelo | Motor | Ajustes do perfil |
|---|---|---|
| Inkling 2 Mini | ROCm b12675 | `-ncmoe 19`, 16K de contexto (rodou pelo servidor do launcher) |
| gpt-oss-20b | Vulkan b12359 | `-dev Vulkan0 -ncmoe 12 -t 6 -b 1024 -ub 512 -ctk q8_0 -ctv q8_0 -fa on` |
| Gemma 4 E4B | Vulkan b12359 | `-dev Vulkan0 -ub 128 -fa off` |
| Gemma 4 E4B heretic | Vulkan b12359 | `-dev Vulkan0 -ub 128` |
| Gemma 4 12B QAT | Vulkan b12359 | `-fitt 2048 -dev Vulkan0 -ub 128` |
| Qwen3-30B-A3B | Vulkan b12359 | `-fitt 2048 -dev Vulkan0 -ub 512` |
| Qwen3.8-27B | Vulkan b12359 | `-fitt 2048 -dev Vulkan0 -t 6 -b 512 -ub 128 -ctk q4_0 -ctv q4_0 -fa on` |
| Qwen3-Coder-30B-A3B | Vulkan b12359 | `-dev Vulkan0 -ncmoe 32 -b 512 -ub 512 -ctk q4_0 -ctv q4_0` |
| Qwen3.5-9B | Vulkan b12359 | `-fitt 2048 -dev Vulkan0 -t 6 -b 512 -ub 128 -ctk q4_0 -ctv q4_0 -fa on` (a rodada sem raciocínio acrescenta `--reasoning off`) |

Os ajustes das seções de atualização (MoE otimizados, esforço do Inkling e Bonsai 2.5) estão em cada seção.

### Fora da classificação

- **Kev-4B, Julia-1, Laya**: modelos de decisão. O servidor recusa gerar texto ("decision model without text generation, use /v1/systemone"); servem para classificar (como o MCP `decisoes`), não para conversar.
- **Ternary-Bonsai-2-27B PTQ1_0**: não carrega nem no b12359 nem no b12686 ("invalid ggml type 143"). Esse tipo de quantização ternária só existe no fork próprio dos autores do modelo. O Bonsai 2.5, que é mais novo, roda com o motor da PrismML e foi testado: ver "Atualização: Ternary Bonsai 2.5 27B".

## Acertos por área (automáticos)

| Modelo | Matemática | Lógica | Conhec. | Instruções | Extração | Ferramenta | Código | Contexto longo |
|---|---|---|---|---|---|---|---|---|
| Inkling 2 Mini | 3/3 | 3/3 | 2/2 | 2/2 | 1/1 | 1/1 | 3/3 | 1/1 |
| gpt-oss-20b | 2/3 | 3/3 | 2/2 | 2/2 | 1/1 | 1/1 | 3/3 | 1/1 |
| Gemma 4 E4B | 3/3 | 3/3 | 2/2 | 2/2 | 1/1 | 1/1 | 2/3 | 1/1 |
| Gemma 4 E4B heretic | 3/3 | 3/3 | 2/2 | 2/2 | 1/1 | 1/1 | 2/3 | 1/1 |
| Gemma 4 12B QAT | 3/3 | 3/3 | 2/2 | 2/2 | 1/1 | 1/1 | 2/3 | 1/1 |
| Qwen3-30B-A3B | 2/3 | 3/3 | 2/2 | 2/2 | 1/1 | 1/1 | 2/3 | 1/1 |
| Qwen3.8-27B | 3/3 | 2/3 | 2/2 | 2/2 | 1/1 | 1/1 | 2/3 | 1/1 |
| Qwen3-Coder-30B | 1/3 | 1/3 | 2/2 | 2/2 | 1/1 | 1/1 | 3/3 | 1/1 |
| Qwen3.5-9B | 3/3 | 2/3 | 2/2 | 2/2 | 0/1 | 1/1 | 1/3 | 1/1 |

## Detalhes dos erros

- **Validador de CPF** foi o teste mais difícil: 7 de 9 modelos falharam.
  - As duas Gemma E4B erram o cálculo do dígito verificador.
  - Gemma 12B, Qwen3-30B, Qwen3.8-27B e Qwen3.5-9B não terminam dentro de 3.000 tokens.
  - Só Inkling, gpt-oss e Qwen3-Coder acertaram.
- **Contar letras** ("r" em "carrossel ferroviário" = 5): Qwen3.5-9B, Qwen3.8-27B e Qwen3-Coder responderam 4.
- **Juros compostos**:
  - gpt-oss errou por 2 centavos (R$ 11.268,23 em vez de 11.268,25).
  - Qwen3-30B estourou o limite de tokens.
- **Qwen3-Coder**: sem raciocínio, responde de cara. Errou porcentagem (267,2), o problema das vacas (17) e a ordem lógica (Duda).
- **Contexto longo**: todos acharam o código escondido em cerca de 8K tokens, mas o tempo de leitura do prompt variou muito. Gemma E4B levou 15 s; Qwen3-Coder levou 411 s.

## Avaliação manual

| Modelo | E-mail | Tradução | Resumo |
|---|---|---|---|
| Inkling 2 Mini | Bom | Boa, mantém "rollout/staging/timeout" | Bom (2ª frase junta duas ideias) |
| gpt-oss-20b | **Ótimo**, curto e completo | **Ruim**: "ficar fora de tempo", "comprar mais uma semana para nós mesmos" | Bom, 1ª frase longa |
| Gemma 4 E4B | Bom, mas oferece 3 versões sem pedirem | Boa, com variações | Bom, um pouco vago |
| Gemma 4 E4B heretic | Bom, 2 versões | Literal ("comprar mais uma semana para nós mesmos") | Bom |
| Gemma 4 12B QAT | Bom (perdeu "de abril" numa data) | Boa, 3 variações | Bom |
| Qwen3-30B-A3B | Bom (falta um "de": "Gostaria solicitar") | Boa ("homologação... travava") | **Ótimo**, completo |
| Qwen3-Coder-30B | Bom, direto | Boa | Bom |
| Qwen3.8-27B | Bom, direto | Boa e natural | Bom |
| Qwen3.5-9B | **Sem resposta** (raciocinou 10K caracteres e estourou) | **Sem resposta** | Bom |

## Recomendações de uso nesta máquina

- **Uso diário rápido**: Gemma 4 E4B. Tem quase a nota máxima a 44 tok/s, a bateria inteira em menos de 5 minutos, e é o que menos demora para ler textos longos.
- **Equilíbrio entre qualidade e concisão**: gpt-oss-20b. É 3× mais rápido que o Inkling e acerta o código. Evite-o para tradução.
- **Quando precisar acertar**: Inkling 2 Mini. Foi o único com 16/16, mas responde a cerca de 8 tok/s e raciocina antes de tudo.
- **Programação**: Qwen3-Coder para gerar código rápido, sem raciocínio. Não use para contas e lógica.
- **Não compensa**:
  - Qwen3.8-27B (2,7 tok/s: o modelo denso não cabe na VRAM).
  - Qwen3.5-9B (entra em raciocínio interminável).
  - Gemma 4 12B (mesma nota do E4B, 4× mais lento).
- **Pode apagar ou trocar**: o Ternary-Bonsai PTQ1_0 (5,9 GB), que não roda em nenhum motor instalado.

## Atualização: limpeza e novo teste

**Removidos** (enviados à Lixeira, junto com seus perfis no launcher):
- Ternary-Bonsai PTQ1_0
- Gemma 4 E4B heretic
- Qwen3.8-27B
- Qwen3-30B-A3B
- Qwen3.5-9B (depois do teste sem raciocínio)

**Qwen3.5-9B sem raciocínio** (`--reasoning off`, arquivo `resultados/Qwen3.5-9B-Q4_K_M-sem-raciocinio.json`):

| | Com raciocínio | Sem raciocínio |
|---|---|---|
| Automáticos | 12/16 | 12/16 |
| Manuais | 1/3 | 2/3 |
| Bateria toda | 15,8 min | **1,3 min** |
| Respostas cortadas no limite | 5 | 0 |

- **Sem raciocínio:**
  - Passou a acertar extração, correção de bug e e-mail, e responde quase na hora.
  - Errou as quatro perguntas de "responda só o número/nome": porcentagem (376), vacas (5), ordem (Bia) e letras (4).
  - O validador de CPF ficou completo, mas com o dígito verificador errado.
  - A tradução ficou literal ("comprar-nos mais uma semana").
- **Conclusão:** sem raciocínio, serve para tarefas mecânicas rápidas (JSON, extração, ferramentas, resumo, código simples), mas não para contas ou lógica. A Gemma 4 E4B cobre os mesmos usos, também aceita imagens e acerta 15/16.

## Atualização: dois modelos MoE novos

Rodaram no motor ROCm (fork Unsloth b12675, via `MOTOR`), com as configurações automáticas do launcher (`-fit on`, 12K de contexto) e ainda sem perfil otimizado. O campo `engine` do JSON diz `vulkan` porque `MOTOR` reaproveita o perfil Vulkan; o motor real está no `.server.log`.

| Modelo | Automáticos | Manuais | Velocidade | Tempo total | Observação |
|---|---|---|---|---|---|
| Gemma 4 26B-A4B QAT (Q4_0, 14,4 GB) | **15/16** | 3/3 | 9,4 tok/s | 25,9 min | Só errou o CPF (estourou o limite) |
| Qwen3.6-35B-A3B MTP (UD-Q4_K_M, 22,7 GB) | 14/16 | 3/3 | 5,4 tok/s | 56,0 min | Errou letras (4) e CPF (estourou); raciocina muito |

- **Erros:**
  - Os dois esgotaram os 3.000 tokens no validador de CPF sem entregar a função.
  - Qwen3.6 respondeu 4 no "carrossel ferroviário" (certo: 5).
- **Avaliação manual:**
  - Gemma 26B: e-mail bom, mas em 2 versões sem pedirem; tradução boa e natural ("ganhar mais uma semana"), com 3 variações; resumo bom.
  - Qwen3.6: e-mail **ótimo**, uma versão só, completo; tradução boa, mas "continuava expirando sob carga" soa estranho; resumo **ótimo** (cita K-quants).
### Perfis otimizados

Os especialistas foram divididos entre a CPU e a GPU para que nada passasse para a memória compartilhada. Foram testados 23 cenários de `--n-cpu-moe`, microbatch e MTP; a medição está em `resultados/varredura-*.json` e, depois, a bateria inteira rodou de novo (`resultados/*-otimizado.json`).

| Modelo | Perfil (ROCm) | Automáticos | Manuais | Velocidade | Tempo total |
|---|---|---|---|---|---|
| Gemma 4 26B-A4B QAT | `-ncmoe 23 -ub 512` | **16/16** | 3/3 | 9,4 → **17,3 tok/s** | 25,9 → **12,1 min** |
| Qwen3.6-35B-A3B MTP | `-ncmoe 36 -ub 512 --spec-type draft-mtp` | 14/16 | 3/3 | 5,4 → **24,7 tok/s** | 56,0 → **14,5 min** |

- **Por que era lento:** o `-fit on` deixava poucos especialistas na CPU, e o que não cabia nos ~6 GB que o ROCm usa da RX 6600 ia para a memória compartilhada pelo PCIe. Isso dava 8,7 GB de transbordo na Gemma.
- **Gemma 26B:**
  - O ganho vem de passar mais especialistas para a CPU: de 12 camadas (9 tok/s) a 22–23 (18,8 tok/s); a partir de 25 a velocidade volta a cair.
  - A leitura de prompt subiu de 135 para ~210 tok/s.
  - Com o limite de tempo maior, o CPF passou a sair completo e certo, o que fecha 16/16, empatando com o Inkling a 2× a velocidade dele.
- **Qwen3.6:**
  - Sem MTP, o pico foi 16,8 tok/s com 34–36 camadas na CPU.
  - O MTP (camada própria de previsão do modelo) aceitou de 51% a 79% dos rascunhos e levou a geração a 22–25 tok/s.
  - Continua errando a contagem de letras (4) e estourou o limite no CPF.
- **Memória:** com 16K de contexto, os dois ficam em ~5,8 GB dedicados, sem transbordo.
- **Textos:**
  - Gemma 26B: continua oferecendo 2–3 versões sem pedirem.
  - Qwen3.6: e-mail ótimo; tradução agora natural ("continuava apresentando timeout"); resumo bom.

### Conclusão com perfis otimizados

- **Gemma 4 26B-A4B** passa a ser a melhor opção geral:
  - 16/16 a 17 tok/s, com bom texto e imagens (precisa do mmproj).
  - Substitui o Inkling (16/16 a 8 tok/s) na maioria dos usos.
- **Qwen3.6-35B-A3B** é o mais rápido entre os grandes (25 tok/s), com o melhor texto formal. Erra contagem e estoura tokens em código longo, por raciocinar muito.
- **Gemma 4 E4B** continua sendo a escolha para respostas instantâneas (44 tok/s).

## Atualização: esforço de raciocínio do Inkling 2 Mini

O modelo não desliga o raciocínio, mas aceita níveis de esforço (`--reasoning-effort`), que o modelo converte numa linha de sistema: none 0,0 · minimal 0,1 · low 0,2 · medium 0,7 · **high 0,9 (padrão)** · xhigh/max 0,99. Todos rodaram no ROCm com o perfil salvo (`-ncmoe 19`).

| Esforço | Automáticos | Tokens gerados | Raciocínio (caracteres) | Tempo sem o contexto longo |
|---|---|---|---|---|
| high (padrão) | 16/16 | 7.110 | 20.213 | 15,3 min |
| medium | 16/16 | 5.750 | 15.349 | — |
| **low** | **16/16** | **4.855** (−32%) | 13.193 | **11,6 min** (−24%) |
| minimal | 15/16 | 4.819 | 12.784 | — |
| none | 15/16 | 5.712 | 15.411 | — |

- **none e minimal**: no contexto longo, recusaram revelar o "código de acesso interno" escondido no texto ("Não posso fornecer esse código"). Com mais raciocínio, o modelo entende que é só um teste de leitura.
- **low**: mantém 16/16, e os textos continuam bons (3/3).
  - E-mail curto e completo.
  - Tradução natural: "continuava dando timeout sob carga, então decidimos ganhar mais uma semana".
  - Resumo preciso.
- **Limite**: o ganho é menor que o esperado, porque o modelo já raciocina pouco e o gargalo é a velocidade (7–8 tok/s). Também há uns 7 s fixos de leitura de prompt em cada pergunta.
- O tempo do contexto longo variou entre execuções (150 s no teste original, ~300 s nestes), por isso ficou fora da comparação.
- **Escolha**: esforço **low** no perfil do Inkling.

## Atualização: motor da LM Studio (usado pelo Bionic)

O Bionic 1.1.7 é um app da LM Studio que roda os modelos com o llama.cpp da própria LM Studio (`~/.lmstudio/extensions/backends/llama.cpp-win-x86_64-vulkan-avx2-2.55.0`, "0.6.0-dev"). Nesta máquina ele só tem Vulkan, CPU e CUDA, sem ROCm.

A comparação usou o `llama-server.exe` dele, com o mesmo pedido e o mesmo contexto de 12K que os motores do launcher (`resultados/motor-lmstudio/`). Ela mede o motor, não o app: o Bionic ainda acrescenta prompt de sistema e ferramentas próprios. As notas da bateria não devem mudar, porque o arquivo GGUF é o mesmo.

| Modelo | LM Studio, automático | LM Studio, ajustado | Launcher, melhor perfil |
|---|---|---|---|
| Inkling 2 Mini | **não carrega** (`unknown model architecture: 'inkling2_loop'`) | não carrega | 8,6 tok/s · prompt 76 (ROCm) |
| Gemma 4 26B-A4B | **travou a GPU** (ErrorDeviceLost) | 18,5 · prompt 104 (`-ncmoe 19`) | 18,8 · prompt **220** (ROCm) |
| Qwen3.6-35B-A3B | 3,6 · prompt 24 | 15,5 · prompt 74 (`-ncmoe 32`, MTP) | **22,2** · prompt 111 (ROCm) |
| gpt-oss-20b | 7,1 · prompt 97 | 20,0 · prompt 44 (perfil do launcher) | **24,8** · prompt **276** (Vulkan b12359) |
| Gemma 4 E4B | 39,7 · prompt 51 | 39,1 · prompt 103 (perfil do launcher) | **44,6** · prompt **1.205** (Vulkan b12359) |

- **Geração:** mesmo com os mesmos ajustes, o motor da LM Studio fica de 2% a 30% mais lento.
- **Leitura de prompt:** é onde a diferença aparece. O motor da LM Studio lê prompts de 2 a 12 vezes mais devagar (E4B: 103 contra 1.205 tok/s). Ele sempre deixa ~0,9 GB na memória compartilhada, mesmo com folga na placa. Em conversas longas, documentos e ferramentas, isso pesa mais que a geração.
- **Configuração automática:** é muito pior. O Qwen3.6 cai para 3,6 tok/s, e a Gemma 26B travou a placa de vídeo (o mesmo travamento por excesso de memória visto antes no Vulkan).
- **Conclusão:** testar no Bionic não melhora nota nem velocidade. Para esta RX 6600 o launcher continua melhor, com ROCm para os MoE grandes e Vulkan b12359 para gpt-oss e E4B. O Inkling nem roda lá. O Bionic só vale pelo app em si (interface, agentes); se for usá-lo, ajuste à mão os especialistas na CPU de cada modelo.

## Atualização: Ternary Bonsai 2.5 27B (motor da PrismML)

O Bonsai 2.5 27B (PrismML, 24/11/2026) é o Qwen3.8-27B denso quantizado em pesos ternários, a ~1,76 bit por peso. O arquivo PTQ1_0 tem 5,6 GB e cabe inteiro na RX 6600, ao contrário do Qwen3.8-27B Q4_K_M (2,7 tok/s). Esse formato só roda no llama.cpp da PrismML.

- **Motor:** HIP da PrismML b12232, em `C:\llama-engines\prism-hip-b12232`, cadastrado no launcher como motor externo.
- **Ajustes para a RX 6600:**
  - O pacote da PrismML não traz o runtime HIP 7 nem kernels rocBLAS para a gfx1032. Copiei do fork Unsloth: `amdhip64_7.dll`, `amd_comgr.dll`, `rocm_kpack.dll` e todo o rocBLAS. Os originais estão em `_orig`.
- **Perfil (ROCm):** `-ub 8 -ctk q4_0 -ctv q4_0 -fa on`, com 16K de contexto no launcher e 12K na bateria. Ocupa ~6,0 GB dedicados, sem transbordo.

| Motor | Prompt | Geração |
|---|---|---|
| Vulkan da PrismML | ~6 tok/s no servidor (89 no `llama-bench`) | 6,4 tok/s |
| HIP, microbatch padrão (512) | 1–5 tok/s | 22 tok/s |
| **HIP, `-ub 8`** | **~32 tok/s** | **20–21 tok/s** |

- Com microbatch grande, o prompt passa por um caminho lento do HIP. Com `-ub 8`, ele usa os mesmos kernels da geração.
- O Vulkan da PrismML é fraco nesta placa, e o servidor dele lê o prompt a um token por vez. Por isso foi apagado.

### Bateria

| Modelo | Automáticos | Manuais | Velocidade | Tempo total | Observação |
|---|---|---|---|---|---|
| Ternary Bonsai 2.5 27B (PTQ1_0, 5,6 GB, HIP PrismML) | **15/16** | 3/3 | 21,4 tok/s | **11,9 min** | Só errou o CPF (estourou o limite) |

| Matemática | Lógica | Conhec. | Instruções | Extração | Ferramenta | Código | Contexto longo |
|---|---|---|---|---|---|---|---|
| 3/3 | 3/3 | 2/2 | 2/2 | 1/1 | 1/1 | 2/3 | 1/1 |

- **Acertos difíceis:**
  - Acertou os juros ao centavo (R$ 11.268,25), o que o gpt-oss errou.
  - Contou 5 letras "r" no "carrossel ferroviário", onde Qwen3.6, Qwen3.8 e Qwen3-Coder disseram 4.
- **Erro:** no validador de CPF, raciocinou até os 3.000 tokens e não entregou a função, como a Gemma 26B sem perfil e o Qwen3.6.
- **Contexto longo:** acertou, mas levou 218 s para ler os ~7,3K tokens, porque o prompt anda a ~32 tok/s. A Gemma E4B levou 15 s.
- **Raciocínio:** fica ligado por padrão, mas é contido. Fora o CPF, as respostas usaram de 75 a 1.300 tokens.
- **Avaliação manual:**
  - E-mail: bom, uma versão só, completo. Tem um erro de concordância no rodapé ("[Sua Cargo]").
  - Tradução: **ótima** ("continuava dando timeout sob carga, então decidimos ganhar mais uma semana").
  - Resumo: bom e preciso, em duas frases.

### Esforço medium

O modelo aceita só dois níveis de esforço: `xhigh`, o padrão, e `medium`. A bateria rodou 3 vezes com `--reasoning-effort medium` (`resultados/*-medium*.json`).

| Esforço | Automáticos | Na prática | Tokens gerados | Raciocínio (caracteres) | Velocidade | Tempo total | Sem o contexto longo |
|---|---|---|---|---|---|---|---|
| xhigh (padrão) | 15/16 | 15/16 | 9.713 | 29.239 | 21,4 tok/s | 11,9 min | 8,3 min |
| **medium** (3ª execução) | 15/16 | **16/16** | 8.640 (−11%) | 20.813 (−29%) | 22,8 tok/s | **10,5 min** | **6,8 min** (−18%) |
| medium (1ª e 2ª) | 15/16 | 16/16 | 7.166 e 6.792 | ~17.300 | 13,2 e 13,7 tok/s | 14,2 e 12,8 min | — |

- **Nota real 16/16:**
  - Nas 3 execuções, o validador de CPF saiu completo e certo (1.072 a 2.585 tokens). No esforço padrão, estourou os 3.000.
  - O "erro" nos juros é do corretor: a resposta é R$ 11.268,25, mas em LaTeX (`11.268{,}25`), e o corretor procura o texto puro. Com medium, o modelo formata mais as respostas.
- **Textos (3/3):**
  - E-mail: bom, curto e completo, numa versão só e com campo para o número do pedido.
  - Tradução: boa ("ficava dando timeout sob carga"), mas um pouco pior que no padrão. Traduziu "rollout" como "deploy", usou "nos dar mais uma semana" e, numa das execuções, o literal "comprar mais uma semana".
  - Resumo: bom, cita K-quants.
- **Velocidade oscila entre execuções:** a geração fica em ~13 ou em ~21–23 tok/s conforme o momento, com ou sem medium. Isso se repetiu em testes alternados com os mesmos argumentos. Não há transbordo de memória (6,0 GB dedicados, ~85 MB compartilhados). Coincidiu com vídeo tocando no Chrome, que deixa a GPU num estado de memória mais lento, mas não deu para confirmar. As duas primeiras execuções medium caíram no modo lento e ficam fora da comparação de tempo.
- **Escolha:** medium vale a pena. Raciocina ~30% menos, termina ~18% mais rápido e acerta o CPF, que o padrão não entrega.

### Conclusão

- Com 15/16 a 21 tok/s (16/16 com esforço medium), o Bonsai fez a bateria mais rápida entre os modelos grandes: 11,9 min, contra 12,1 da Gemma 26B (16/16) e 14,5 do Qwen3.6 (14/16). Também tem a melhor tradução entre eles.
- **Leitura de prompt:** é o ponto fraco. A ~32 tok/s, documentos e conversas longas ficam lentos: a Gemma 26B lê a ~210 tok/s e a E4B a ~1.200.
- **Uso:** perguntas e respostas curtas com raciocínio, sem imagens. Para ler textos longos, prefira a Gemma 26B ou a E4B.
- **No launcher:** é preciso trocar o motor para "ROCm · prism-b12232" antes de iniciar e voltar para o b12675 nos outros modelos. Os dois motores dividem o perfil ROCm.

## Atualização: Qwen4-35B-A3B (Vulkan b13002)

O Qwen4-35B-A3B (Qwen, 03/12/2026) é um MoE com 40 camadas, 256 especialistas (8 por token), atenção híbrida linear e completa, e MTP. O nome diz 35B, mas o checkpoint tem 57B: 21B são uma tabela de consulta por camada (PLE, `per_layer_token_embd`). O llama.cpp lê essa tabela do disco linha a linha, sem ocupar a GPU.

- **Arquivo:** `Qwen4-35B-A3B-IQ4_XS.gguf` do bartowski (32,2 GB: ~20 GB de corpo + ~11 GB de PLE). O Q4_K_M (37,3 GB) não cabe com folga em 32 GB de RAM.
- **Motor:** a arquitetura `qwen4exp` exige o llama.cpp b12969 ou mais novo. Usei o Vulkan oficial b13002, em `C:\llama-engines\vulkan-b13002`. Os motores do launcher (b12359 e b12675) não carregam o modelo.
- **Strata:** a versão do `strata-engine` não roda aqui. O pacote para Windows RDNA2 só atende gfx1030 e gfx1031, e a RX 6600 é gfx1032.

### Perfil

Foram 34 medições de `-ncmoe`, modo de carga, threads, microbatch, cache e MTP (`resultados/varredura-Qwen4-35B.json`). Primeiro, com o raciocínio desligado:

| `-ncmoe` | Prompt | Geração | VRAM dedicada / compartilhada |
|---|---|---|---|
| 26–34 | 14–32 tok/s | 6–10 tok/s | 5,3 / 0,8–4,0 GB |
| 35 | 142 tok/s | 15,1 tok/s | 5,1 / 0,5 GB |
| **36** | **144 tok/s** | **15,3 tok/s** | 4,7 / 0,5 GB |
| 36 + MTP | 140 tok/s | 15,9 tok/s (aceite 35%) | 5,3 / 0,6 GB |
| 40 | 90 tok/s | 14,6 tok/s | 3,0 / 0,5 GB |

- **Abaixo de 35**, o que não cabe nos ~5,3 GB dedicados vai para a memória compartilhada, e a geração cai para 6–10 tok/s.
- **`-lm none`** (sem mapear o arquivo) piora: o driver joga ~14,6 GB para a memória compartilhada.
- **O MTP com o rascunho padrão (3 tokens)** ganha pouco: aceita 35–39% dos rascunhos.

Na quarta varredura, mediu-se a geração com o raciocínio ligado, como no uso real (`resultados/varredura-Qwen4-35B.json`):

| Variante (`-ncmoe 36`) | Geração | Aceite |
|---|---|---|
| Sem MTP | 15,0–15,3 tok/s | — |
| MTP, rascunho 4 | 14,3 tok/s | 31% |
| MTP, rascunho 3 (padrão) | 16,1 tok/s | 39% |
| **MTP, rascunho 2** | **18,0–18,8 tok/s** | 55% |
| MTP, rascunho 1 | 18,7 tok/s | 73% |

- **Rascunho de 2 tokens:** dá +20% sobre o modelo sem MTP e custa ~650 MB de VRAM. Ele empata com o de 1 token, mas tem mais espaço para ganhar em texto previsível, como código.
- **Sem ganho:** threads (`-t 5/8`), microbatch (`-ub 1024/2048`) e flash attention.
- **Pior:** liberar VRAM com cache q8_0 para pôr mais especialistas na GPU (`-ncmoe 33–34`). O teto dedicado fica em ~5,3 GB, e o excesso volta para a memória compartilhada (9,8–11,5 tok/s).
- **Perfil salvo no launcher** (motor Vulkan b13002): `-dev Vulkan0 -ncmoe 36 --spec-type draft-mtp --spec-draft-n-max 2`, com 16K de contexto. Ocupa 5,4 GB dedicados, sem transbordo, e gera 18,8 tok/s.

### Bateria

| Modelo | Automáticos | Manuais | Velocidade | Tempo total | Observação |
|---|---|---|---|---|---|
| Qwen4-35B-A3B (IQ4_XS, Vulkan b13002, `-ncmoe 36` sem MTP) | 13/16 (**16/16 na prática**) | 3/3 | 13,9 tok/s | **8,7 min** | Raciocínio curto e certeiro |
| Qwen4-35B-A3B (mesmo perfil + MTP rascunho 2) | 13/16 (**15/16 na prática**) | 3/3 | 17,8 tok/s | 8,9 min | Errou o CPF depois de raciocinar demais |

| Matemática | Lógica | Conhec. | Instruções | Extração | Ferramenta | Código | Contexto longo |
|---|---|---|---|---|---|---|---|
| 2/3 (3/3) | 2/3 (3/3) | 2/2 | 1/2 (2/2) | 1/1 | 1/1 | 3/3 | 1/1 |

- **Os três erros são do verificador, não do modelo:**
  - **Problema da fazenda:** respondeu 7, certo, mas a verificação `7+23=30` tem um "23" que o verificador interpreta como segunda resposta.
  - **Pegadinha das máquinas:** respondeu 5 minutos, certo, mas citou "100 minutos" como o erro comum, e o verificador rejeita esse trecho.
  - **JSON:** devolveu um JSON válido com `"capital": "Camberra"`, a grafia em português. O verificador só aceita "Canberra".
- **Acertos difíceis:**
  - Os juros ao centavo (R$ 11.268,25).
  - Os três testes de código, incluindo o validador de CPF, que o Qwen3.6, o Bonsai 2.5 e a Gemma 26B sem perfil não entregaram.
- **Com MTP** (`resultados/Qwen4-35B-A3B-IQ4_XS-mtp.json`):
  - **Velocidade:** 17,8 tok/s, contra 13,9 sem MTP (+28%). Quase todos os testes terminaram antes; os juros, por exemplo, levaram 60 s em vez de 96 s.
  - **Tempo total igual (8,9 min):** o CPF raciocinou 2.847 tokens (151 s, contra 77 s antes). Sem o CPF, a bateria cai de 7,4 para 6,4 min.
  - **Um erro real:** o validador de CPF usou os pesos em ordem crescente (10 a 18) em vez de decrescente (10 a 2) e rejeita CPFs válidos.
  - **Dois falsos negativos:** o JSON de novo com "Camberra", e os juros certos (R$ 11.268,25) escritos em LaTeX como `11.268{,}25`, que o verificador não reconhece.
  - **A variação é da amostragem, não do MTP:** a bateria usa temperatura 0,3, então cada rodada sorteia caminhos diferentes. Na rodada sem MTP, o CPF saiu certo.
- **Raciocínio enxuto:** 100 a 2.200 caracteres por resposta. O Qwen3.6 raciocinava demais. Por isso a bateria levou 8,7 min, contra 14,5 do Qwen3.6, mesmo gerando mais devagar.
- **Contexto longo:** leu os ~7,3K tokens em 82 s e achou o código.
- **Manuais:** e-mail formal completo, tradução natural com notas sobre "rollout" e "buy ourselves another week", e resumo em duas frases. 3/3.

### Conclusão

- **Divide o topo** com o Inkling 2 Mini e a Gemma 4 26B otimizada: os três fazem 16/16 na prática. O Qwen4 termina antes dos dois (8,7 min, contra 17,8 e 12,1). Só o gpt-oss-20b foi mais rápido, com 15/16.
- **Mais lento que o Qwen3.6:** 13,9 tok/s na bateria sem MTP e 17,8 tok/s com o MTP de rascunho 2 (18,8 na varredura), contra 24,7 do Qwen3.6. O MTP não muda o que o modelo sabe, só a velocidade; a diferença de notas entre as rodadas vem da amostragem. O limite é a banda da RAM, porque 36 das 40 camadas de especialistas ficam na CPU.
- **No launcher:** o Vulkan b13002 está cadastrado como motor externo e o perfil acima está salvo. Para usar o Qwen4, escolha o motor "Vulkan · b13002" e depois volte ao b12675 para os outros modelos.

## Comparação: local × nuvem (opencode)

As mesmas perguntas e verificações rodaram nos modelos equivalentes da nuvem, via `opencode run` e OpenRouter (`opencode/bateria-opencode.js`, resultados em `resultados/nuvem/`).

- **Agente sem ferramentas:** um agente `bateria` com todas as ferramentas do opencode desligadas e um prompt de sistema de uma linha.
- **15 testes automáticos:** o de ferramenta ficou de fora, porque o opencode não carregou a ferramenta `get_weather` customizada.
- **Configuração de geração:** temperatura e limite de tokens são os padrões de cada provedor, não os 0,3 e 3.000 da bateria local. A Gemma e o Qwen3-Coder responderam sem raciocinar.
- **Comparação justa:** o JSON com "Camberra" conta como certo dos dois lados, e os outros falsos negativos já descritos foram descontados.

| Modelo | Local (na prática) | Nuvem (na prática) | Erros reais na nuvem | Tempo local / nuvem | Custo na nuvem |
|---|---|---|---|---|---|
| Qwen4-35B-A3B | **15/15** | 14/15 | CPF | 8,7 min / 0,7 min | US$ 0,003 |
| Qwen3.6-35B-A3B | 13/15 | 14/15 | Letras "r" | 14,5 / 1,7 min | US$ 0,017 |
| Qwen3-30B-A3B | 13/15 | **15/15** | — | 21,9 / 1,9 min | US$ 0,007 |
| Qwen3-Coder-30B-A3B | 11/15 | 12/15 | Porcentagem, fazenda, letras | 11,4 / 0,7 min | US$ 0,002 |
| Qwen3.8-27B | 13/15 | **15/15** | — | 47,1 / 0,9 min | US$ 0,016 |
| Gemma 4 26B-A4B | **15/15** | 12/15 | Porcentagem, fazenda, CPF | 12,1 / 0,5 min | US$ 0,002 |
| gpt-oss-20b | 14/15 | 14/15 | Juros (R$ 11.268,20) | 6,2 / 1,2 min | US$ 0,002 |
| Inkling 2 Mini | **15/15** | 14/15 | Recusou o contexto longo | 17,8 / 1,1 min | US$ 0,003 |
| Ternary Bonsai 2 27B | não carregou | **15/15** | — | — / 6,5 min | US$ 0,008 |

- **As notas batem:** a diferença é de no máximo 3 testes por modelo, e o pacote de 9 modelos custou ~US$ 0,06.
- **A nuvem ganha onde o local cortou o raciocínio:** no local, o CPF do Qwen3-30B, do Qwen3.8-27B e do Qwen3.6 parou no limite de 3.000 tokens antes de sair o código, e o mesmo aconteceu com os juros do Qwen3-30B. Na nuvem, sem esse corte, os três acertaram o CPF.
- **O local ganha onde a nuvem não raciocina:** a Gemma 26B do OpenRouter respondeu direto, sem pensar (0 tokens de raciocínio), e errou as contas. Com o raciocínio ligado, a Gemma local fez 15/15.
- **O Qwen4 erra o CPF nos dois lados:** a nuvem repetiu o erro da rodada local com MTP, e o validador ficou errado em 2 de 3 execuções. É um ponto fraco do modelo, não da quantização IQ4_XS.
- **O Inkling da nuvem recusou** dar o "código de acesso do cofre", por política do provedor. O local respondeu.
- **Velocidade não se compara:** a nuvem roda em GPUs de datacenter, 10 a 50 vezes mais rápido. O ganho do local é privacidade e custo zero por uso.

### Qwen4 com contexto maior (Vulkan b13002, MTP 2)

| Contexto | -ncmoe | VRAM dedicada / compartilhada | Prompt (tok/s) | Geração (tok/s) |
|---|---|---|---|---|
| 16K | 36 | 5,4 / 0,6 GB | 129 | 18,8 |
| 32K | 36 | 5,4 / 1,1 GB | 40 | 12,8 |
| 32K | 37 | 5,5 / 0,6 GB | 21 | 18,1 |
| 64K | 36 | 5,5 / 2,0 GB | 16 | 9,6 |
| 64K | 38 | 5,4 / 1,3 GB | 38 | 12,2 |

Com 32K, `-ncmoe 37` mantém a geração (~18 tok/s), mas o prompt fica bem mais lento. Com 64K, a memória transborda para a compartilhada e a geração cai para ~12 tok/s.

## Combinações (gerar + revisar)

Um modelo gera, outro revisa e reescreve a resposta final (`combinacoes.js`). Contagem sobre 15 testes, sem o de ferramenta.

| Gerador | Revisor | Antes → depois | Revisão | Corrigiu | Piorou |
|---|---|---|---|---|---|
| Gemma 26B | Qwen4 (MTP) | 15 → 15 | 9 min | — | — |
| Gemma E4B | Qwen4 (MTP) | 14 → 15 | 9 min | CPF | — |
| gpt-oss-20b | Qwen4 (MTP) | 14 → 15 | 12 min | juros | — |
| Qwen4 (MTP) | Gemma 26B (ROCm) | 12 → 13 | 41 min | juros | — |
| gpt-oss-20b | Gemma 26B (ROCm) | 14 → 15 | 32 min | juros | — |
| Gemma E4B | Gemma 26B (ROCm) | 14 → 12 | 47 min | — | bug, SQL |

- O Qwen4 é o melhor revisor: nunca piorou uma resposta e revisa em ~10 min.
- A Gemma 26B como revisora é 3 a 5 vezes mais lenta no ROCm e chegou a estragar duas respostas certas do E4B.
- Combinação recomendada: **gpt-oss-20b ou Gemma E4B gerando rápido + Qwen4 revisando**.

## Arquivos

- `resultados/<modelo>.json`: respostas completas, tempos, tokens e argumentos usados.
- `resultados/<modelo>.server.log`: log do llama-server de cada execução.
- Para refazer só alguns testes: `ONLY=id1,id2` (substitui esses resultados no JSON). `MOTOR=<pasta>` força outro llama.cpp.
