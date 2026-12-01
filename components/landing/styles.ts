// Direção visual "Vidro sobre branco" da página inicial (escolhida por Iago em 01/12/2026).
// Fundo quase branco e lâminas brancas com borda azul-névoa. Só classes de token; sem blur nestas superfícies.

/** Campo da página: cobre o fundo de estratos com o --popover quase opaco (branco no claro, navy no escuro). */
export const FIELD = "min-h-screen bg-popover/85";

/** Lâmina grande (abertura, guia do Discord, suporte). */
export const SHEET = "surface-card rounded-2xl border border-brand-mist/35";

/** Item repetido (cards de vídeo, metodologia, funcionalidades). */
export const CARD = "surface-card border border-brand-mist/30";

/** Lâmina decorativa deslocada atrás de outra (profundidade por sobreposição). */
export const BACK_SHEET = "rounded-2xl border border-brand-mist/40 bg-brand-shallow";

/** Âncoras compensam o topo fixo a partir de 940 px. */
export const ANCHOR_OFFSET = "scroll-mt-4 min-[940px]:scroll-mt-36";
