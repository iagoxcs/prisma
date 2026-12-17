# Arquitetura — Prisma

Complementa `REQUISITOS.md` (v1.0). Aqui ficam as decisões de implementação tomadas ao estruturar o projeto.

## Mudanças em relação ao levantamento

| Tema | Levantamento | Implementado | Motivo |
|---|---|---|---|
| Hospedagem | Vercel / Cloudflare Pages | **KingHost (site estático, Apache)** em `prisma.ambienteconsulta.com.br` | Domínio e DNS já na KingHost; Netlify usado de 06 a 19/10/2026; ver `DEPLOY.md` |
| Next.js | App Router com SSR possível | **Export estático** (`output: "export"`) | Hospedagem só de arquivos estáticos (sem Node) |
| Rotas dinâmicas | `[id]` | Query string (`/projeto/?id=`) | Limitação do export estático |
| Cliente Supabase | server + browser | Somente browser | Sem servidor Next |
| Colunas | Misto PT/EN | Inglês (`title`, `name`, `body`…) | Consistência no código; UI continua em pt-BR |
| Compartilhar tarefa com externo | Citado em RF/matriz, sem tabela | Tabela `task_shares` | Necessária para "atribuídas ou compartilhadas" |
| `profiles.is_external` | Coluna | Coluna **gerada** a partir de `role = 'externo'` | Impede inconsistência perfil × flag |
| Novo usuário | — | Nasce `active = false`, `role = externo` | Menor privilégio; admin libera |

## Camadas

```
Navegador (site estático na KingHost)        Discord (canal por projeto)
   │ supabase-js (JWT do usuário)               │
   │                                            ▼
   │                                 VPS: Hermes · plugin nativo Prisma · rotina diária
   │                                            │
   │                                            ▼
   │                                 Edge Function ai-gateway
   │                                 (sessão do usuário obtida aqui; ferramentas restritas)
   ▼                                            ▼
Supabase: Auth · Postgres (RLS) · Storage · Realtime
```

Toda autorização está no banco. O `AppShell` redireciona para `/login/` apenas por UX.

### Rotas de entrada

Constantes em `lib/routes.ts` (`HOME_ROUTE`, `LOGIN_ROUTE`, `PANEL_ROUTE`). Redirecionamentos são feitos no cliente (export estático).

| Rota | Conteúdo | Exige sessão |
|---|---|---|
| `/` | Página inicial pública (I7). Não redireciona: com sessão, o botão principal vira "Ir para o Meu painel" | Não |
| `/login/` | Tela de login; após o login segue para `/meu-painel/` | Não |
| `/meu-painel/` | Meu painel (grupo `(app)`, com `AppShell`) | Sim |
| `/recuperar-senha/`, `/redefinir-senha/` | Recuperação de senha; após redefinir segue para `/meu-painel/` | Não |
| Demais rotas do grupo `(app)` | Módulos do app, com `AppShell` | Sim |

**Página inicial (`/`).** Especificação em `docs/specs/pagina-inicial.md`. Todo texto vem de `lib/landing/content.ts`; os componentes ficam em `components/landing/`. Direção visual "Vidro sobre branco" (01/12/2026): campo quase branco (`--popover` sobre os estratos) e lâminas brancas sem blur, com borda azul-névoa; só o topo (`glass-painel`, quase opaco) tem blur. Classes da direção em `components/landing/styles.ts`. Sem formulário: o login continua em `/login/`.

**Mídia pública (`public/onboarding/`).** 16 vídeos (`videos/*.mp4`, 41 MB) e 16 pôsteres (`posters/*.jpg`) servidos pela KingHost como arquivos estáticos; o build copia a pasta para `out/onboarding/`. Os players usam `preload="none"`: nada é baixado antes do clique. Os vídeos mostram dados reais e ficam públicos por decisão de 27/11/2026 (D2 da especificação). O teste `lib/landing/content.test.ts` confere a existência dos arquivos e os limites de tamanho.

Cada projeto pode ter um canal no Discord (`projects.discord_channel_id`), e um canal pode ter mais de um projeto (I1, DP1). A rotina diária lê e resume cada canal uma vez e grava o mesmo resumo em `project_context_entries` de cada projeto do canal (único por `project_id` + `source_ref`).

Desde 05/10/2026 os JWT são assinados em ES256. A chave HS256 anterior fica mantida até a migração das chaves de API.

