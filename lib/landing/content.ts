// Conteúdo da página inicial pública (docs/specs/pagina-inicial.md, seção 8).
// Todo texto da página vem daqui; os componentes de components/landing/ só montam o layout.
// Proibido incluir credenciais, senhas ou e-mails de contas compartilhadas (A3).
// Textos de uso do assistente no canal seguem a DP6 (24/11/2026), decisão de Iago em 27/11/2026.

const VIDEOS_DIR = "/onboarding/videos";
const POSTERS_DIR = "/onboarding/posters";

/** Caminho público do vídeo (servido de public/onboarding/videos/). */
export function videoSrc(file: string): string {
  return `${VIDEOS_DIR}/${file}.mp4`;
}

/** Caminho público do pôster (servido de public/onboarding/posters/). */
export function posterSrc(file: string): string {
  return `${POSTERS_DIR}/${file}.jpg`;
}

// ---------- Tipos ----------

/** Nomes de ícones do lucide-react usados nos cards de funcionalidade. */
export type LandingIcon =
  | "LogIn"
  | "LayoutDashboard"
  | "Briefcase"
  | "Kanban"
  | "PanelsTopLeft"
  | "ChartColumn"
  | "MessageCircle"
  | "Settings";

export type LandingVideo = {
  /** Também é a âncora do player na página. */
  readonly id: string;
  /** Nome do arquivo sem extensão, igual em videos/ e posters/. */
  readonly file: string;
  readonly title: string;
  readonly description: string;
  /** Duração no formato "mm:ss". */
  readonly duration: string;
};

export type PrismaVideo = LandingVideo & { readonly icon: LandingIcon };

export type NavItem = { readonly href: `#${string}`; readonly label: string };

export type SectionHead = {
  /** Âncora da seção, quando houver (seção 7). */
  readonly anchor: string | null;
  readonly label: string;
  readonly title: string;
  /**
   * Trecho do título em destaque, como no site da Ambiente: "bold" (negrito) ou "serif" (serifa itálica).
   * Precisa aparecer no título exatamente como escrito (teste em content.test.ts).
   */
  readonly emphasis: { readonly text: string; readonly style: "bold" | "serif" };
  readonly lead: string | null;
};

export type EmphasisItem = { readonly title: string; readonly text: string };

export type PracticeBlock = { readonly title: string; readonly items: readonly string[] };

/** Pergunta do FAQ. `items`, quando houver, vira uma lista logo abaixo da resposta (funções e exemplos de pedido). */
export type FaqItem = { readonly question: string; readonly answer: string; readonly items?: readonly string[] };

// ---------- Topo e abertura ----------

export const navItems: readonly NavItem[] = [
  { href: "#funcionalidades", label: "Funcionalidades" },
  { href: "#videos", label: "Vídeos do Prisma" },
  { href: "#discord", label: "Vídeos do Discord" },
  { href: "#suporte", label: "Suporte" },
];

/** Linha fina acima do topo (some ao rolar e em telas estreitas). O aviso à direita é o footer.notice. */
export const topBar = {
  company: "Ambiente Consultoria Empresarial",
  city: "Goiânia-GO",
} as const;

/** Rótulos do botão principal (P1): sem sessão ou carregando, "Entrar"; com sessão, "Ir para o Meu painel". */
export const primaryAction = {
  signedOut: "Entrar",
  signedIn: "Ir para o Meu painel",
} as const;

export const hero = {
  anchor: "inicio",
  label: "Gestão de projetos da Ambiente",
  /** O título lido em sequência é "Projetos, prazos e conhecimento da consultoria em um só lugar." */
  title: {
    light: "Projetos, prazos e",
    strong: "conhecimento da consultoria",
    accent: "em um só lugar.",
  },
  text: "O Prisma reúne tarefas, indicadores, relatórios de status e o contexto de cada cliente. Esta página concentra o que a equipe precisa antes de entrar: o que a ferramenta faz e como usar.",
  secondaryAction: { href: "#videos", label: "Ver vídeos de uso" },
} as const;

export const accessCard = {
  anchor: "acesso",
  title: "Acesso",
  text: "Entre com seu e-mail corporativo ou com a conta do Discord vinculada.",
  firstAccess: { href: "#suporte", label: "Primeiro acesso" },
  note: "Acesso restrito à equipe da Ambiente e a convidados autorizados pelo administrador.",
} as const;

/** Faixa clara logo abaixo da abertura, com o atalho para a primeira pílula. */
export const firstAccessBand = {
  text: "Primeira vez por aqui? Dê o primeiro passo:",
  strong: "assista à pílula de acesso e navegação.",
  href: "#v-prisma-1",
} as const;

