# Desenho: modelos de nuvem do opencode como "motor" no launcher

Status: **opção A implementada na v0.18.0** (`src/cloud_bridge.ts`, cartão "Modelos de nuvem" na tela Llama, pedidos visíveis e canceláveis no Monitor). Limite fixo de 2 pedidos ao mesmo tempo; os outros esperam na fila (até 32). Vários clientes podem usar um ou mais modelos cada, sem misturar contexto. Não há envio do mesmo pedido para dois modelos. A integração com os papéis Revisor/Decisor ficou para depois. Opção B não implementada.

Teste real (5/12/2026): dois pedidos simultâneos a `openrouter/qwen/qwen4-35b-a3b`, um com streaming, ~7,7 s cada, US$ 0,00002 no total.

Pergunta original: integrar com o opencode ou chamar as APIs do jeito que o opencode chama?

## Resposta curta

Dá para fazer das duas formas, com o mesmo ponto de entrada no launcher: um **motor "nuvem"** que sobe um servidor local compatível com OpenAI em `127.0.0.1` (como o revisor e o decisor já fazem). Revisor, decisor, DepTriagem e qualquer cliente continuam falando `/v1/chat/completions`; só muda o que fica atrás dele.

| | A. Ponte pelo opencode (`opencode run`) | B. Chamada direta ao provedor (como o opencode faz) |
|---|---|---|
| Credenciais | Ficam no opencode; o launcher nunca as vê | O launcher precisa de uma chave própria (variável de ambiente ou cofre do sistema) |
| Latência | +1 a 3 s por pedido (processo novo, carga do opencode) | Igual à do provedor |
| Streaming | Só por partes do JSON (`text` chega em blocos); sem token a token | Nativo (SSE) |
| Parâmetros | Só os que o opencode expõe (modelo, agente); temperatura/max_tokens ficam no agente | Todos (temperatura, `max_tokens`, `response_format`, `logprobs` quando o provedor tem) |
| Ferramentas | Desligadas pelo agente `tools: {"*": false}` | Repassadas pelo cliente, se quiser |
| Custo | `step_finish.part.cost` informa | Header/uso do provedor |
| Manutenção | Depende do formato `--format json`, que muda entre versões | API estável (OpenRouter é OpenAI-compatível) |

Recomendação: **começar por A** (respeita "credenciais ficam no opencode", que é a restrição atual) e deixar **B como opção** para quem aceitar dar ao launcher uma chave própria do OpenRouter. As duas compartilham o mesmo proxy e a mesma tela.

## Como funciona a opção A

1. O launcher grava um `opencode.json` numa pasta própria em `userData/opencode-bridge/`, com um agente `launcher` igual ao da bateria (`tools: {"*": false}`, prompt de sistema vazio ou neutro).
2. Proxy HTTP em `127.0.0.1:<porta livre entre 8180 e 8189>`, que exige a chave do launcher (`Authorization: Bearer`) e recusa pedidos de navegador (`Origin`), com:
   - `GET /v1/models` → lista configurada pelo usuário (ex.: `openrouter/qwen/qwen4-35b-a3b`); modelos fora dela são recusados.
   - `POST /v1/chat/completions` → transforma `messages` num prompt único (sistema + histórico com rótulos `Usuário:`/`Assistente:`), roda `opencode run --archived --agent launcher --model <id> --format json` com o prompt pela entrada padrão, junta os eventos `text` e responde no formato OpenAI. Com `stream: true`, cada evento `text` vira um pedaço SSE.
   - `usage` vem de `step_finish.part.tokens`; o custo vai num campo extra `x_cost`.
3. Fila: no máximo 2 processos `opencode` ao mesmo tempo; os demais esperam. O launcher chama o `opencode.exe` que o `opencode.cmd` do npm aponta, sem shell, e encerra só a árvore daquele PID com `taskkill /T`. Cancelar o pedido (cliente fecha a conexão) mata só o processo daquele pedido — aparece e pode ser derrubado na tela Monitor.
4. Papéis: em Revisor e Decisor, o seletor "Motor" ganha "Nuvem via opencode". O decisor usa `/v1/systemone` com logprobs; pela ponte não há logprobs, então o decisor fica **só local** (a opção aparece desabilitada com o motivo). O revisor funciona.
5. A verificação de memória (admissão) pula motores de nuvem.

Limites conhecidos de A: ferramentas customizadas em `.opencode/tool(s)` não carregaram no opencode 2.4.5, então não há chamada de ferramenta pela ponte; o histórico vira texto (sem papéis nativos); cada pedido abre uma sessão arquivada no opencode.

## Como funciona a opção B

Mesmo proxy, mas o pedido segue para `https://openrouter.ai/api/v1/chat/completions` com `Authorization: Bearer $OPENROUTER_API_KEY` lida de uma variável de ambiente definida pelo usuário (o launcher não copia a chave do opencode). Repasse quase literal; streaming e logprobs passam a funcionar (o decisor poderia usar modelos que devolvem logprobs).

## Fora do escopo

- Ler, copiar ou migrar as chaves guardadas pelo opencode.
- Expor o proxy de nuvem na LAN (fica em 127.0.0.1; compartilhar uma chave paga pela rede é outra decisão).

## Próximos passos se aprovado

1. `src/cloud_bridge.ts` (tradução mensagens→prompt, leitura do JSON do opencode, resposta OpenAI/SSE) com testes usando um `opencode` falso.
2. Motor "Nuvem via opencode" no seletor de Revisor e na API de controle.
3. Opção B atrás de uma configuração explícita.