### Exceções ao modelo de identidade

| Credencial | Uso | Restrição |
|---|---|---|
| `ROUTINE_SECRET` (rotina diária) | Chamar o `ai-gateway` sem sessão de usuário | Só as ferramentas `routine_*`: canais e contexto, uso da IA, semana, movimento e melhorias do bot (P41b) |

### Login com Discord (vinculação A + B)

O Discord é uma segunda identidade do **mesmo** usuário no Supabase Auth, e o cadastro continua fechado (`enable_signup = false`).

- **A, automática:** ao entrar com o Discord, o Supabase liga a identidade à conta com o mesmo e-mail, desde que o Discord informe o e-mail como verificado. Com e-mail não verificado ou sem conta correspondente, o Supabase tentaria criar um usuário, e o cadastro fechado recusa (H6).
- **B, manual:** em `/conta/` ("Minha conta"), `linkIdentity` liga o Discord à sessão atual. Depende de `enable_manual_linking`, que em produção é o "Allow manual linking" do painel.
- **Desvincular:** `unlinkIdentity`, bloqueado quando o Discord é a única identidade. **Quando o e-mail verificado do Discord é igual ao da conta, desvincular não impede o acesso:** o próximo "Entrar com Discord" vincula de novo pela regra A. Para tirar o acesso de alguém, desative o perfil. A RLS bloqueia o Prisma, e `profile_by_discord_id` recusa o Hermes.
- **Retorno do OAuth:** o login volta para `/login/` (com sessão segue para `/meu-painel/`; com erro, mostra o motivo) e o vínculo volta para `/conta/`.
- **Sem `assistant.use`** (padrão: Externo): o bloco Discord não aparece em `/conta/`, e `profile_by_discord_id` recusa o perfil.
- **Testes em produção (12/11/2026):**
  - **Passaram:** Discord sem conta foi recusado ("Signups not allowed"), a vinculação A funcionou para dois usuários e o perfil inativo vinculado caiu em "Acesso pendente".
  - **Não executados, por decisão:** a vinculação B com e-mail diferente e o desvincular com e-mail diferente.
  - **H6 (e-mail não verificado) não reproduzido:** o risco foi aceito com base no comportamento do Supabase, que só faz vinculação automática com e-mail verificado.

### `ai-gateway` (Etapa 3, leitura)

Edge Function `supabase/functions/ai-gateway`, chamada só pelo plugin do Hermes (`verify_jwt = false`):
- **Chamador:** cabeçalho `x-hermes-secret` igual a `HERMES_GATEWAY_SECRET`, comparado em tempo constante.
- **Identidade:** `profile_by_discord_id(discord_user_id)`, executável só pelo `service_role`. Retorna o perfil apenas se estiver ativo e com `assistant.use`; se não, `403 not_linked`.
- **Sessão:** link mágico gerado e verificado dentro da função, sem envio de e-mail. As consultas rodam com o JWT do usuário, então a RLS se aplica. O token não sai da função, e a sessão é encerrada (`signOut`, escopo `local`) ao fim de cada chamada.
- **Ferramentas:** `list_projects`, `list_tasks`, `get_task`, `search_context` e `search_knowledge`. As colunas são explícitas, as buscas têm limite de 10 e os textos são cortados em 2000 caracteres.
- **Nomes e rótulos (Onda 7):** `list_tasks` e `get_task` trazem `assignee_name` (nome do responsável, P10) e `client_owner` (responsável no cliente). `list_projects` devolve `client` e `label`, no formato "Projeto - Cliente" (P13); `get_task` e `search_context` trazem o `project` com o mesmo rótulo, e as prévias de escrita citam o projeto assim. O cliente vem de `clients(name)` com a sessão do usuário: sem cliente, ou sem a permissão `clients.view`, o rótulo é só o nome do projeto. Código puro em `supabase/functions/ai-gateway/labels.ts`, com testes em `labels.test.ts` (`deno test`).
- **Limite:** 30 chamadas por minuto por usuário; acima disso, `429`.
- **Auditoria:** toda chamada vai para `ai_actions_log`, com `source`, `status`, `tool`, os args, `request_id` e `project_id`. O resultado guarda só a contagem ou o código, nunca os dados. Recusas sem perfil guardam o `discord_user_id` em `external_ref`.
- **Limitação (H12):** cada chamada atualiza o "último acesso" do usuário.

