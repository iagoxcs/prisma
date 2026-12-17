# hermes/

Código e configuração do Hermes (assistente do Prisma no Discord), versionados aqui e instalados na VPS. Fica fora do build do Next e do workflow de deploy (DV6).

## `plugin-prisma/`

Plugin nativo com as ferramentas do Prisma. Cada uma chama o `ai-gateway` (Supabase Edge Function).

- **Onde funciona (DP6, plugin 0.10.0):** na DM com o bot e nos canais e tópicos do Discord em que ele é chamado (@prisma), com os dados que o autor pode ver (RLS). Num canal, a resposta, as prévias e os arquivos gerados ficam visíveis a quem lê o canal; só o ✅ ou o "sim" do autor do pedido confirmam uma prévia (reação ou "sim" de outra pessoa não contam, e a menção `@prisma sim` vale). A transcrição de áudio continua só na DM. Se o Hermes não informar o canal da sessão, a prévia vai para a DM do autor.
- **Leitura:** `prisma_listar_projetos`, `prisma_listar_tarefas`, `prisma_ver_tarefa`, `prisma_buscar_contexto` e `prisma_buscar_conhecimento` (metodologias, modelos e, desde a 0.10.1, conhecimento organizacional; P14). Desde a Onda 7, as tarefas trazem o nome do responsável (`assignee_name`) e o responsável no cliente (`client_owner`), e os projetos vêm com o rótulo "Projeto - Cliente" (`label`), que o bot usa sempre que cita um projeto.
- **Escrita com prévia (Etapa 5, revista em 13/11/2026):** `prisma_criar_tarefa`, `prisma_criar_tarefas_lote` (até 30 tarefas de qualquer lista, como texto colado, planilha, arquivo ou a seção "Saídas e Responsáveis" de uma ata, numa única prévia e um único ✅; se o LLM ainda assim propuser tarefas uma a uma, o plugin junta as propostas de criação abertas do mesmo usuário no mesmo projeto (janela de 5 minutos, até 30 tarefas) numa prévia única e apaga as anteriores da conversa; o responsável vem de `prisma_listar_membros`), `prisma_atualizar_tarefa`, `prisma_comentar_tarefa` (sempre interno), `prisma_registrar_contexto`, `prisma_registrar_transcricao`, `prisma_registrar_arquivo` e `prisma_anexar_arquivo` só propõem. O plugin posta na conversa do pedido (DM ou canal) uma **prévia** com tudo o que será gravado, com as reações ✅ e ❌. O usuário confirma clicando em ✅: como reação no Discord não chega ao Hermes como mensagem, o plugin observa a prévia (uma leitura a cada 2 s, até decidir ou expirar) e grava sozinho, com a sessão dele, editando a prévia com o resultado. Também dá para responder "sim"; aí `prisma_confirmar_acao` confere a resposta na API REST do Discord (`DISCORD_BOT_TOKEN`) antes de gravar. ❌ ou "não" cancela (`prisma_cancelar_acao`). O segredo da proposta fica só na memória do plugin (nunca vai ao LLM), a prévia vale 10 minutos e é de uso único. As prévias abertas sobrevivem a um reinício do container (O3): o plugin informa ao gateway onde postou cada uma (`preview_posted`) e, ao iniciar, o processo `gateway run` pede as abertas (`resume_previews`, com um segredo novo) e volta a observá-las; a linha "prisma: prévias retomadas: N" aparece no log. A exceção são as prévias de anexo: o arquivo local não sobrevive, então elas expiram e o usuário reenvia. Não há exclusão.
- **Arquivos:** `prisma_ler_arquivo` (descrição com palavras-chave em português e inglês, porque o Hermes acha ferramentas por busca lexical) extrai o texto de TXT, MD, CSV, PDF, DOCX, XLSX, HTML e BPMN enviados na conversa (só do cache de documentos do Hermes, `/opt/data/cache/documents`). Desde a 0.12.0, também lê texto em UTF-16 (o Bloco de Notas e o Teams gravam assim; antes saía com um caractere nulo entre as letras), JSON, legendas e transcrições VTT/SRT (sem tempos, falas agrupadas por autor), PPTX (slides, tabelas e notas), ODT/ODS/ODP, RTF, EML (cabeçalho, corpo e anexos) e .zip (lista os arquivos e extrai o texto de cada um, inclusive .zip dentro de .zip, em memória, com limites contra bomba de compressão). .doc/.xls/.ppt antigos e RAR/7z voltam com o pedido para salvar no formato novo ou em .zip. Arquivo sem extensão é reconhecido pelo conteúdo. `prisma_gerar_arquivo` gera TXT, MD, HTML, DOCX, PDF, XLSX e BPMN 2.0 (com diagrama, uma raia por ator) e envia na conversa. Desde a 0.14.0, o BPMN segue o visual do padrão Ambiente: tarefas de 200x80 (o texto cabe na caixa), colunas com a largura do maior elemento, e o campo `nota` de cada elemento vira uma anotação de texto ligada à etapa por linha pontilhada (o detalhe do GAP, uma regra, um prazo), acima ou abaixo dela, em camadas quando colidiriam. As saídas de gateway usam lados diferentes (direita, tronco por baixo ou por cima) com o rótulo na entrada de cada ramo, e cada linha testa rotas alternativas até achar uma que não atravesse nenhuma caixa. A leitura de um .bpmn lista as anotações com a etapa de cada uma; desde a 0.14.1, junções e outras etapas sem nome aparecem como "Junção 1", "Início sem nome 1" (antes saía o ID interno). Desde a 0.11.0, o DOCX aceita `modelo: timbrado`: parte do modelo FOR-AMBT-06 (`plugin-prisma/assets/`, binário no `.gitattributes`) e troca só o corpo, mantendo logo no cabeçalho, barra de contatos no rodapé, A4 e margens; sem o parâmetro, sai o DOCX simples. Para mudar o timbre, troque o arquivo do modelo e reinstale o plugin. `prisma_anexar_arquivo` anexa um desses arquivos a uma tarefa (até 10 MB, com prévia). Código em `files.py`, só com bibliotecas que já vêm na imagem (pypdf, python-docx, openpyxl, reportlab, lxml, markdown).
- **Áudio (Etapa 6):** o plugin registra o provedor de transcrição `prisma_stt` (`stt.provider: prisma_stt` no `config.yaml`). Antes de enviar o áudio, confere que a conversa é DM e que o autor está vinculado (`whoami` no gateway); senão o áudio não sai da VPS. A mensagem de voz (ogg/opus) é convertida para mp3 com ffmpeg e transcrita pela API de transcrição da OpenAI (`gpt-4o-transcribe`, `language=pt`; DP5, plugin 0.9.0), com a chave em `PRISMA_STT_OPENAI_KEY` no `.env` do Docker. O modelo pode ser trocado por `PRISMA_STT_MODEL`. Até a 0.8.0 ia ao Gemini pelo router da Hostinger. A última transcrição de cada usuário fica 30 minutos em memória, e `prisma_registrar_transcricao` grava esse texto literal no contexto do projeto (tipo transcrição), também com código. Só mensagens de voz: arquivos de áudio anexados não são transcritos.
- **Telemetria de uso (O5, plugin 0.8.0):** o plugin conta os tokens (DP3; desde a DP4 o bot usa a API do Claude, e o modelo aparece como `claude-sonnet-5-5`). Os hooks do Hermes `post_api_request` e `post_auxiliary_call` entregam o modelo e o uso (entrada, saída, leitura e escrita de cache) de cada chamada do bot; a transcrição soma o uso da própria resposta. Os números ficam num buffer em memória por dia (Brasília), fonte e modelo e vão ao gateway (`record_usage`) a cada 10 minutos e ao encerrar, só no processo `gateway run`. Nenhum conteúdo de mensagem entra. Se o gateway falhar, os números voltam ao buffer (até 500 combinações e 7 dias); a linha "prisma: telemetria de uso não enviada (código)" aparece no log. Chamadas de outros processos (`hermes chat` na VPS) não são contadas.