// ---------- Cabeçalhos das seções (protótipo validado) ----------

export const sections = {
  method: {
    anchor: null,
    label: "Metodologia",
    title: "O que o nome PRISMA significa",
    emphasis: { text: "PRISMA significa", style: "bold" },
    lead: null,
  },
  features: {
    anchor: "funcionalidades",
    label: "Funcionalidades",
    title: "O que você encontra depois do login",
    emphasis: { text: "depois do login", style: "serif" },
    lead: "Cada bloco leva ao vídeo que mostra a funcionalidade em uso.",
  },
  prismaVideos: {
    anchor: "videos",
    label: "Vídeos de uso do Prisma",
    title: "Passo a passo em oito pílulas de cerca de um minuto",
    emphasis: { text: "oito pílulas", style: "bold" },
    lead: "Assista na ordem no primeiro acesso ou vá direto à rotina que precisa. A série completa soma 8 minutos.",
  },
  discord: {
    anchor: "discord",
    label: "Vídeos de uso do Discord",
    title: "Use o assistente do Prisma sem sair da conversa",
    emphasis: { text: "sem sair da conversa", style: "serif" },
    lead: "O Discord é o canal de conversa da equipe e a porta de entrada do assistente de IA. Comece pelo guia rápido ou vá direto à pílula do assunto.",
  },
  practices: {
    anchor: null,
    label: "Boas práticas",
    title: "Combinados de uso das ferramentas",
    emphasis: { text: "uso das ferramentas", style: "bold" },
    lead: null,
  },
  support: {
    anchor: "suporte",
    label: "Suporte",
    title: "Primeiros passos e dúvidas frequentes",
    emphasis: { text: "dúvidas frequentes", style: "serif" },
    lead: null,
  },
} as const satisfies Record<string, SectionHead>;

/** Rótulo do link dos cards de funcionalidade, seguido da duração. */
export const watchLabel = "Assistir";

// ---------- 8.2 Metodologia ----------

export const method: readonly { readonly letter: string; readonly name: string; readonly description: string }[] = [
  { letter: "P", name: "Processos", description: "Mapeamento e padronização do que é entregue." },
  { letter: "R", name: "Resultados", description: "Entregas e marcos acordados com o cliente." },
  { letter: "I", name: "Indicadores", description: "Medição do portfólio dentro da própria ferramenta." },
  { letter: "S", name: "Sistemas", description: "Ferramentas que sustentam a operação." },
  { letter: "M", name: "Melhoria", description: "Ações e aprendizados registrados por projeto." },
  { letter: "A", name: "Alinhamento", description: "Equipe e cliente com a mesma informação." },
];

// ---------- 8.3 Vídeos do Prisma (também alimentam os cards de Funcionalidades) ----------

export const prismaVideos: readonly PrismaVideo[] = [
  {
    id: "v-prisma-1",
    file: "prisma_pilula01_acesso_e_navegacao",
    title: "Acesso e navegação",
    description: "Entrar, se orientar pelo menu e vincular o Discord.",
    duration: "01:09",
    icon: "LogIn",
  },
  {
    id: "v-prisma-2",
    file: "prisma_pilula02_meu_painel",
    title: "Meu painel e notificações",
    description: "O que você precisa fazer agora, em uma tela.",
    duration: "01:00",
    icon: "LayoutDashboard",
  },
  {
    id: "v-prisma-3",
    file: "prisma_pilula03_projetos",
    title: "Projetos",
    description: "Criar, encontrar e configurar um projeto.",
    duration: "00:50",
    icon: "Briefcase",
  },
  {
    id: "v-prisma-4",
    file: "prisma_pilula04_tarefas",
    title: "Tarefas",
    description: "Quadro, ficha da tarefa, checklist, anexos e comentários.",
    duration: "01:11",
    icon: "Kanban",
  },
  {
    id: "v-prisma-5",
    file: "prisma_pilula05_abas_do_projeto",
    title: "As abas do projeto",
    description: "Lista, Cronograma, Documentos, Contexto, Membros, Escopos e Importar/Exportar.",
    duration: "01:08",
    icon: "PanelsTopLeft",
  },
  {
    id: "v-prisma-6",
    file: "prisma_pilula06_visao_do_portfolio",
    title: "Visão do portfólio",
    description: "Cronograma geral, Indicadores e Documentos.",
    duration: "00:46",
    icon: "ChartColumn",
  },
  {
    id: "v-prisma-7",
    file: "prisma_pilula07_assistente_discord",
    title: "O assistente no Discord",
    description: "Consultar e atualizar o Prisma conversando.",
    duration: "01:04",
    icon: "MessageCircle",
  },
  {
    id: "v-prisma-8",
    file: "prisma_pilula08_administracao",
    title: "Administração",
    description: "Conhecimento, clientes, parâmetros, usuários, permissões e auditoria.",
    duration: "00:55",
    icon: "Settings",
  },
];