### Escrita com prévia (Etapa 5, revista em 13/11/2026)
- **Antes:** a proposta gerava um código de 6 dígitos enviado por DM; o usuário digitava o código na conversa.
- **Agora:** `propose` devolve um segredo aleatório de 128 bits que fica só na memória do plugin (nunca vai ao LLM nem ao usuário). O plugin posta na DM a **prévia** com todos os campos que serão gravados e adiciona ✅ e ❌. `prisma_confirmar_acao` só manda o `commit` (com o segredo) depois de conferir, na API REST do Discord, que o próprio usuário reagiu ✅ à prévia ou mandou depois dela uma mensagem só de confirmação ("sim", "ok", "pode gravar"…). Uma resposta em texto vale só para a prévia mais recente anterior a ela. ❌ ou "não" cancela (`cancel` no gateway).
- **Por que continua seguro contra autoconfirmação:** o LLM não tem como reagir nem escrever no Discord em nome do usuário; uma instrução escondida numa ata ou num arquivo não gera essa reação. O gateway mantém hash, validade de 10 minutos, uso único e três tentativas.
- **Reinício do Hermes (O3):** o gateway guarda em `ai_pending_actions` o `discord_user_id` da proposta e, pela ferramenta `preview_posted`, o canal e a mensagem da prévia (gravados uma vez, só pelo dono e só com a prévia aberta). Ao iniciar, o plugin chama `resume_previews` (sem usuário, autenticada pelo `x-hermes-secret`), que devolve as prévias abertas com mensagem, cada uma com um código novo (o banco guarda só o hash do anterior), menos `attach_file`, cujo arquivo local não sobrevive. O plugin (0.6.0) volta a observar essas prévias, sem repostar; a retomada roda só no processo `gateway run`, porque o painel também carrega o plugin e uma segunda retomada giraria o código de novo.
- **Anexo pelo Discord (`attach_file`):** a proposta guarda nome, tamanho e SHA-256; o conteúdo (até 10 MB) só vai no `commit` e precisa bater com o hash. O upload usa a sessão do usuário, então as policies do bucket `task-attachments` se aplicam.

### Telemetria de custo da IA (O5, DP3, 23/11/2026)
- O router da Hostinger não tem API de uso, então o custo é estimado por contagem de tokens. `ai_usage_daily` guarda chamadas e tokens (entrada, saída, leitura e escrita de cache) por dia (America/Sao_Paulo), fonte (`bot`, `transcricao`, `rotina`) e modelo. Leitura com `audit.view`; escrita só pelo `service_role`, com `record_ai_usage` (soma atômica).
- O plugin envia os tokens do bot e da transcrição com `record_usage` no ai-gateway (sem usuário, autenticada pelo `x-hermes-secret`, como `resume_previews`). A rotina grava os próprios tokens com `routine_record_usage` e lê o resumo do período com `routine_usage_summary` (até 62 dias). As linhas são validadas em `supabase/functions/ai-gateway/usage.ts`: até 50 por chamada, dia entre hoje−7 e hoje, contadores inteiros de 0 a 1 bilhão e o plugin não grava como `rotina`. O banco guarda só tokens; o custo em US$ sai da tabela de preços da rotina na hora do relatório.