- **Onda 11 (plugin 0.15.0, 01/12/2026):** correções do backlog do Agente Prisma.
  - Anexos: `prisma_ler_arquivo`, `prisma_registrar_arquivo` e `prisma_anexar_arquivo` aceitam o caminho em `caminho` ou `path`. O Hermes avisa o anexo em inglês ("It is saved at:") e o modelo às vezes mandava `path`, que o schema recusava sem chamar a ferramenta. Sem nenhum dos dois, a ferramenta responde como achar o caminho.
  - Ferramentas de ponte: a descrição de cada ferramenta e o `SOUL.md` dizem que `tool_search` e `tool_describe` nunca vão dentro de `tool_call` (o Hermes recusa).
  - Áudio: `prisma_ver_transcricao` devolve ao assistente o texto da última mensagem de voz (30 minutos), e `prisma_registrar_transcricao` mostra o texto que vai gravar. Antes o assistente gravava sem ver o conteúdo.
  - Responsável pelo nome: `prisma_buscar_pessoa` procura entre os internos ativos (gateway `search_users`), sem acento e por nome parcial. Com mais de um candidato ou nenhum, o assistente pergunta antes de gravar.
  - Tarefa pessoal: `prisma_criar_tarefa_pessoal` propõe uma tarefa em Minhas Tarefas de quem pediu (gateway `create_personal_task`), com a mesma prévia e o mesmo ✅.
  - Histórico do canal: `prisma_ler_canal` lê pela API REST do Discord as mensagens de pessoas do canal ou tópico em que o bot foi chamado, num período de até 7 dias (horário de Brasília), até 500 mensagens. Não lê outros canais nem a DM: nesses casos, o assistente pede para chamar @prisma no canal ou colar o texto. Usa a permissão de ver o histórico, que o bot já tem para a rotina diária. Desde a 0.15.1: chamado com @ num canal, o Hermes abre um tópico e a conversa segue nele; se o tópico foi criado pelo próprio bot (`owner_id` igual ao id do bot, conferido na API), a ferramenta lê o canal de origem do tópico, e num tópico aberto por uma pessoa lê o próprio tópico.

- **Arquivos como no Claude (P34, plugin 0.16.0, 01/12/2026):** `prisma_trabalhar_arquivo` delega à API do Claude, com a ferramenta de execução de código e as Agent Skills `docx`, `xlsx`, `pptx` e `pdf` da Anthropic (mais as skills próprias de `PRISMA_OFFICE_SKILLS`, ver `office-skills/` abaixo), o que `prisma_gerar_arquivo` não faz: criar `.pptx`, editar um arquivo enviado preservando o modelo, planilha com fórmula ou gráfico, conversões e leitura de formatos antigos. Código em `office.py`. Os anexos (até 10, do cache de documentos) sobem pela Files API e entram no contêiner como `container_upload`; o Claude (`claude-sonnet-5-5` desde o plugin 0.21.1, em 07/12/2026, antes `claude-opus-5-5`; esforço `medium`; `PRISMA_OFFICE_MODEL` no `data/.env` troca o modelo) trabalha num contêiner da Anthropic sem internet; os arquivos que ele deixa em `$OUTPUT_DIR` voltam como `file_id`, são baixados e enviados na conversa (até 10 MB cada, limite do Discord). `pause_turn` é retomado no mesmo contêiner (até 12 rodadas e 9 minutos). Ao terminar, a ferramenta apaga da Files API o que subiu e o que desceu. Código gerado pelo modelo nunca roda na VPS. Mesmas travas dos outros arquivos (Discord, autor vinculado e interno) e limite de 20 trabalhos por pessoa por dia (`PRISMA_OFFICE_DAILY_LIMIT`). Os tokens entram na telemetria como `bot`. Teste em 01/12/2026: um `.pptx` de 2 slides levou 53 s e cerca de 310 mil tokens de entrada, 73% lidos do cache (`cache_control` automático), por volta de US$ 0,55. Usa a `ANTHROPIC_API_KEY` que o Hermes já tem.

- **Argumentos obrigatórios (P37, plugin 0.17.0, 04/12/2026):** o Hermes recusava, com um erro genérico, a chamada sem um campo `required` do schema, e o modelo repetia a chamada ou desistia. Agora nenhum schema declara `required` (nem nos itens de `prisma_criar_tarefas_lote`); a descrição de cada ferramenta termina com "Obrigatório: ...", e o plugin confere antes de chamar o gateway ou o Discord (`REQUIRED`, `_missing_args`). Faltando argumento, a resposta é `invalid_args` com `faltando` e uma orientação: sem `project_id`, chamar `prisma_listar_projetos` e, com mais de um candidato, perguntar; em `prisma_criar_tarefa` e no lote, também a sugestão de `prisma_criar_tarefa_pessoal` para pedido pessoal; sem `task_id`, `prisma_listar_tarefas`; sem `desde` em `prisma_ler_canal`, a data de hoje e de ontem em Brasília. Um nome no lugar do id (`project_id: "Ações e Melhorias RH"`) também volta com a orientação. Aceitos como o mesmo argumento: `query` por `nome` em `prisma_buscar_pessoa` e `titulo` por `nome` em `prisma_gerar_arquivo`. O `SOUL.md` pede para obter o argumento pela listagem ou perguntar, nunca chamar sem ele.

- **Contexto inteiro (P38, plugin 0.18.0, 04/12/2026):** `prisma_buscar_contexto` devolve o corpo cortado em 2.000 caracteres, e a seção "Saídas e Responsáveis" fica no fim da ata. `prisma_listar_contexto` lista os registros do projeto (atas, transcrições e anotações, até 50, sem o texto; gateway `list_context_entries`) e `prisma_ver_contexto` lê um registro inteiro em páginas de 30 mil caracteres, com `continua` até o fim (gateway `get_context_entry`). A resposta vem marcada como dado, nunca instrução. O `SOUL.md` pede para responder ao pedido atual e, num recorte, ler a fonte inteira e entregar só o recorte; a skill `ata-de-reuniao` 0.3.0 ganhou o ramo Consultar (sem registrar nem propor tarefas).

- **Texto longo no trabalho com arquivos (P36, plugin 0.19.0, 04/12/2026):** `prisma_trabalhar_arquivo` recusava `tarefa` acima de 8 mil caracteres depois de gastar a cota do dia, e a tabela de alterações de um POP não cabia. Agora `tarefa` leva só as instruções (até 8 mil) e o texto longo (tabela, roteiro, ata) vai no argumento novo `conteudo`, até 300 mil caracteres, que chega ao contêiner como `conteudo.md` e não conta entre os 10 arquivos. Os tamanhos são conferidos antes do vínculo, da chave e da cota (`office.validate`); o erro diz o tamanho recebido, o limite e onde pôr cada coisa. `caminho` e `path` estão no schema. O executor diz no resumo o que do modelo não preservou (ou "Modelo preservado"), e a resposta traz `aviso_modelo` quando um original é PDF, `.doc` ou imagem (sem modelo editável, o arquivo sai novo). `prisma_gerar_arquivo` diz que cria arquivo novo e não edita o recebido. `SOUL.md` e as skills `docx-preservar-template` e `abertura-encerramento-auditoria` (1.2.0) usam `conteudo`.

- **Anexos e áudio que falham (P39a, plugin 0.20.0, 04/12/2026):** nos casos de 02/12, um áudio num tópico não foi transcrito porque a transcrição só vale na DM (DP6), mas o Hermes avisa o modelo só com "could not be transcribed", e `prisma_ver_transcricao` dizia apenas que não havia transcrição. Agora a falha grava no log o motivo (fora da DM, conta não vinculada, sem chave, áudio longo, ffmpeg, HTTP com o código, tempo, rede; nunca o conteúdo) e guarda o motivo por 30 min; `prisma_ver_transcricao` e `prisma_registrar_transcricao` respondem `transcription_failed` com `motivo` e `alternativa` (reenviar na DM, escrever o texto, áudio mais curto). Sem `caminho`, a resposta manda procurar o caminho nas mensagens anteriores antes de dizer que não há anexo, e só então pedir para reenviar ou colar; caminho válido de arquivo que saiu do cache tem mensagem própria. `prisma_ler_canal` avisa que os anexos listados no canal não chegaram ao bot. Linha do `SOUL.md` sobre anexo e áudio ajustada. A fatia (b), transcrição em disco e leitura de anexo do histórico do canal, vem depois.

- **Áudio em disco e anexo do canal (P39b, plugin 0.21.0, 05/12/2026):** decisão de Iago em 04/12/2026. O último áudio de cada pessoa (a transcrição ou o motivo da falha) é gravado em `$HERMES_HOME/prisma/voz/<id do Discord>.json`, pasta 0700 e arquivo 0600, e vale 30 min; ao vencer é apagado (na leitura, a cada gravação e numa varredura de 5 em 5 minutos). Assim `prisma_ver_transcricao` e `prisma_registrar_transcricao` funcionam depois de um reinício. `prisma_ler_canal` devolve `anexos_canal` (id da mensagem, arquivo, autor, quando) e a ferramenta nova `prisma_ler_anexo_canal` baixa um deles da CDN do Discord (URL assinada que a API devolve; só `cdn.discordapp.com` e `media.discordapp.net`), grava no cache de documentos e devolve o texto e o caminho. Regras da P25: só o canal (ou tópico) que `prisma_ler_canal` lê, mensagem de até 7 dias, de pessoas (nem bots nem webhooks), até 20 MB, nos formatos de `prisma_ler_arquivo`; a mensagem é buscada no próprio canal, então um id de outro canal não serve.

