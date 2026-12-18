// Direção visual da página inicial: identidade do site da Ambiente (protótipo recebido em 18/12/2026,
// docs/IDENTIDADE-VISUAL.md §10.1). Faixas de largura total que alternam azul em degradê, branco,
// bege e azul-marinho; títulos leves com o fim em negrito ou em serifa itálica; botões em pílula.
// Só classes de token (amb-*); a paleta é a mesma nos dois temas.

/** Raiz da página: fontes Outfit e Instrument Serif e fundo opaco sobre os estratos do app. */
export const PAGE = "pagina-ambiente min-h-screen bg-amb-paper text-amb-text antialiased";

/** Conteúdo centralizado de cada faixa. */
export const CONTAINER = "mx-auto w-full max-w-6xl px-5 min-[600px]:px-8";

/** Degradê da abertura (escuro à esquerda, onde fica o texto branco). */
export const HERO_GRADIENT = "bg-linear-to-br from-amb-deep via-amb-royal to-amb-sky";

/** Degradê dos cards de funcionalidade. */
export const CARD_GRADIENT = "bg-linear-to-b from-amb-deep to-amb-royal";

/** Âncoras compensam o topo fixo a partir de 940 px. */
export const ANCHOR_OFFSET = "scroll-mt-4 min-[940px]:scroll-mt-24";

/** Rótulo pequeno espaçado (como "FRENTES ENVOLVIDAS" no protótipo). */
export const EYEBROW = "text-[0.6875rem] font-semibold tracking-[0.22em] uppercase";

/** Número ou letra em serifa itálica (01, 02… e P, R, I, S, M, A). */
export const SERIF_NUM = "font-amb-serif font-normal italic leading-none";

const PILL =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-6 text-sm font-semibold whitespace-nowrap transition-colors duration-150 ease-out motion-reduce:transition-none";

/** Pílula branca sobre fundo escuro. */
export const PILL_LIGHT = `${PILL} bg-amb-paper text-amb-ink hover:bg-amb-mist`;

/** Pílula contornada sobre fundo escuro. */
export const PILL_GHOST = `${PILL} border border-amb-paper/55 text-amb-paper hover:bg-amb-paper/10`;

/** Pílula em degradê sobre fundo claro. */
export const PILL_GRADIENT = `${PILL} bg-linear-to-r from-amb-deep to-amb-teal text-amb-paper hover:from-amb-navy hover:to-amb-deep`;

/** Pílula contornada sobre fundo claro. */
export const PILL_OUTLINE = `${PILL} border border-amb-ink/25 text-amb-ink hover:bg-amb-mist`;

/** Cartão branco sobre bege ou branco. */
export const CARD_LIGHT = "rounded-2xl border border-amb-line bg-amb-paper";

/** Cartão sobre azul-marinho. */
export const CARD_DARK = "rounded-2xl border border-amb-paper/10 bg-amb-paper/5";