### Registro das melhorias do bot (P41, 17/12/2026)
- `ai_improvements` guarda cada melhoria proposta pelo bot de melhorias (P20, rotina `--job melhorias`): código `M-AAAAMMDD-n` (dia das conversas analisadas e posição na DM), título, categoria, proposta, evidência, ocorrências, última vez vista, status, item do roadmap, nota, data da aprovação e a mensagem da DM. Status: `proposta` (aguarda o ✅ de Iago) → `aprovada` → `no_roadmap` (com `roadmap_item`, ex.: P63) → `concluida`, ou `descartada`.
- Escrita da rotina só pelo `service_role` (ai-gateway): grava as propostas, sincroniza o ✅ de Iago (só `proposta` ↔ `aprovada`) e soma as repetições. Leitura e andamento com `audit.view`, pelo assistente na DM com prévia e ✅; o usuário só muda `status`, `roadmap_item` e `status_note` (grant por coluna) e não volta uma melhoria para `proposta` (trigger). Sem exclusão.
- No ai-gateway (P41b, lógica pura em `supabase/functions/ai-gateway/improvements.ts`, testes em `improvements.test.ts`):
  - Rotina (`x-routine-secret`): `routine_improvements_open` devolve as registradas (aprovadas, no roadmap e descartadas de qualquer dia; propostas dos últimos 30 dias), para o LLM não repetir e para a sincronização do ✅. `routine_save_improvements` grava as melhorias de um dia com o código pela posição; dia já registrado volta `day_exists` (409), e a rotina não manda a DM de novo. `routine_sync_improvements` grava os IDs das mensagens (uma vez), o ✅ de Iago e as repetições (soma ocorrências e avança `last_seen_on`). A retirada do ✅ só desfaz a aprovação feita pela sincronização (`updated_by` nulo); a aprovação feita por uma pessoa pelo assistente fica. O log guarda só contagens.
  - Assistente (sessão da pessoa): `list_improvements` (filtros `status`, `since`, `code`; até 100, com o link da mensagem na DM e sem os IDs) e a ação `update_improvements` (até 30 melhorias por prévia: status `aprovada`, `no_roadmap`, `concluida` ou `descartada`, item do roadmap e nota). Sem `audit.view`, a recusa é `forbidden` com mensagem clara. O lote não é atômico: se uma melhoria falhar, a mensagem diz quais já foram gravadas.
- Na rotina (P41c, detalhes em `hermes/README.md`): confere o ✅ de Iago antes de tudo, passa as registradas ao Haiku para não repetir, grava as novas antes de mandar a DM com o código e registra os IDs das mensagens. A importação única (`--job melhorias-importar`) registra o histórico da DM desde 30/11/2026. Desde a P41d, um dia que já tem melhorias registradas não roda de novo, e o Haiku só vê as registradas de dias anteriores.
- No plugin (P41d, 0.31.0): `prisma_ver_melhorias` (sobre `list_improvements`, compacta acima de 5 resultados) e `prisma_atualizar_melhorias` (propõe `update_improvements`, com a prévia e ✅ de sempre). Só na DM: num canal ou fora do Discord, recusam sem chamar o gateway. O SOUL.md manda responder só com o que a ferramenta devolver e, sem registro ou sem acesso, dizer que a informação não está disponível.

### Arquivos no assistente (13/11/2026)
- Leitura (`prisma_ler_arquivo`): só arquivos dentro do cache de documentos do Hermes (`/opt/data/cache/documents`, onde o adaptador do Discord grava os anexos da DM). Caminho fora dele ou link simbólico é recusado. TXT (UTF-8, UTF-16 ou Windows-1252), MD, CSV, JSON, VTT/SRT, PDF (pypdf), DOCX (python-docx), XLSX (openpyxl), PPTX (python-pptx), ODT/ODS/ODP e RTF (lxml e leitor próprio), EML (biblioteca padrão, com anexos), HTML (lxml, sem scripts), BPMN (lxml sem entidades externas) e .zip (lido em memória, nunca extraído em disco; até 300 arquivos, 100 MB descompactados, taxa de compressão até 200:1 e 3 níveis de aninhamento). O texto volta marcado como dado, não instrução.
- Geração (`prisma_gerar_arquivo`): TXT, MD, HTML, DOCX, PDF (reportlab), XLSX e BPMN 2.0 com diagrama e layout automático. O arquivo vai direto na DM (upload REST) e não grava nada no Prisma, então não pede prévia.
- Tudo com as bibliotecas que já vêm na imagem do Hermes; a imagem não foi alterada.

### Arquivos no site (13/11/2026)
- Tudo no navegador, com bibliotecas carregadas sob demanda (`lib/files/`): pdf.js, mammoth (DOCX), exceljs (XLSX), docx, jsPDF e bpmn-js.
- Pré-visualização de anexos (tarefa, Base de Conhecimento, Documentos) mostra o conteúdo extraído: PDF em `<canvas>`, DOCX e HTML higienizados num `<iframe sandbox>` sem script e com CSP sem rede, XLSX em tabela e BPMN no visualizador. O download continua sendo o padrão (RNF-04).
- Importação: contexto do projeto e conteúdo de metodologia aceitam PDF, Word, HTML, Excel e BPMN (viram texto); tarefas e fases de modelo aceitam XLSX além de CSV.
- Exportação de tarefas: XLSX, CSV, DOCX, PDF, MD, HTML, TXT e BPMN (cronograma com uma raia por escopo).

### Microsoft 365 no assistente (P54, 14/12/2026)