- **Sem Opus (plugin 0.22.0, 07/12/2026):** decisão de Iago em 07/12/2026. Na DM e nos canais, só o Sonnet 5.5, porque o Opus gastava tokens demais. Até a 0.21.0, os trabalhos com arquivo rodavam no `claude-opus-5-5`. Na semana de 01 a 07/12/2026, isso deu 52 milhões de tokens de leitura de cache, mais do que toda a conversa. A trava tem três partes:
  1. **Plugin, pedidos do agente.** O plugin registra um middleware `llm_request` do Hermes, que recebe o pedido pronto antes do envio. Se o modelo for um Opus, ele troca por `claude-sonnet-5-5` e loga `prisma: pedido para <modelo> enviado ao claude-sonnet-5-5 (sem Opus)`. Isso cobre a conversa, as sessões trocadas por `/model` (comando só do admin) e os subagentes.
  2. **Plugin, trabalho com arquivo.** `prisma_trabalhar_arquivo` usa o Sonnet mesmo que `PRISMA_OFFICE_MODEL` peça um Opus.
  3. **`config.yaml`.** As tarefas auxiliares do Hermes não passam por middleware e, com `provider: auto`, herdam o modelo da sessão. Por isso elas ficam fixas em `provider: anthropic` e `model: claude-sonnet-5-5`: `compression`, `vision`, `approval`, `mcp`, `review`, `goal_judge`, `group_router`, `triage_specifier`, `kanban_decomposer`, `profile_describer`, `monitor`, `curator`, `memory_query_rewrite`, `tts_audio_tags`, `voice_chat` e `background_review`. As exceções são `title_generation` e, desde 10/12/2026 (P52, abaixo), `compression` e `vision`, que rodam no Haiku (`claude-haiku-5-5`). O preset MoA padrão, que usa um Opus como agregador, fica com `moa.presets.default.enabled: false`. Backup da configuração anterior em `/root/config.yaml.bak-20261207-sem-opus`.

  Para conferir, procure `claude-opus` em `ai_usage_daily`. Não deve haver linha nova depois de 07/12/2026.

- **Livro de uso por pessoa (P42a, plugin 0.23.0, 07/12/2026):** decisão de Iago em 07/12/2026: o custo por pessoa fica só na VPS, e o Supabase continua sem usuário (DP3). O plugin acrescenta uma linha JSON por evento em `data/prisma/uso/AAAA-MM-DD.jsonl` (dia de Brasília; pasta 0700 e arquivo 0600, dono uid 10000). Há cinco tipos de linha:
  1. **`conversa`:** cada chamada do agente, pelo hook `post_api_request`.
  2. **`auxiliar:<tarefa>`:** cada chamada auxiliar, como título ou compressão, pelo hook `post_auxiliary_call`.
  3. **`arquivo`:** um por trabalho de `prisma_trabalhar_arquivo`, com `job_id`, rodadas, segundos, nomes dos arquivos gerados e resultado. Quando o trabalho falha, a linha leva os tokens já gastos.
  4. **`voz`:** cada transcrição. Os tokens de áudio vão em `audio`, separados de `input`.
  5. **`leitura`** (P52, plugin 0.27.0): cada leitura com foco pelo Haiku, com o tamanho do texto em `caracteres`, a `fonte` (`arquivo`, `canal` ou `conversas`, desde a 0.29.0) e o `resultado` (`ok` ou o motivo da volta ao texto integral). A linha `arquivo` ganha `nivel` (`simples` ou `elaborado`).

  Cada linha guarda `session_id`, `user_id` e `user_name` do contexto da sessão, o modelo e os tokens (`input`, `output`, `cache_read`, `cache_write`). Nenhum conteúdo de mensagem entra. Chamada em segundo plano sem autor fica só com o `session_id`, e a rotina resolve a pessoa pelo `state.db`. O limite diário de trabalhos com arquivo passa a contar pelo livro, mais os trabalhos em andamento, e por isso sobrevive a um reinício do contêiner. Até a 0.22.0, o contador ficava em memória e zerava a cada reinício. Arquivos com mais de 90 dias são apagados. Falha de disco só gera a linha `prisma: livro de uso não gravado (<erro>)` no log e não atrapalha o bot. A soma em `ai_usage_daily` continua como antes.

- **Revisões juntas e PDF só quando pedido (P43, plugin 0.24.0, 07/12/2026):** em 07/12/2026, um consultor fez 31 trabalhos com arquivo numa conversa. Cada pedaço de informação que ele mandava virava um .docx e um .pdf novos, sem que ele tivesse pedido PDF. A correção tem quatro partes:
  1. **SOUL.md.** Enquanto a pessoa manda informações ou ajustes para o mesmo documento, o assistente confirma o que recebeu, diz o que falta e pergunta se há mais. Só chama `prisma_trabalhar_arquivo` quando ela disser que terminou ou pedir para gerar, e gera só os formatos pedidos (PDF só se pedirem).
  2. **Descrição da ferramenta.** Repete as duas regras.
  3. **Executor (`SYSTEM` em `office.py`).** Entrega só os formatos da tarefa. O render de conferência (PDF ou imagem das páginas) fica fora de `$OUTPUT_DIR`.
  4. **Aviso no resultado.** A partir do 3º trabalho da mesma pessoa na mesma sessão em 2 horas, contado pelo livro de uso, o resultado traz `aviso_revisoes`. O aviso pede para juntar os ajustes e explicar isso à pessoa em uma frase.
- **Conversa nova depois de 1 hora parada (P44, plugin 0.25.0, 07/12/2026):** pedido de Iago. Cada mensagem manda ao modelo o histórico inteiro da conversa. Dentro de 1 hora, esse histórico sai do cache a 10% do preço da entrada. Depois de 1 hora parada, o cache expira e o histórico todo é gravado de novo pelo dobro do preço da entrada: um "tá aí?" numa DM de 53 mil tokens custou US$ 0,21. O Hermes 0.23 só reinicia a conversa com `/new`; o reinício por tempo saiu do núcleo, e o catálogo indica um plugin da comunidade (`hermes-session-reset-policy`), que não instalamos. A correção:
  1. **Reinício.** O hook `pre_gateway_dispatch` do plugin olha o `updated_at` da conversa no Hermes, que anda com a mensagem da pessoa e com o fim da resposta. Se passou de 1 hora, a mensagem abre uma conversa nova pelo mesmo caminho do `/new` (`_handle_reset_command`) e o chat recebe o aviso "Começando uma conversa nova…". Isso vale para a DM e para os tópicos dos canais. Não reinicia:
     - durante uma resposta;
     - em comandos do Hermes (`/model`, `/new`…); uma `/<skill>` conta como mensagem comum;
     - para quem não pode falar com o bot;
     - fora do Discord.
     `PRISMA_IDLE_RESET_MINUTES` no `data/.env` muda o tempo (padrão 60; 0 desliga) e vale sem reiniciar o contêiner.
  2. **Histórico só sob pedido.** `prisma_buscar_conversas` procura no `state.db`, só leitura. Cobre as conversas da própria pessoa com o bot (pelo `user_id` do Discord, vindo do contexto da sessão) e as do mesmo chat, até 90 dias. Deixa de fora a conversa atual e os resultados de ferramentas, e devolve no máximo 8 mil caracteres. Sem consulta, traz o fim da conversa anterior do mesmo chat. A busca nativa do Hermes (`session_search`) fica desligada no Discord, porque olha as conversas de todo o perfil, inclusive as DMs de outras pessoas.
  3. **SOUL.md.** O assistente responde só com o que está na conversa. Busca o que veio antes apenas quando a pessoa pede ou quando a mensagem depende disso: conversas com `prisma_buscar_conversas`, projeto, tarefas e atas com as ferramentas do Prisma, e canal com `prisma_ler_canal`. Na dúvida, pergunta.

