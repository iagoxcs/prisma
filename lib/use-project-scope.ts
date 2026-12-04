"use client";

import { useAuth } from "@/components/auth-provider";
import { getSupabase } from "@/lib/supabase/client";
import { useQuery } from "@/lib/use-query";
import { useStoredFlag } from "@/lib/use-stored-flag";

// Recorte de projetos do admin: por padrão ele vê nas telas de portfólio (Projetos, Cronograma, Indicadores,
// Documentos e Meu painel) só os projetos de que é gerente ou membro. "Mostrar todos", em Projetos, desliga o
// recorte em todas essas telas (a escolha fica no navegador). Os demais perfis já veem só os seus pela RLS.
// É só interface: o banco continua liberando tudo ao admin.
export const SHOW_ALL_PROJECTS_KEY = "prisma.admin.todos-projetos";

// Nenhum projeto tem este id: filtra para "nenhum" quando o admin não participa de projeto algum.
const NONE = "00000000-0000-0000-0000-000000000000";

export type ProjectScope = {
  isAdmin: boolean;
  showAll: boolean;
  setShowAll: (v: boolean) => void;
  /** Ids dos projetos do admin quando o recorte vale; null = sem recorte. */
  ids: string[] | null;
  /** false enquanto a lista do recorte carrega: as consultas esperam. */
  ready: boolean;
  /** Muda quando o recorte muda; vai nas dependências das consultas. */
  key: string;
};

export function useProjectScope(): ProjectScope {
  const { profile } = useAuth();
  const isAdmin = profile?.role === "admin";
  const [showAll, setShowAll] = useStoredFlag(SHOW_ALL_PROJECTS_KEY);
  const restrict = isAdmin && !showAll && !!profile;
  const mine = useQuery<string[]>(async () => {
    if (!restrict || !profile) return { data: [], error: null };
    const supabase = getSupabase();
    const [members, managed] = await Promise.all([
      supabase.from("project_members").select("project_id").eq("user_id", profile.id),
      supabase.from("projects").select("id").eq("manager_id", profile.id),
    ]);
    const error = members.error ?? managed.error;
    if (error) return { data: null, error };
    const ids = new Set([...(members.data ?? []).map((m) => m.project_id as string), ...(managed.data ?? []).map((p) => p.id as string)]);
    return { data: [...ids].sort(), error: null };
  }, [restrict, profile?.id]);

  // Se a lista falhar, mostra tudo (o admin tem acesso de qualquer forma) em vez de travar as telas.
  const ids = restrict && !mine.error ? mine.data : null;
  const ready = !restrict || !!mine.error || mine.data !== null;
  return { isAdmin, showAll, setShowAll, ids, ready, key: !restrict ? "todos" : ready ? (ids ?? []).join(",") || "nenhum" : "carregando" };
}

/** Aplica o recorte a uma consulta do PostgREST (coluna `id` em projects, `project_id` nas views). */
export function inScope<Q>(query: Q, ids: string[] | null, column = "project_id"): Q {
  if (!ids) return query;
  return (query as unknown as { in: (c: string, v: string[]) => Q }).in(column, ids.length ? ids : [NONE]);
}

/** Consulta que só roda quando o recorte está pronto (antes disso fica em "carregando"). */
export const waitScope = <T,>(): Promise<T> => new Promise<T>(() => {});