// ---------- 8.4 Vídeos do Discord ----------

export const discordGuide: LandingVideo & { readonly label: string } = {
  id: "v-discord-guia",
  file: "discord_video_completo",
  label: "Guia rápido",
  title: "Agente Prisma no Discord",
  description: "O conteúdo das pílulas 1 a 5 em um único vídeo, para quem está chegando ao servidor.",
  duration: "02:15",
};

/** Pílulas do Discord. A lista começa na Pílula 0 (conta e servidor), e os cards numeram a partir de 00. */
export const discordVideos: readonly LandingVideo[] = [
  {
    id: "v-discord-0",
    file: "discord_pilula00_conta_e_servidor",
    title: "Crie sua conta e entre no servidor",
    description: "E-mail corporativo, convite e mensagens diretas.",
    duration: "01:33",
  },
  {
    id: "v-discord-1",
    file: "discord_pilula01_primeiros_passos",
    title: "Primeiros passos no servidor",
    description: "Vincule a conta e conheça os canais.",
    duration: "00:47",
  },
  {
    id: "v-discord-2",
    file: "discord_pilula02_como_pedir",
    title: "Como pedir ao assistente",
    description: "Mensagem direta, canal, consultas e conversa nova.",
    duration: "01:31",
  },
  {
    id: "v-discord-3",
    file: "discord_pilula03_previa_e_confirmacao",
    title: "Prévia e confirmação",
    description: "Nada é gravado sem você.",
    duration: "00:39",
  },
  {
    id: "v-discord-4",
    file: "discord_pilula04_arquivos_e_audio",
    title: "Arquivos e áudio",
    description: "Lê e gera arquivos, anexa na tarefa e ouve pedidos.",
    duration: "01:42",
  },
  {
    id: "v-discord-5",
    file: "discord_pilula05_skills",
    title: "Como usar uma skill",
    description: "Na mensagem direta e nos canais.",
    duration: "01:09",
  },
  {
    id: "v-discord-6",
    file: "discord_pilula06_o_que_chega_sozinho",
    title: "O que chega sozinho",
    description: "Resumos, tarefas e avisos, sem ninguém pedir.",
    duration: "01:21",
  },
];

/** Regras exibidas ao lado do guia rápido. A primeira segue a DP6: o assistente responde no canal com @prisma. */
export const discordRules: readonly EmphasisItem[] = [
  {
    title: "No canal, a resposta é vista por todos.",
    text: "Para dados sensíveis, prefira a mensagem direta.",
  },
  {
    title: "Nada é gravado sem a sua confirmação.",
    text: "O assistente mostra uma prévia e aguarda o aceite.",
  },
  {
    title: "Você vê o mesmo que vê no Prisma.",
    text: "As permissões do seu perfil valem nas respostas.",
  },
];

// ---------- 8.7 Boas práticas ----------

export const practices: readonly PracticeBlock[] = [
  {
    title: "Segurança da informação",
    items: [
      "Não compartilhe credenciais com terceiros.",
      "Faça logout em dispositivos compartilhados.",
      "Prefira a mensagem direta para dados sensíveis de projeto.",
    ],
  },
  {
    title: "Produtividade",
    items: [
      "Atualize suas tarefas no Prisma todos os dias.",
      "Crie templates reutilizáveis no Canva e no Gamma.",
      "Mantenha os quadros do Miro organizados e arquive os finalizados.",
    ],
  },
  {
    title: "Colaboração",
    items: [
      "Converse sobre o projeto no canal dele no Discord.",
      "Marque os colegas envolvidos para dar visibilidade.",
      "Registre decisões e aprendizados no contexto do projeto.",
    ],
  },
];

// ---------- 8.8 Suporte ----------

export const firstSteps = {
  title: "Primeiros passos",
  steps: [
    { title: "Receba o convite.", text: "O administrador cadastra seu e-mail corporativo." },
    { title: "Defina sua senha.", text: "O link chega por e-mail." },
    { title: "Assista à pílula 1.", text: "Um minuto para entender o acesso e o menu." },
    { title: "Vincule o Discord.", text: "Em Minha conta, para usar o assistente." },
  ] satisfies readonly EmphasisItem[],
} as const;