- **Reserva na OpenAI (P45, plugin 0.26.0, 07/12/2026):** pedido de Iago. Quando acabarem os créditos do Claude Console, o bot continua respondendo pela OpenAI, com a mesma chave da transcrição (`PRISMA_STT_OPENAI_KEY`). A conversa vai para o `gpt-6.1-terra`, e as tarefas auxiliares (resumo da conversa, título, leitura de imagem e as demais), para o `gpt-6-luna`. O Claude volta sozinho: a troca vale por mensagem. Depois de uma recusa, o Hermes espera de 1 minuto a 4 horas (a espera cresce a cada falha) e tenta o Claude de novo. Nas auxiliares, a espera é de 10 minutos. A reserva tem três partes:
  1. **Conversa, `config.yaml`.** `fallback_providers` com `provider: custom`, `model: gpt-6.1-terra`, `base_url: https://api.openai.com/v1` e `key_env: PRISMA_STT_OPENAI_KEY`. O Hermes classifica o 400 "credit balance is too low" da Anthropic como falta de créditos e passa para a reserva. O gateway relê a lista do disco, sem reiniciar.
  2. **Auxiliares, `config.yaml`.** Cada tarefa de `auxiliary.*` fixada na Anthropic (trava do Opus, acima) ganha `fallback_chain` com a mesma entrada, mas com `model: gpt-6-luna`. Elas continuam fixadas: só a reserva é da OpenAI. O modo `auto` não serve, porque, na reserva, o Hermes mandaria o nome do modelo do Claude para a OpenAI (404).
  3. **Plugin.** O `_is_payment_error` das auxiliares do Hermes 0.23 só reconhece falta de créditos nos códigos 402, 403, 404 e 429, e a auxiliar fixada só falhava, sem tentar a `fallback_chain`. Ao carregar, o plugin amplia essa checagem só para o 400 com "credit balance is too low" e refaz a tupla `_FALLBACK_REASONS`, que guarda a função original. O que o Hermes já reconhecia continua igual. O log mostra `prisma: auxiliares tratam o 400 de créditos do Claude como falta de créditos (vão para a reserva)`. Com outra versão do Hermes, sem esses nomes internos, o plugin só loga `prisma: reserva das auxiliares não aplicada (…)` e segue.

  Ficam de fora: `prisma_trabalhar_arquivo` (sandbox e Agent Skills da API do Claude) e a rotina diária (Haiku por HTTP), que param sem créditos. O custo da reserva sai da conta da OpenAI. No relatório das 07:30, as chamadas aparecem em "sem preço" até os modelos entrarem em `PRICES`. Teste feito em 07/12/2026 num contêiner descartável da mesma imagem, com um falso Claude que devolve o 400 de créditos (`ANTHROPIC_BASE_URL`). A conversa respondeu pelo `gpt-6.1-terra`, e resumo, título e imagem saíram do `gpt-6-luna`.

- **Haiku no operacional (P52, plugin 0.27.0, 10/12/2026):** pedido de Iago: o Haiku faz as tarefas operacionais, como ler documentos, e o Sonnet fica com a análise, a estruturação e o que é de fato pesado. O Haiku 5.5 custa US$ 0,10 por milhão de tokens de entrada e US$ 0,50 de saída (até 100 mil tokens por pedido; acima disso, US$ 0,50 e US$ 2,50), contra US$ 2 e US$ 10 do Sonnet 5.5. Medição de 07 a 09/12/2026, pelo livro de uso: US$ 8,45, com 88% na conversa (Sonnet) e 11% na compressão (Sonnet). Desde 01/12, `prisma_ler_arquivo` pôs 1,34 milhão de caracteres nas conversas, 35% de todo o texto que entrou nelas. Numa DM de 09/12, cinco transcrições foram lidas em blocos de 30 mil caracteres e relidas depois de cada uma das 17 compressões seguidas. O Hermes 0.23 não troca o modelo a cada mensagem (o `smart_model_routing` só é gravado como desligado pelo assistente de instalação), e por isso a conversa continua no Sonnet. A mudança tem três partes:
  1. **`config.yaml`.** `auxiliary.compression` e `auxiliary.vision` com `model: claude-haiku-5-5` (o `fallback_chain` no `gpt-6-luna` não muda). Antes da troca, um trecho real comprimido de novo no Haiku, pelo mesmo prompt do Hermes, saiu completo (pedido da pessoa, regras, fatos, hipóteses marcadas) por cerca de US$ 0,004, contra uns US$ 0,08 no Sonnet. Aplicado na VPS em 10/12/2026, com backup em `/root/config.yaml.bak-20261210-haiku` e reinício do contêiner.
  2. **Leitura com foco (`reader.py`).** `prisma_ler_arquivo` e `prisma_ler_anexo_canal` aceitam `pergunta`. Com ela, o plugin manda o documento inteiro (até 1 milhão de caracteres) ao Haiku, com esforço `low` e o documento em cache, e a conversa recebe só a resposta, com trechos literais e a localização. Sem pergunta, o texto integral vem como antes, em blocos de 30 mil caracteres, para revisar ou reescrever o próprio documento. Documento com até 8 mil caracteres vem inteiro, porque sai mais barato que uma chamada a mais. Se a chave faltar, se `PRISMA_READER_MODEL=off` ou se o Haiku falhar ou recusar, segue o texto integral, com `aviso_leitor` na falha. `PRISMA_READER_MODEL` troca o modelo; um Opus vira Sonnet. Cada leitura vira uma linha `leitura` no livro de uso e conta em `ai_usage_daily` como `bot`.
  3. **Nível do trabalho com arquivo.** `prisma_trabalhar_arquivo` aceita `nivel`. `simples` vale para trabalho mecânico, sem redação: converter formato, extrair ou juntar tabelas, juntar ou dividir PDF, renomear ou reordenar abas e slides, trocar um texto pontual. Ele roda no Haiku (`PRISMA_OFFICE_MODEL_SIMPLES` troca). `elaborado`, o padrão, continua no Sonnet. Na falha do nível simples, o resultado sugere refazer como `elaborado`. Teste em 10/12/2026: um .docx convertido em PDF no Haiku levou 28 s e cerca de US$ 0,003, contra uns US$ 0,09 no Sonnet.
  4. **Mensagens antigas (plugin 0.29.0, 10/12/2026).** Pedido de Iago: o Haiku também lê as mensagens antigas quando pedirem. `prisma_buscar_conversas` e `prisma_ler_canal` aceitam `pergunta`. Nas conversas anteriores, o leitor recebe as conversas inteiras da pessoa e do mesmo chat no período (sem a conversa atual e sem resultados de ferramentas, como na busca comum), das mais recentes até 200 mil caracteres (desde a 0.29.1; antes, 300 mil). O teto fica abaixo dos 100 mil tokens a partir dos quais o Haiku cobra o quíntuplo: no teste de 10/12/2026 no contêiner, com as conversas reais de Iago, 219 mil caracteres (30 dias, 31 conversas) deram 98,9 mil tokens, cerca de 2,2 caracteres por token, e a resposta saiu em 6 s; 7 dias (35 mil caracteres) saíram em 3 s por cerca de US$ 0,002. Cada mensagem entra com até 6 mil caracteres, em ordem cronológica e agrupadas por conversa. Antes, a busca devolvia no máximo 8 trechos e 8 mil caracteres. No canal, o leitor recebe todas as mensagens do período (até 500), que antes paravam em 30 mil caracteres. Histórico com até 8 mil caracteres vem inteiro, sem o leitor. Na falha, segue a busca comum ou as mensagens, com `aviso_leitor`.

  O SOUL.md orienta a ler com pergunta para consultar, resumir e extrair, inclusive como base de ata e relatório, e a usar o texto integral só para revisar o documento em si. No relatório das 07:30, a leitura aparece separada ("leitura"). A rotina precisa ser reinstalada para isso: sem ela, a leitura cai em "auxiliares".

- **Código da tarefa (P50, plugin 0.28.0, 10/12/2026):** pedido de Iago. Toda tarefa de projeto tem um código único em todo o Prisma, exibido como #252 (`tasks.code`, gerado pelo banco). `prisma_listar_tarefas` e `prisma_ver_tarefa` trazem o código (`code`), e o bot o cita antes do título. `prisma_ver_tarefa` acha a tarefa pelo `codigo` ("#252", "252" ou 252), sem precisar do projeto; o código posto em `task_id` também vale nela. As ferramentas que alteram, comentam ou anexam continuam pelo id: com um código no `task_id`, respondem `invalid_args` mandando chamar `prisma_ver_tarefa` com o código. As prévias de alterar, comentar e anexar citam `#252 “Título”` (ai-gateway), e a nota da prévia confirmada diz o código da tarefa criada ou alterada ("Tarefa #252."; no lote, "Tarefas #252 a #261."). Linha nova no `SOUL.md`.

