// Busca de pessoa pelo nome (search_users, onda 11): o assistente acha o id do responsável quando o usuário
// cita alguém pelo nome. Funções puras; o index.ts lê os perfis com a sessão do usuário (RLS) e filtra aqui.

export type PersonRow = { id: string; name: string; job_title?: string | null };
export type PersonMatch = { id: string; name: string; job_title: string | null };

export const PEOPLE_MAX = 10;

// Sem acento, sem caixa e com espaços simples: "  João  Pedro" e "joao pedro" casam.
export function normalizeName(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

// 0 = nome igual; 1 = cada termo começa uma palavra do nome ("ana", "ana s", "silva"); 2 = cada termo aparece
// no nome; null = não casa.
function score(name: string, terms: string[], whole: string): number | null {
  if (name === whole) return 0;
  const words = name.split(" ");
  if (terms.every((t) => words.some((w) => w.startsWith(t)))) return 1;
  if (terms.every((t) => name.includes(t))) return 2;
  return null;
}

// Candidatos ordenados (melhor casamento primeiro, depois por nome), até PEOPLE_MAX.
export function matchPeople(rows: PersonRow[], query: string): PersonMatch[] {
  const whole = normalizeName(query);
  const terms = whole.split(" ").filter(Boolean);
  if (!terms.length) return [];
  return rows
    .flatMap((r) => {
      const s = score(normalizeName(r.name ?? ""), terms, whole);
      return s === null ? [] : [{ s, row: r }];
    })
    .sort((a, b) => a.s - b.s || a.row.name.localeCompare(b.row.name, "pt-BR"))
    .slice(0, PEOPLE_MAX)
    .map(({ row }) => ({ id: row.id, name: row.name, job_title: row.job_title ?? null }));
}