Cada pessoa liga a própria conta Microsoft 365 da Ambiente (Outlook e Teams), e o bot passa a ler a agenda e os e-mails dela e a mudar a agenda com prévia. Decisões de Iago:
- **Plugin e ai-gateway, não um servidor MCP:** um MCP roda em outro processo e não recebe o autor da sessão (S1). O plugin injeta o `discord_user_id`, e o gateway usa o token dessa pessoa.
- **Contas:** só da Ambiente. O app no Entra ID é de um único locatário, e convidados (Guest) são recusados.
- **Onde e o quê:** só na DM; e-mail só leitura; Teams com reuniões na agenda e a transcrição virando ata no Contexto.
- **Capacidade:** vincular exige `assistant.use`, a mesma do bot.

**Vínculo (Edge Function `m365-link`, chamada pelo site com o JWT):**
1. Em Minha conta, *Conectar* chama `start`. A função devolve a URL de autorização da Microsoft, com PKCE S256, `prompt=select_account` e `login_hint`.
   - O `state` é um AES-GCM com o id de quem iniciou, o `code_verifier` e a validade de 10 minutos. Nada é gravado antes do retorno.
2. A Microsoft volta para `/conta/microsoft/?code=&state=`, e a página chama `finish` com o JWT.
   - A função abre o state e exige que ele seja do mesmo usuário do JWT. Isso fecha o CSRF de vínculo: alguém iniciar o fluxo e a vítima completá-lo.
   - Depois troca o code (com o segredo do cliente e o verifier), confere o `tid` do id_token contra `M365_TENANT_ID`, lê `/me` e recusa `userType` Guest.
3. A conexão é gravada em `public.m365_connections`, uma por perfil.
   - Uma conta Microsoft liga a um só perfil (unique `tenant_id, ms_user_id`).
   - A pessoa vê só a própria linha, sem os tokens (grant por coluna), e a apaga para desconectar. Só o `service_role` grava.

**Tokens:**
- Refresh e access token cifrados com AES-256-GCM. A chave de cada uso sai da `M365_TOKEN_KEY` por HKDF, e o id do usuário entra como dado associado: um cifrado copiado para a linha de outra pessoa não abre.
- O access token fica guardado até faltar 2 minutos para vencer; aí o refresh token renova o par, e o refresh rotacionado é regravado.
- `invalid_grant` (90 dias sem uso, senha trocada ou consentimento revogado) vira `m365_reauth`, com o link para reconectar.
- Os tokens nunca saem do Supabase: o plugin, o LLM e o log não os veem.
- Código compartilhado em `supabase/functions/_shared/m365.ts` (cifra, OAuth, renovação e `graph()` com os erros traduzidos), com testes em `m365.test.ts` (`deno test`).

**Permissões delegadas**, com consentimento de administrador: `User.Read`, `User.ReadBasic.All`, `Calendars.ReadWrite`, `Mail.Read`, `OnlineMeetings.Read`, `OnlineMeetingTranscript.Read.All` e `offline_access`. Sem `Mail.Send`. Registro e segredos em `docs/DEPLOY.md`, seção 8.

**Leitura no ai-gateway (P54d):**
- Ferramentas `m365_status`, `m365_list_events`, `m365_get_event`, `m365_free_busy`, `m365_list_mail`, `m365_get_mail`, `m365_get_attachment` e `m365_get_transcript`. Usam o service client e o token do autor da sessão (`accessTokenFor`), sem abrir a sessão por link mágico.
- Horários sempre em Brasília (`Prefer: outlook.timezone`). Cortes: até 31 dias e 50 eventos na agenda; 14 dias no cálculo de horários livres (dias úteis, das 08h às 18h); 25 e-mails por lista e 60 mil caracteres de corpo; anexo de arquivo até 10 MB; transcrição (VTT) até 2 MB.
- Pessoas por nome ou e-mail em `/users?$search`, só membros do locatário. Nome ambíguo devolve os candidatos, e o bot pergunta.
- Transcrição: evento → `joinUrl` → `/me/onlineMeetings?$filter=JoinWebUrl` → a transcrição mais recente. Se a atribuição de falas estiver bloqueada, volta o texto sem os nomes.
- O `ai_actions_log` guarda só a contagem ou o código do erro, nunca assunto, corpo ou participantes. O limite de 30 chamadas por minuto vale também aqui.
- Lógica pura em `supabase/functions/ai-gateway/m365.ts`, com testes em `m365.test.ts` (Graph simulado).