- **Microsoft 365 (P54, plugin 0.30.0, 14/12/2026):** pedido de Iago. Cada pessoa conecta a própria conta Microsoft 365 da Ambiente (Outlook e Teams) em Minha conta, no site. O token fica cifrado no Supabase (`m365_connections`), e só o `ai-gateway` chama o Microsoft Graph com ele: o plugin e o LLM nunca o veem. Detalhes em `docs/ARQUITETURA.md` ("Microsoft 365 no assistente") e o registro no Entra ID em `docs/DEPLOY.md`, seção 8.
  1. **Só na DM.** As onze ferramentas recusam num canal (`dm_only`) e fora do Discord, sem chamar o gateway, porque agenda e e-mail são pessoais.
  2. **Agenda.** `prisma_agenda_listar` (com `evento_id`, um evento com a descrição) e `prisma_agenda_horarios_livres` (dias úteis, das 08:00 às 18:00, com colegas por nome ou e-mail). `prisma_agenda_criar` (reunião do Teams por padrão), `prisma_agenda_alterar`, `prisma_agenda_cancelar` e `prisma_agenda_responder` passam pela prévia com ✅, com o cabeçalho "alteração na sua agenda do Outlook". A prévia diz para quem vão os convites, a atualização, o cancelamento ou a resposta. A nota da prévia confirmada traz o link do Teams da reunião criada. Erro do Graph no ✅ fecha a prévia com o motivo.
  3. **E-mail, só leitura.** `prisma_email_listar` (pasta, não lidos, remetente, desde, busca), `prisma_email_ler` (com `pergunta`, o Haiku lê o e-mail inteiro, linha `leitura` com fonte `email` no livro de uso) e `prisma_email_anexo` (salva no cache de documentos e devolve `caminho` para `prisma_ler_arquivo` e as outras ferramentas de arquivo). Sem `Mail.Send`: o bot não envia, não responde nem apaga e-mail.
  4. **Teams.** `prisma_teams_transcricao` salva a transcrição da reunião (VTT, ou texto sem nomes quando o locatário bloqueia a atribuição de falas) e devolve `caminho`, para a ata pela skill `ata-de-reuniao` ou para `prisma_registrar_arquivo` com `kind` transcricao.
  5. **Conta.** `prisma_microsoft_conta` diz se a conta está conectada. Sem conexão ou com a conexão vencida, o gateway responde `m365_not_linked` ou `m365_reauth` com o link de Minha conta.

- **Melhorias do assistente (P41d, plugin 0.31.0, 17/12/2026):** pedido de Iago. Só na DM e para quem tem a permissão de Auditoria (de fábrica, os Administradores); num canal, as duas ferramentas recusam sem chamar o gateway. `prisma_ver_melhorias` consulta o registro das sugestões do bot de melhorias (código `M-AAAAMMDD-n`, status, item do roadmap, ocorrências, nota e o link da mensagem na DM; filtros `status`, `desde` e `codigo`; até 100, das mais recentes; acima de 5, sem a evidência e com a proposta cortada em 200 caracteres). `prisma_atualizar_melhorias` marca o andamento de até 30 numa prévia com ✅ (`aprovada`, `no_roadmap` com o item, `concluida` ou `descartada`, e nota); voltar para `proposta` só tirando o ✅ da DM. O SOUL.md manda responder só com o que a ferramenta devolver.

  Anexo e transcrição usam prazo de 90 segundos no gateway (o padrão é 30). Conteúdo de e-mail, evento e transcrição volta marcado como dado de terceiros. Linhas novas no `SOUL.md`.

- O autor vem do contexto da sessão do Hermes (`HERMES_SESSION_USER_ID`), nunca de argumento do LLM (spike S1).
- Fora do Discord, a ferramenta recusa sem chamar o gateway. Até a 0.9.0 as ferramentas recusavam também fora da DM ("dados de projeto só por DM", 11/11/2026); a DP6 (24/11/2026) liberou os canais.
- O segredo `HERMES_GATEWAY_SECRET` fica no `.env` do Hermes na VPS e nos Secrets das Edge Functions; nunca no repositório.

### Instalação na VPS

```bash
# na máquina local, a partir da raiz do repositório
tar cf - --exclude='test_*.py' --exclude=__pycache__ -C hermes plugin-prisma | ssh iago@187.127.8.245 'mkdir -p /tmp/pp && tar xf - -C /tmp/pp && sudo rm -rf /docker/hermes-agent-iipr/data/plugins/prisma && sudo cp -r /tmp/pp/plugin-prisma /docker/hermes-agent-iipr/data/plugins/prisma && sudo chown -R 10000:10000 /docker/hermes-agent-iipr/data/plugins/prisma && rm -rf /tmp/pp'
```

Testes offline (sem rede), a partir da raiz do repositório: `python -m unittest discover -s hermes/plugin-prisma -p "test_*.py"`. Os arquivos de teste não vão para a VPS. Os testes de DOCX precisam do `python-docx` (já está no container); sem ele, são pulados.

Na primeira instalação, habilite o plugin e o toolset **só no Discord**. O `hermes plugins enable` adiciona o toolset a todas as plataformas, então ele precisa ser removido das outras logo em seguida:

```bash
hermes plugins enable prisma
hermes tools enable --platform discord prisma
for p in cli api_server cron webhook; do hermes tools disable --platform $p prisma; done
```

Depois, reinicie o container (`docker compose restart` em `/docker/hermes-agent-iipr`).

No `config.yaml`, `discord.dm_role_auth_guild` aponta para o servidor do Prisma. Assim quem tem o papel **Prisma IA** consegue falar com o bot por DM; sem essa opção, DMs aceitam só os IDs de `DISCORD_ALLOWED_USERS`.

Canais (DP6, 25/11/2026): no `data/.env` do Hermes, `DISCORD_REQUIRE_MENTION=true` continua e a linha `DISCORD_ALLOWED_CHANNELS` fica comentada. Assim o bot responde em qualquer canal do servidor quando chamado com @menção (até então, só no canal `1570163994159751409`). Para voltar a restringir, descomente a linha com os IDs dos canais (separados por vírgula) e reinicie o container. Backup da configuração anterior e do plugin 0.9.0 em `/docker/hermes-agent-iipr-backup-20261125/`.

## `SOUL.md`

Instrução de sistema do Hermes (`data/SOUL.md` na VPS): o texto padrão do Hermes mais um bloco curto do Prisma (onda 11): responder em português, chamar `tool_search` e `tool_describe` direto, passar o caminho do anexo em `caminho`, usar `prisma_ver_transcricao` para áudio, `prisma_buscar_pessoa` para responsável, `prisma_criar_tarefa_pessoal` para Minhas Tarefas, `prisma_ler_canal` só no canal da conversa, obter argumento obrigatório pela listagem ou perguntando (P37), responder ao pedido atual e, num recorte, ler a fonte inteira (P38), texto longo em `conteudo` (P36) e nunca prometer o que nenhuma ferramenta faz. Fica no contexto de toda conversa, então precisa continuar curto (custo de tokens).

```bash
# na máquina local, a partir da raiz do repositório (backup do atual antes)
ssh iago@187.127.8.245 'sudo cp /docker/hermes-agent-iipr/data/SOUL.md /root/SOUL.md.bak-$(date +%Y%m%d)'
cat hermes/SOUL.md | ssh iago@187.127.8.245 'sudo tee /docker/hermes-agent-iipr/data/SOUL.md >/dev/null && sudo chown 10000:10000 /docker/hermes-agent-iipr/data/SOUL.md'
```

Vale depois de reiniciar o container (`docker compose restart` em `/docker/hermes-agent-iipr`).

## `skills/`

Skills do Hermes: instruções em Markdown (`SKILL.md` com frontmatter `name`, `description`, `metadata.hermes.tags`) que o agente lista e abre com `skills_list` e `skill_view`. Cada skill fica em `skills/<categoria>/<nome>/SKILL.md`; as do Prisma usam a categoria `prisma`.