export const faq = {
  title: "Dúvidas frequentes",
  items: [
    {
      question: "Não recebi o convite. O que faço?",
      answer: "Confira a caixa de spam e peça o reenvio ao administrador.",
    },
    {
      question: "O cliente consegue ver todo o projeto?",
      answer: "Não. O convidado externo vê e atualiza apenas as tarefas atribuídas ou compartilhadas com ele.",
    },
    {
      question: "O assistente não respondeu no canal. Por quê?",
      answer: "No canal, ele só responde quando é mencionado: escreva @prisma na mensagem. Pedidos em áudio só são transcritos na mensagem direta.",
    },
    {
      question: "O que posso pedir ao assistente sobre os projetos?",
      answer: "Peça como pediria a um colega. Alguns exemplos:",
      items: [
        "“Quais são minhas tarefas atrasadas?” ou “Qual o status da #252?”",
        "“Cria uma tarefa no projeto X para revisar o POP de compras até sexta.”",
        "Envie uma ata ou planilha e peça: “Cria as tarefas desta lista no projeto X.”",
        "“Coloca em Minhas Tarefas: ligar para o cliente amanhã.”",
        "No canal do projeto: “@prisma, resume o que foi decidido aqui esta semana.”",
        "“Registra esta transcrição no Contexto do projeto X.”",
        "“Lê este PDF e me diz os prazos” ou “Gera o relatório em .docx no papel timbrado.”",
      ],
    },
    {
      question: "O que o assistente faz com o Microsoft 365?",
      answer: "Com a sua conta Microsoft conectada, ele trabalha com a sua agenda, os seus e-mails e as reuniões do Teams, só na mensagem direta:",
      items: [
        "Agenda: mostra seus compromissos e acha horários livres em comum com colegas, em dias úteis, das 8h às 18h.",
        "Reuniões: cria (com link do Teams), altera, cancela e responde convites.",
        "E-mail: lista, lê e resume e-mails e baixa anexos para o assistente ler ou registrar no projeto.",
        "Teams: busca a transcrição de uma reunião para virar ata ou entrar no Contexto do projeto.",
      ],
    },
    {
      question: "Como conecto minha conta Microsoft?",
      answer: "Quem usa o assistente encontra, em Minha conta, o bloco Microsoft 365 (Outlook e Teams): clique em Conectar conta Microsoft e entre com o seu e-mail @ambienteconsulta.com.br. Só contas da Ambiente são aceitas, e o Prisma não vê a sua senha da Microsoft. Para parar, use Desconectar no mesmo bloco.",
    },
    {
      question: "O assistente pode enviar e-mails ou mudar minha agenda sozinho?",
      answer: "Não. Nos e-mails, ele só lê: não envia, não responde, não move nem apaga. Na agenda, ele mostra uma prévia com quem vai receber o convite ou o aviso, e só grava depois do seu aceite.",
    },
    {
      question: "O que posso pedir sobre agenda, e-mail e Teams?",
      answer: "Na mensagem direta, por exemplo:",
      items: [
        "“O que tenho na agenda amanhã?”",
        "“Acha um horário livre na quinta com Fulano e Beltrano e marca uma reunião no Teams.”",
        "“Quais e-mails não lidos chegaram hoje? Algum pede resposta urgente?”",
        "“Baixa o anexo do e-mail do cliente e cria as tarefas da proposta no projeto X.”",
        "“Pega a transcrição da reunião de ontem e faz a ata.”",
      ],
    },
  ] satisfies readonly FaqItem[],
} as const;

const CONTACT_EMAIL = "iago@ambienteconsulta.com.br";
const ACCESS_SUBJECT = "Prisma - solicitação de acesso";

export const contact = {
  title: "Fale com o administrador",
  text: "Acesso, convites, erros e sugestões de melhoria.",
  name: "Iago Oliveira",
  email: CONTACT_EMAIL,
  requestAccess: {
    label: "Solicitar acesso",
    href: `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(ACCESS_SUBJECT)}`,
  },
} as const;

// ---------- Rodapé ----------

export const footer = {
  identification: "Prisma · Ambiente Consultoria Empresarial · Goiânia",
  notice: "Uso interno da equipe da Ambiente.",
  /** Chamada final, acima das colunas do rodapé. */
  cta: { title: "Todo projeto bem conduzido começa com", emphasis: "o primeiro acesso." },
  about: "A ferramenta de gestão de projetos da Ambiente Consultoria: tarefas, prazos, indicadores e o contexto de cada cliente em um só lugar.",
  linksTitle: "Nesta página",
  contactTitle: "Suporte",
} as const;