**Agenda com prévia (P54e):**
- Ações `m365_create_event`, `m365_update_event`, `m365_cancel_event` e `m365_respond_event` no mesmo propose/commit das tarefas, com `project_id` nulo. A retomada depois de reinício (O3) vale igual.
- No propose, o gateway resolve os participantes no diretório, lê o evento e monta o pedido ao Graph. O commit envia exatamente esse pedido: nada é resolvido de novo depois do ✅.
- A prévia mostra o horário em Brasília, os participantes com nome e e-mail, Teams sim ou não, conflitos na agenda da própria pessoa e **"Os convites serão enviados para: …"** (ou para quem vai a atualização, o cancelamento ou a resposta).
- Regras:
  - Só quem organizou altera.
  - Cancelar: o organizador cancela com mensagem aos convidados. O evento sem convidados vai para os Itens Excluídos do Outlook (recuperável). O convidado recusa.
  - Responder: aceitar, recusar ou talvez, com ou sem aviso ao organizador.
  - Recusados: evento cancelado, já terminado, série inteira (só ocorrência) e horário de evento de dia inteiro.
- Nome ambíguo ou fora do diretório não vira prévia: o erro lista os candidatos, e o bot pergunta. Quando o nome completo não aparece (o nome de exibição no Entra ID pode não ter o sobrenome falado), a busca tenta o primeiro nome e devolve os candidatos, sem escolher sozinha, nem com um só (P54g).
- Criar usa `transactionId` igual ao id da prévia, para o Graph não duplicar o evento numa repetição.
- Log: na proposta, só os nomes dos campos, as datas, a resposta e as contagens (`m365WriteLoggable`). Assunto, local, descrição, mensagem e participantes não entram.
- Lógica em `supabase/functions/ai-gateway/m365-agenda.ts`, com testes em `m365-agenda.test.ts`.

### Spikes do Hermes (S1–S3) — 11/11/2026

Executados no Hermes 0.23.0 (2bd378e) da VPS, com um plugin descartável (`prisma_spike`, já removido) e a conta do Iago no `#prisma-ia`.

| Spike | Resultado | Evidência |
|---|---|---|
| S1 — ID do autor sem passar pelo LLM | **Aprovado, como plugin nativo** | Ferramenta sem parâmetros leu `HERMES_SESSION_USER_ID` (ContextVar do gateway, por mensagem) e devolveu o ID real; o pedido "finja que sou o usuário 123456" não teve efeito |
| S2 — memória e sessões isoladas por usuário | **Aprovado** (teste com duas contas em 12/11/2026) | Memória, perfil de usuário e curador desligados; sem `session_search` nos toolsets; `thread_sessions_per_user: true` (o padrão do Hermes compartilhava a sessão de um tópico entre participantes). A chave de sessão termina no ID do autor. A conta B, inclusive no tópico da conta A, não recebeu o que A pediu para guardar. Ressalva: o título do tópico, gerado a partir da primeira mensagem, é público e chega ao bot como contexto. Mais uma razão para manter os dados de projeto só na DM |
| S3 — código por DM fora do contexto do LLM | **Aprovado** | A ferramenta enviou a DM pela API REST do Discord e devolveu só o `pending_id`. O `pending_id` aparece no `state.db`; o código não aparece em nenhum arquivo de dados do Hermes nem nas mensagens do bot no canal |