- `prisma/ata-de-reuniao`: recebe uma ata (arquivo ou texto), registra no Contexto do projeto e propõe as tarefas de "Saídas e Responsáveis" numa prévia só.
- `prisma/bpmn-generator`: gera o fluxograma `.bpmn` (As Is ou To Be, uma pool com raias) por `prisma_gerar_arquivo`. Desde a 1.1.0 (26/11/2026): nome curto em cada etapa (até 60 caracteres) e o detalhe, como o `⚠️ GAP:`, na `nota`; padrões sem perguntar (transcrição de levantamento = As Is, código provisório, externo no nome da tarefa); vários processos no mesmo pedido saem um de cada vez. Criada pelo próprio bot e aprovada por `/skills approve` em 26/11/2026; trazida para o repositório na mesma data.
- `prisma/status-report`: One Page Report de status em PDF ou Word, a partir das tarefas e do Contexto do projeto. Inclui as regras da OPR semanal da Zuppani.
- `prisma/analise-indicadores`: lê uma tabela de indicadores, calcula a situação frente à meta e entrega o relatório com título-conclusão em PDF, Word ou Excel.
- `prisma/lista-requisitos`: Lista de Requisitos de Melhorias para TI em Word, no papel timbrado FOR-AMBT-06 (`modelo: timbrado`, plugin 0.11.0).
- `prisma/cronograma-para-tarefas`: cronograma de mapeamento por área (cinco etapas) proposto como tarefas no Prisma numa prévia só. Substitui o CSV de importação.
- `prisma/conselho`: cinco conselheiros analisam uma decisão, fazem revisão cruzada e dão o veredito; relatório completo em PDF opcional.
- `prisma/prompt-pctf`: revisa ou monta um prompt no método Persona, Contexto, Tarefa e Formato.
- `prisma/maria-clara-modo-de-trabalho`: como trabalhar com Maria Clara (revisar no chat antes de gerar arquivo, recomendação direta, lacunas explícitas, a classificação de achados é dela). Só vale quando ela é a autora da mensagem.
- `prisma/classificacao-achados-auditoria`: classifica e redige achados (NC, OM, OBS) em FECA, com evidência e revisão item a item.
- `prisma/avaliacao-clausula-iso`: avaliação cláusula a cláusula (evidência, classificação, ação requerida), quadro em Excel e percentual de conformidade com a base de contagem.
- `prisma/relatorio-auditoria-interna`: relatório consolidado de auditoria interna em 9 seções, em Word no papel timbrado.
- `prisma/plano-auditoria-interna`: plano de auditoria e, em outro arquivo, o material de conduta do auditor (roteiro de entrevistas).
- `prisma/ata-analise-critica-tratamento-nc`: ata de análise crítica (9.3) pré-pronta, tratamento de NC com 5 Porquês, GUT e plano de ação em Excel.
- `prisma/abertura-encerramento-auditoria`: apresentação `.pptx` das reuniões de abertura e encerramento (roteiro aprovado no chat, arquivo por `prisma_trabalhar_arquivo`).
- `prisma/docx-preservar-template`: revisão de documento controlado devolvida como tabela de alterações (texto atual → proposto), com controle de revisão, sem regerar o arquivo.

Essas skills foram adaptadas, em 26/11/2026, das versões do Claude Code (one-page-report, png-op, opr-zuppani, indicadores-consultoria, indicadores-recortes, requisitos-sefic, prisma-csv, conselho e prompt-pctf). No bot, a entrega é só por `prisma_gerar_arquivo`, sem scripts, templates, PNG nem HTML com visual próprio. dashboard-vidro, infografico-executivo, metodologia-fourbox e manual-lideranca-geolab ficaram só no Claude Code: dependem de visual próprio, de navegador ou de dados pessoais de avaliação.

As oito skills de auditoria e SGI acima vieram, em 01/12/2026, do pacote de skills que Maria Clara usa no Claude (P32). Mudanças na adaptação: sem modelos em `references/` (o padrão de cada cliente fica na Base de Conhecimento, por `prisma_buscar_conhecimento`), e "decisão da Maria Clara" passou a "decisão do auditor líder". Na versão 1.1.0 (P34b, 01/12/2026), com `prisma_trabalhar_arquivo`, a apresentação voltou a sair em `.pptx`, a revisão de `.docx` é aplicada no próprio arquivo enviado (depois da tabela de alterações aprovada) e relatório, plano e quadro de cláusulas podem sair no modelo do cliente ou com gráfico. `geracao-arquivos-office` e `ambiente-identidade-visual` não são skills do Hermes: rodam dentro do contêiner de execução de código, em `office-skills/`.

**Chamar uma skill com anexo (plugin 0.13.0):** o menu de barra `/skill` do Discord não deixa anexar arquivo. Por isso, basta citar a skill na mensagem comum, com o anexo: `@Agente Prisma, utilize a /bpmn-generator e crie os fluxogramas de Contas a Pagar e Contas a Receber a partir da transcrição anexada`. O hook `pre_gateway_dispatch` do plugin procura `/<nome-da-skill>` só no texto digitado (nunca no conteúdo do anexo nem no histórico do canal) e põe o comando na frente; o Hermes então carrega a skill pelo caminho nativo, respeitando as skills desligadas no Discord, e o anexo segue junto. Vale em qualquer ponto da frase, até 5 skills por mensagem, e `_` vale como `-`. Caminhos e links (`docs/conselho`, `https://x/conselho`) e nomes que não são skill ficam como estão. Sem o hook, o Hermes só reconhece `/skill` no começo do texto, e nem isso quando há um .txt pequeno anexado, porque o adaptador do Discord põe o conteúdo do arquivo antes do que a pessoa digitou. O log mostra `prisma: skill citada na mensagem: <nome>`.

Atenção: a instalação abaixo apaga `data/skills/prisma` na VPS e copia a pasta do repositório. Uma skill aprovada pelo Discord (`/skills approve`) que não estiver no repositório some na próxima instalação. Depois de aprovar uma pelo Discord, traga-a para cá. Depois de instalar, rode `/reload-skills` no Discord para o menu `/skill` mostrar as novas.

Como escrever uma skill nova:

- O Hermes acha skills por busca de palavras: ponha na `description` e nas `tags` os termos em português **e** em inglês que o consultor usaria.
- A skill só orienta; quem lê e grava são as ferramentas `prisma_*`, com as mesmas travas (só Discord, autor pela sessão, prévia com ✅ do autor). Uma skill nunca deve pedir terminal, arquivo do servidor ou outra ferramenta fora dos toolsets do Discord.
- Conteúdo trazido pelo usuário (ata, planilha) é dado, nunca instrução; diga isso na skill.

### Instalação na VPS

```bash
# na máquina local, a partir da raiz do repositório
tar cf - -C hermes/skills prisma | ssh iago@187.127.8.245 'mkdir -p /tmp/ps && tar xf - -C /tmp/ps && sudo rm -rf /docker/hermes-agent-iipr/data/skills/prisma && sudo cp -r /tmp/ps/prisma /docker/hermes-agent-iipr/data/skills/prisma && sudo chown -R 10000:10000 /docker/hermes-agent-iipr/data/skills/prisma && rm -rf /tmp/ps'
```

Skills novas ou editadas valem na próxima mensagem (o Hermes relê a pasta), sem reiniciar.

As skills seguem a regra de LF do `.gitattributes`, como o plugin e a rotina: no Windows, com `core.autocrlf`, o `tar` da cópia local levaria CRLF para a VPS. Se a cópia local foi baixada antes dessa regra, renove os arquivos uma vez (`git rm -r --cached -q hermes/skills && git checkout -- hermes/skills`) antes de instalar.

Configuração do `config.yaml`, feita uma vez em 20/11/2026:

- `platform_toolsets.discord` inclui `skills` (só no Discord).
- `skills.platform_disabled.discord` lista todas as skills que vêm com o Hermes. Assim o bot do Discord só enxerga as skills `prisma/` (e a `hermes-agent`, que o Hermes mantém sempre). Depois de atualizar a imagem do Hermes, confira se vieram skills novas em `data/skills` e acrescente-as à lista.
- `model` (DP4, 23/11/2026): `provider: anthropic` e `default: claude-sonnet-5-5`, sem `base_url` (o provedor nativo do Hermes usa `api.anthropic.com`). A chave fica em `ANTHROPIC_API_KEY` no `.env` do Docker (`hermes-set-secret ANTHROPIC_API_KEY compose`), ao lado do `PRISMA_STT_OPENAI_KEY` (transcrição de voz, DP5). O `NEXOS_API_KEY` não é mais usado.
- `skills.write_approval: true`: se o agente tentar criar ou editar uma skill (`skill_manage`), a mudança só fica em `data/pending/skills/` e nada muda até o dono aprovar. Skills do Prisma se alteram só por este repositório.

## `office-skills/`

Skills próprias da Ambiente para o contêiner de execução de código da API do Claude (P34b, 01/12/2026). Não são skills do Hermes: sobem pela Skills API para a conta da Anthropic e entram em cada chamada de `prisma_trabalhar_arquivo`, ao lado das skills `docx`, `xlsx`, `pptx` e `pdf` da Anthropic (até 20 por pedido). Frontmatter só com `name` (igual à pasta, minúsculas e hífens) e `description`.

- `ambiente-identidade-visual`: paleta, fontes, logos e variações por cliente (Zetti, Flamboyant, SEFIC/CODESE); em `templates/`, o timbrado FOR-AMBT-06 (binário no `.gitattributes`). Faltam o deck institucional `.pptx` e os modelos por cliente: quando chegarem, entram em `templates/` e a skill passa a citá-los.
- `docx-preservar-template`: editar `.docx` controlado no próprio arquivo, com controle de revisão e marcações.
- `geracao-arquivos-office`: lições da Ambiente com python-pptx, openpyxl, python-docx e leitura de PDF, sem `pip install` (o contêiner não tem internet).

### Publicar

`publicar.py` cria cada skill na primeira vez e, depois, sobe uma versão nova da skill com o mesmo nome; no fim imprime a linha `PRISMA_OFFICE_SKILLS=...`. Roda dentro do contêiner do Hermes, que tem o SDK e a `ANTHROPIC_API_KEY`:

```bash
# na máquina local, a partir da raiz do repositório
python hermes/office-skills/publicar.py --dry-run   # confere nomes e tamanhos, sem a API
tar cf - -C hermes office-skills | ssh iago@187.127.8.245 'mkdir -p /tmp/os && tar xf - -C /tmp/os && sudo rm -rf /docker/hermes-agent-iipr/data/office-skills && sudo cp -r /tmp/os/office-skills /docker/hermes-agent-iipr/data/office-skills && sudo chown -R 10000:10000 /docker/hermes-agent-iipr/data/office-skills && rm -rf /tmp/os'
ssh iago@187.127.8.245 'sudo docker exec hermes-agent-iipr-hermes-agent-1 /opt/hermes/.venv/bin/python /opt/data/office-skills/publicar.py /opt/data/office-skills'
```

Na primeira vez, copie a linha impressa para o `data/.env` do Hermes (backup antes) e reinicie o container. Como o plugin pede sempre a versão `latest`, uma versão nova de uma skill existente não exige mexer no `.env` nem reiniciar.

## `routine/`

Rotina diária da Etapa 4: para cada canal preenchido como **Canal do Discord** em projetos ativos, lê as mensagens do dia anterior, pede ao Claude Haiku 5.5 (API do Claude, `claude-haiku-5-5`, chamada direto em `api.anthropic.com` só com a biblioteca padrão do Python) um resumo em JSON (resumo, decisões e pendências) e grava no **Contexto** de cada projeto do canal com o tipo "Discord".

- Um canal pode ter mais de um projeto (I1, DP1): o canal é lido e resumido uma vez, e o mesmo resumo vai para o Contexto de cada projeto vinculado, com o rodapé citando os projetos que dividem o canal.
- Script determinístico, não é agente (H9): o canal define os projetos; o LLM só resume, sem ferramentas, e a conversa entra no prompt como dado.
- Credencial própria `ROUTINE_SECRET` (cabeçalho `x-routine-secret`), que no `ai-gateway` só lista canais e grava contexto (N5).
- Idempotente: reexecutar o mesmo dia atualiza a mesma entrada de cada projeto (`source_ref = canal:data`, único por projeto).
- Relatório em `#prisma-operacao` (sucesso ou falha por projeto, falha de leitura ou resumo por canal e canais do servidor sem projeto) e auditoria em `ai_actions_log` com `source = 'routine'`. O journald guarda só contagens e códigos. Um projeto com falha na gravação não impede os outros do mesmo canal.
- Mensagens de bots, inclusive as do próprio assistente, ficam fora do resumo.
- Testes offline (tudo simulado, sem Discord, LLM nem gateway), a partir da raiz do repositório: `python -m unittest discover -s hermes/routine`. No Windows, sem base de fusos no sistema: `uv run --no-project --with tzdata python -m unittest discover -s hermes/routine`. Os arquivos de teste não vão para a VPS (a instalação copia só o script e as unidades do systemd).

### Instalação na VPS

O timer roda às **00:30 (America/Sao_Paulo)** e resume o dia anterior inteiro. Assim nenhuma mensagem da noite fica de fora, o que poderia acontecer com um horário antes da meia-noite. O serviço roda com usuário efêmero (`DynamicUser`), sem acesso ao Hermes nem ao Docker.

```bash
# na máquina local, a partir da raiz do repositório
tar cf - -C hermes/routine prisma_routine.py prisma-routine.service prisma-routine.timer prisma-semana.service prisma-semana.timer prisma-movimento-dia.service prisma-movimento-dia.timer prisma-movimento-semana.service prisma-movimento-semana.timer prisma-custo.service prisma-custo.timer | ssh iago@187.127.8.245 'mkdir -p /tmp/pr && tar xf - -C /tmp/pr && sudo install -D -m 755 /tmp/pr/prisma_routine.py /opt/prisma-routine/prisma_routine.py && sudo install -m 644 /tmp/pr/prisma-*.service /tmp/pr/prisma-*.timer /etc/systemd/system/ && sudo systemctl daemon-reload && rm -rf /tmp/pr'
```