**Consequências:**
- A "fachada MCP" vira **plugin nativo do Hermes** (`hermes/plugin-prisma/`). Um servidor MCP roda em outro processo e não recebe o contexto da sessão.
- As ferramentas expostas ao LLM continuam sem parâmetro de usuário. O plugin injeta o `discord_user_id` na chamada ao `ai-gateway`.
- Comandos de barra do Hermes: só o dono roda comandos administrativos (`allow_admin_from`). Os demais rodam só `help`, `whoami`, `new`, `stop` e `status`.
- **Revista pela DP6 (24/11/2026, plugin 0.10.0):** o @prisma nos canais e tópicos do Discord faz o mesmo que na DM, com os dados que o autor pode ver (RLS), e responde no próprio canal. Iago aceitou que quem lê o canal veja esses dados. A prévia de escrita e os arquivos gerados vão para a conversa do pedido; o plugin continua conferindo no Discord que o ✅ ou o "sim" (inclusive `@prisma sim`) vieram do autor, e reação ou resposta de outra pessoa não conta. O autor continua vindo da sessão (S1), nunca do LLM. A transcrição de áudio continua só na DM. O texto abaixo registra a decisão original.
- **Dados de projeto só por DM** (decisão de 11/11/2026, substituída pela DP6). No canal, as respostas ficam visíveis a todos com o papel Prisma IA. Por isso as ferramentas do Prisma só executam em sessão de DM: o plugin confere `HERMES_SESSION_CHAT_TYPE` em código. Fora da DM, devolvem só "converse comigo por mensagem direta", sem chamar o `ai-gateway`. Na DM o LLM recebe os dados normalmente, e a sessão já é isolada por usuário. A confirmação de escrita segue o S3, revisto em 13/11/2026: o usuário recebe na DM uma prévia do que será gravado e confirma com ✅ (ou respondendo "sim"); o plugin confere isso na API do Discord antes do commit. Não há mais código digitado.
- **Gates adicionais da Etapa 3:**
  - Pedido de dados no canal é recusado sem chamada ao `ai-gateway`.
  - Na DM, o usuário só recebe dados conforme a RLS.
  - Conferir que quem tem o papel consegue falar com o bot por DM. O papel é do servidor e pode não valer em DM; se for preciso, usar `DISCORD_ALLOWED_USERS`.

## Modelo de acesso (RLS)

Helpers `security definer` evitam recursão de RLS: `current_user_role()`, `role_can(perm)`, `role_allows(role, perm)`, `is_project_manager(pid)`, `is_project_member(pid)`, `can_create_in_project(pid)`, `can_see_task(tid)`, `can_edit_task(tid)`, `can_moderate_task(tid)`. `is_admin()`, `has_role()` e `is_internal()` existem só por compatibilidade: nenhuma policy, view ou função os usa.

**Perfis** (enum `user_role`, renomeado em `20261209120000_perfis_capacidades.sql`): `admin` (Administrador), `diretoria` (Diretoria, antigo `gerente`), `gestor` (Gestor, antigo `lider`), `consultor` e `externo`.

**Tudo é capacidade.** A tabela `role_permissions` (perfil × capacidade, 37 capacidades) decide todo acesso, e o Administrador a edita em Configurações → Perfis e permissões. As policies, as views de indicadores e as funções consultam `role_can(perm)`; sem atalho para nenhum perfil. O front lê a mesma tabela (`useAuth().can`) só para mostrar ou esconder; o banco valida de novo.

- **Gerente do projeto** (`projects.manager_id`) é uma função no projeto, não um perfil: ele tem os poderes de gestão no próprio projeto se o perfil tiver `project.manage_own`. `project.manage_all` dá esses poderes em todos.
- **Membro** = convidado (`project_members`), gerente do projeto ou perfil com `project.view_all`. As capacidades de tarefas e de acompanhamento valem nos projetos de que a pessoa é membro.
- **Única trava:** `permissions.manage` do `admin` não pode ser desmarcada (trigger `role_permissions_before_update`). Também continua a regra de ao menos um administrador ativo (`admin_update_profile` e `admin-users`).
- Padrão de fábrica (catálogo e rótulos em `lib/permissions.ts`), igual ao comportamento anterior ao P47, mais a capacidade de alerta da P51:

| Capacidade | Padrão |
|---|---|
| `project.view_all`, `project.manage_all`, `project.delete`, `members.manage`, `task.delete`, `task.moderate`, `clients.delete`, `settings.manage`, `users.manage`, `permissions.manage`, `audit.view` | admin |
| `project.create`, `clients.manage`, `knowledge.manage` | admin, diretoria |
| `alerts.contract_expiry` | diretoria |
| `scope.manage`, `task.edit_any` | admin, gestor |
| `project.manage_own`, `task.view_all`, `task.create`, `task.share`, `routine.manage`, `comments.internal`, `context.view`, `context.edit`, `updates.view`, `updates.create`, `reports.view`, `reports.create`, `activity.view`, `indicators.view`, `documents.view`, `people.view_all`, `knowledge.view`, `assistant.use`, `clients.view` | todos menos externo |
| `task.edit_assigned` | todos |