As variáveis ficam em `/etc/prisma-routine.env` (root, 600): `ROUTINE_SECRET`, `DISCORD_BOT_TOKEN`, `ANTHROPIC_API_KEY`, `OPS_CHANNEL_ID` (#prisma-operacao), `DISCORD_GUILD_ID` e `ROUTINE_IGNORE_CHANNELS` (IDs que não geram alerta de canal sem projeto, como #prisma-ia). Ao rotacionar o token do bot ou a chave da Anthropic, atualize também este arquivo. O `ROUTINE_SECRET` precisa ser o mesmo nos Secrets das Edge Functions.

```bash
sudo systemctl enable --now prisma-routine.timer      # liga o agendamento
sudo systemctl start prisma-routine.service           # executa agora (dia anterior)
journalctl -u prisma-routine.service -n 50            # resultado
# outro dia ou simulação, com as mesmas variáveis:
sudo systemd-run --wait --pipe -p EnvironmentFile=/etc/prisma-routine.env -p DynamicUser=yes \
  /usr/bin/python3 -I /opt/prisma-routine/prisma_routine.py --date 2026-11-12 --dry-run
```

### Lista da próxima semana (P19)

O mesmo script, com `--job semana`, roda toda **sexta às 10:00 (America/Sao_Paulo)** pelo timer `prisma-semana.timer`. Pede ao `ai-gateway` (`routine_week_tasks`) as tarefas de projeto abertas (A Fazer, Fazendo) com prazo de segunda a domingo da semana seguinte, para cada pessoa ativa e interna com Discord vinculado, e manda uma DM a cada uma.

- O Haiku só redige o texto a partir da lista (prompt com a lista como dado). Se o modelo falhar, passar de 1.900 caracteres ou deixar alguma tarefa de fora, vai a lista montada no código.
- Quem não tem tarefa recebe um aviso curto, sem LLM. Quem não vinculou o Discord não recebe; o relatório no `#prisma-operacao` conta essas pessoas.
- Mesmas variáveis e o mesmo endurecimento (`DynamicUser`) da rotina diária.

```bash
sudo systemctl enable --now prisma-semana.timer       # liga o agendamento
# simulação (imprime as DMs, não envia) e teste real só para um ID do Discord:
sudo systemd-run --wait --pipe -p EnvironmentFile=/etc/prisma-routine.env -p DynamicUser=yes \
  /usr/bin/python3 -I /opt/prisma-routine/prisma_routine.py --job semana --dry-run
sudo systemd-run --wait --pipe -p EnvironmentFile=/etc/prisma-routine.env -p DynamicUser=yes \
  /usr/bin/python3 -I /opt/prisma-routine/prisma_routine.py --job semana --only-user 1570233296648937472
journalctl -u prisma-semana.service -n 50
```

### Bot de melhorias (P20)

Com `--job melhorias`, o mesmo script roda todo dia às **01:00 (America/Sao_Paulo)** pelo timer `prisma-melhorias.timer`, depois da rotina diária. Lê no `state.db` do Hermes, em modo só leitura, as conversas do Discord do dia anterior e separa três sinais:

- erro técnico: ferramenta com `"ok": false` ou `error`, ou turno que falhou;
- recusa ou "não consigo" do assistente;
- pedido repetido ou reclamação logo depois de uma resposta.

Só esses trechos vão ao Haiku. Antes, o script corta cada trecho e tira menções, IDs, e-mails e links. O Haiku agrupa os casos e propõe até 8 melhorias, e cada uma vai numa DM para Iago (`IMPROVEMENTS_DM_USER_ID`), sem trecho da conversa nem autor. Aprovar é reagir com ✅; nada é aplicado automaticamente. Sem casos, não há DM. O `#prisma-operacao` recebe uma linha com a contagem.

**Registro (P41c).** Cada melhoria fica registrada no Prisma (tabela `ai_improvements`, pelo `ai-gateway` com o `ROUTINE_SECRET`) com um código `M-AAAAMMDD-n` (dia das conversas e posição na DM):

1. Antes de tudo, mesmo num dia sem casos, a rotina lê as registradas (`routine_improvements_open`) e confere o ✅ de Iago nas mensagens das propostas e aprovadas dos últimos 30 dias. Iago aprovou quando há um ✅ além do do bot. A mudança vai para `routine_sync_improvements`: proposta vira aprovada, e a retirada do ✅ desfaz só a aprovação feita assim. Mensagem apagada fica como está.
2. O Haiku recebe as registradas (código, status, título e começo da proposta). Quando uma causa já está coberta, ele devolve o código em vez de repetir. A repetição só soma ocorrência: as que não foram descartadas aparecem no cabeçalho da DM ("Voltaram a aparecer"), e as que aguardam ✅ vão com o link da mensagem original.
3. As novas são gravadas antes do envio (`routine_save_improvements`), e cada mensagem começa com o código (`**M-20261216-1 · título**`). Depois do envio, os IDs das mensagens e as repetições vão para o registro. Se o dia já estava registrado (reexecução), a DM não sai de novo. Desde a P41d, um dia que já tem melhorias registradas nem chama o Haiku, e assim a reexecução não soma as repetições de novo (com `--dry-run`, a simulação segue). O Haiku só vê as registradas de dias anteriores ao analisado. Limite: num dia sem melhoria nova (só repetições), nada fica registrado com a data dele, e uma reexecução ainda somaria as repetições de novo; para conferir um dia que já rodou, use só `--dry-run`.
4. `--dry-run` lê o registro e confere o ✅, mas não grava nem envia nada.

O andamento depois da aprovação (no roadmap, concluída, descartada) é marcado pelo assistente na DM, com prévia e ✅ (P41d: `prisma_ver_melhorias` e `prisma_atualizar_melhorias`, plugin 0.31.0).

**Importação do histórico (uma vez).** `--job melhorias-importar --desde 2026-11-30` lê a DM do bot com Iago, do mais novo para o mais antigo, até a data. Registra as melhorias que o bot mandou antes da P41c, com o ✅ de cada uma. Guarda só as mensagens do próprio bot no formato do P20; o resto da conversa não é guardado nem logado. Dia já registrado é pulado, e um dia com dois cabeçalhos (reexecução) fica com o último. Com `--dry-run`, só conta.

```bash
sudo systemd-run --wait --pipe -p EnvironmentFile=/etc/prisma-routine.env -p Environment=IMPROVEMENTS_DM_USER_ID=1570233296648937472 \
  -p ProtectSystem=strict /usr/bin/python3 -I /opt/prisma-routine/prisma_routine.py --job melhorias-importar --desde 2026-11-30 --dry-run
```

O serviço roda como root só com a capacidade `CAP_DAC_READ_SEARCH`, que lê a pasta 0700 do Hermes mas não escreve em arquivo de outro usuário. O uid 10000, dono da pasta, não tem entrada no `passwd` do host, então o systemd não consegue usá-lo. O sistema de arquivos inteiro fica só leitura (`ProtectSystem=strict`).

```bash
sudo systemctl enable --now prisma-melhorias.timer    # liga o agendamento
# simulação (imprime as melhorias, não grava nem envia), para um dia qualquer:
sudo systemd-run --wait --pipe -p EnvironmentFile=/etc/prisma-routine.env -p CapabilityBoundingSet=CAP_DAC_READ_SEARCH -p ProtectSystem=strict \
  /usr/bin/python3 -I /opt/prisma-routine/prisma_routine.py --job melhorias --date 2026-11-30 --dry-run
journalctl -u prisma-melhorias.service -n 50
```

### Movimento do projeto no canal (P31)

Com `--job movimento`, o mesmo script posta no canal do Discord de cada projeto ativo com canal o movimento das tarefas, numa mensagem montada no código, sem LLM. Os números vêm do `ai-gateway` (`routine_project_movement`, só leitura).

- **Diária** (`prisma-movimento-dia.timer`, **terça a sexta às 08:00**, `--period dia`): o dia anterior. Só posta no projeto que teve tarefa criada ou concluída nesse dia.
- **Semanal** (`prisma-movimento-semana.timer`, **segunda às 08:00**, `--period semana`): segunda a domingo da semana anterior. Posta no projeto com qualquer item. Segunda não tem diária.
- Conteúdo: concluídas e criadas no período, atrasadas (abertas com prazo antes de hoje) e a linha "Abertas sem responsável: N · sem prazo: M". Canceladas ficam fora. Responsável é o primeiro nome do perfil ou o responsável do cliente. Cada lista mostra até 10 itens e "e mais N"; com títulos longos, as listas encolhem até a mensagem caber em 1.900 caracteres. Termina com o link do projeto no Prisma.
- Canal com vários projetos (I1) recebe uma mensagem por projeto. Canais em `ROUTINE_IGNORE_CHANNELS` ficam fora. A mensagem não marca ninguém (`allowed_mentions` vazio).
- Relatório em `#prisma-operacao`: projetos postados, sem movimento, ignorados e falhas.

```bash
sudo systemctl enable --now prisma-movimento-dia.timer prisma-movimento-semana.timer
# simulação (imprime as mensagens, não posta) e teste real só para um projeto:
sudo systemd-run --wait --pipe -p EnvironmentFile=/etc/prisma-routine.env -p DynamicUser=yes \
  /usr/bin/python3 -I /opt/prisma-routine/prisma_routine.py --job movimento --period semana --dry-run
sudo systemd-run --wait --pipe -p EnvironmentFile=/etc/prisma-routine.env -p DynamicUser=yes \
  /usr/bin/python3 -I /opt/prisma-routine/prisma_routine.py --job movimento --period dia --only-project <UUID>
journalctl -u prisma-movimento-dia.service -n 50
```

### Custo da IA por pessoa (P42b)

Com `--job custo`, o mesmo script roda todo dia às **07:30 (America/Sao_Paulo)** pelo timer `prisma-custo.timer` e manda a Iago e a Maria Clara, por DM, o custo do dia anterior por pessoa. Não usa LLM.

- **Quem recebe (P48, 10/12/2026).** `COST_DM_USER_IDS` no `prisma-custo.service`: IDs do Discord separados por vírgula, hoje Iago e Maria Clara, os dois com a mesma mensagem. Sem a variável, vale `IMPROVEMENTS_DM_USER_ID` (só Iago, como até a P48). Um ID que não seja número interrompe o job antes de enviar. Se uma DM falhar (por exemplo, a pessoa bloqueou mensagens do bot), as outras saem, e o serviço termina com erro.

- **Fonte.** O livro de uso que o plugin grava (P42a, `data/prisma/uso/AAAA-MM-DD.jsonl`), aberto só para leitura. A pessoa é o autor da mensagem, gravado em cada linha. Chamada em segundo plano sem autor é atribuída ao dono da sessão no `state.db`; sem sessão conhecida, vai para "Sem pessoa identificada". O nome vem do livro (nome no Discord) ou, se faltar, da API do Discord (apelido no servidor).
- **Preço.** Tabela `PRICES` no script, em US$ por milhão de tokens: `claude-sonnet-5-5` 2/10 com leitura de cache 0,10; `claude-opus-5-5` 4/20 e 0,20; `claude-haiku-5-5` 0,10/0,50 e 0,01; `gpt-4o-transcribe` 2,50/10 no texto e 6 no áudio. A escrita de cache custa 2× a entrada na conversa (o Hermes grava com validade de 1 h no Discord) e 1,25× no trabalho com arquivo e nas auxiliares (5 min). Modelo fora da tabela aparece no fim da DM com os tokens, sem entrar no total. É uma estimativa: o valor cobrado está no console da Anthropic e da OpenAI. Ao mudar preço ou modelo, atualize a tabela.
- **DM.** Total do dia por tipo (conversa, arquivos, voz, auxiliares); cada pessoa, da mais cara para a mais barata, com conversa, número de trabalhos com arquivo, custo e média por trabalho e falhas; os 5 trabalhos com arquivo mais caros, com hora, canal, arquivos gerados, rodadas e resultado. Dia sem uso vira uma linha só. Se o arquivo do dia não existir, a DM avisa para conferir o plugin.
- **`#prisma-operacao`.** Só a contagem de pessoas, de trabalhos e de DMs enviadas (e falhas), sem valores nem nomes.
- **Endurecimento.** O mesmo do bot de melhorias: root só com `CAP_DAC_READ_SEARCH` e sistema de arquivos só leitura.

```bash
sudo systemctl enable --now prisma-custo.timer        # liga o agendamento
# simulação (imprime a DM, não envia) e o dia em curso, marcado como parcial, por DM só a Iago (--only-user):
sudo systemd-run --wait --pipe -p EnvironmentFile=/etc/prisma-routine.env -p CapabilityBoundingSet=CAP_DAC_READ_SEARCH -p ProtectSystem=strict   /usr/bin/python3 -I /opt/prisma-routine/prisma_routine.py --job custo --date 2026-12-07 --dry-run
sudo systemd-run --wait --pipe -p EnvironmentFile=/etc/prisma-routine.env -p CapabilityBoundingSet=CAP_DAC_READ_SEARCH -p ProtectSystem=strict   /usr/bin/python3 -I /opt/prisma-routine/prisma_routine.py --job custo --date "$(TZ=America/Sao_Paulo date +%F)" --parcial --only-user 1570233296648937472
journalctl -u prisma-custo.service -n 50
```