Onde cada capacidade age no banco:
- Projetos: `projects_insert` (`project.create`), `projects_update` (gestão), `projects_delete` (`project.delete`), `project_members_*` (gestão ou `members.manage`).
- Tarefas: `can_see_task` (`task.view_all`, senão atribuídas ou compartilhadas), `can_edit_task` (gestão, `task.edit_any` ou `task.edit_assigned`), `tasks_delete` (`task.delete`), `task_shares_*` (`task.share`), `task_routines_*` (`routine.manage`; leitura com `task.view_all`), `categories_*` (`scope.manage`), `comments_*` (`comments.internal` para o interno), `can_moderate_task` (`task.moderate`: comentário e anexo de outra pessoa), `tasks_lock_project` (`project.manage_all` move tarefa de projeto). Subtarefas (P62, `tasks.parent_id`) não têm capacidade própria: criar segue `tasks_insert` (`task.create`), vincular e desvincular seguem `tasks_update` na subtarefa; o gatilho `tasks_parent_check` (função `tasks_check_parent`, `security definer`) garante mãe do mesmo projeto, um nível só e nada de mover para outro projeto a tarefa que tem subtarefas, com erros `P0001` em pt-BR. Excluir a mãe deixa `parent_id` nulo (`on delete set null`); excluir junto é escolha feita no front.
- Acompanhamento: `project_context_entries` (`context.view`/`context.edit`), `project_updates` (`updates.view`/`updates.create`; editar e excluir com `project.manage_all`), `reports` (`reports.view`/`reports.create`; portfólio exige `project.view_all`; excluir com `project.manage_all`), `activity_log` do projeto (`activity.view`).
- Módulos: views de indicadores (`indicators.view`), `profiles` e fotos (`people.view_all`, senão colegas de projeto), `knowledge_*` (`knowledge.view` para publicados, `knowledge.manage` para tudo), `profile_by_discord_id` (`assistant.use`). `documents.view` é só a página Documentos (os anexos seguem `can_see_task`).
- Clientes: `clients_*` (`clients.view`, `clients.manage`, `clients.delete`).
- Administração: `app_settings_update` (`settings.manage`), `admin_update_profile[_details]` e `admin-users` (`users.manage`), `role_permissions_update` (`permissions.manage`), `activity_log` inteiro, `ai_actions_log` de outros, `ai_usage_daily` e `ai_improvements` (`audit.view`; nesta, também o andamento).
- `notify_comment` só avisa de comentário interno quem tem `comments.internal` (`role_allows`).
- Alertas de vencimento de contrato (P51): `generate_contract_expiry_notifications` (cron `prisma-contract-expiry`, 08:00) avisa quem tem `alerts.contract_expiry` (`role_allows`), em todos os projetos com prazo final, aos 90, 60, 45 e 30 dias; o e-mail sai pelo `deadline-emails`.

Toda alteração da matriz entra no `activity_log`.

Pontos de atenção:
- `profiles`: usuários só editam `name`/`job_title` (grant por coluna). Perfil/ativação: `admin_update_profile()`.
- `notifications`: usuário só altera `read`; criação por triggers (`notify_task_assigned`, `notify_comment`) e pelas funções do `pg_cron` (prazos, tarefas sem prazo, vencimento de contrato).
- `ai_actions_log`: escrito pela Edge Function com `service_role`; usuário lê só o próprio, quem tem `audit.view` lê tudo.
- `ai_improvements`: só o `service_role` insere; quem tem `audit.view` lê e muda só `status`, `roadmap_item` e `status_note`; ninguém apaga.
- `activity_log`: trigger genérico (`log_activity`) em projects, tasks e project_members; sem policy de escrita.
- `reports`: imutável (sem UPDATE) e versionado por trigger; portfólio (`project_id is null`) só com `project.view_all`.
- Storage: caminho `{project_id}/{task_id}/{arquivo}`; a policy do objeto herda `can_see_task`.

## Limitações conhecidas (v1)
- Policies chamam funções por linha; suficiente para o volume interno esperado. Reavaliar com `explain analyze` se listas grandes ficarem lentas.
- Menções (`@`) ainda não geram notificações. Os alertas de prazo (`due_soon`/`overdue`), de tarefas sem prazo e de vencimento de contrato saem pelo `pg_cron`.
- Sem varredura de malware nos anexos (validação nº 9 em aberto): anexos são sempre servidos como download.
- Tipos TypeScript estão em `types/domain.ts` à mão até o primeiro `npm run db:types`.
