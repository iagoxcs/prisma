"use client";

import { useState } from "react";
import { Check, Lock } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { ErrorState } from "@/components/ui/error-state";
import {
  LOCKED_CELL,
  PERMISSION_GROUPS,
  PERMISSIONS,
  ROLE_ORDER,
  type Permission,
  type PermissionRow,
} from "@/lib/permissions";
import { getSupabase } from "@/lib/supabase/client";
import { MSG_ERROR } from "@/lib/ui";
import { useQuery } from "@/lib/use-query";
import { cn } from "@/lib/utils";
import { ROLE_LABEL, type UserRole } from "@/types/domain";

const STICKY = "max-sm:sticky max-sm:left-0 max-sm:z-10 max-sm:border-r max-sm:bg-popover";
const key = (role: UserRole, perm: Permission) => `${role}:${perm}`;
const isLocked = (role: UserRole, perm: Permission) => role === LOCKED_CELL.role && perm === LOCKED_CELL.permission;

export function PermissionsTab() {
  const { profile, refreshPermissions } = useAuth();
  const rows = useQuery<PermissionRow[]>(
    () => getSupabase().from("role_permissions").select("role, permission, allowed"),
    [],
  );
  // Gravação otimista: o valor local vence até a resposta; em erro, volta.
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);

  if (rows.error) return <ErrorState what="as permissões" detail={rows.error} onRetry={rows.reload} />;

  const stored = new Map((rows.data ?? []).map((r) => [key(r.role, r.permission), r.allowed]));
  const value = (role: UserRole, perm: Permission) => {
    const k = key(role, perm);
    return overrides[k] ?? stored.get(k) ?? false;
  };

  async function toggle(role: UserRole, perm: Permission) {
    const k = key(role, perm);
    const next = !value(role, perm);
    setError(null);
    setOverrides((o) => ({ ...o, [k]: next }));
    setSaving((s) => new Set(s).add(k));
    const { data, error: err } = await getSupabase()
      .from("role_permissions")
      .update({ allowed: next })
      .eq("role", role)
      .eq("permission", perm)
      .select("role");
    setSaving((s) => {
      const n = new Set(s);
      n.delete(k);
      return n;
    });
    if (err || !data?.length) {
      setOverrides((o) => ({ ...o, [k]: !next }));
      setError(err?.message ?? "Não foi possível salvar a permissão.");
      return;
    }
    // O próprio perfil muda na hora: menu, abas e botões passam a seguir a matriz nova.
    if (role === profile?.role) await refreshPermissions();
  }

  return (
    <section className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Marque o que cada perfil pode fazer. O banco de dados aplica as regras em todo o sistema; para os outros usuários, a mudança vale ao entrar ou recarregar a página. Toda mudança fica registrada na Auditoria.
      </p>
      <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Lock aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
        Só uma marcação é fixa: {LOCKED_CELL.reason.charAt(0).toLowerCase() + LOCKED_CELL.reason.slice(1)}.
      </p>
      {error && <p role="alert" className={MSG_ERROR}>{error}</p>}
      {/* No celular a tabela rola para o lado: a coluna das capacidades fica fixa (fundo sólido, como no Cronograma). */}
      <div className="glass-coluna overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">Capacidades por perfil</caption>
          <thead>
            <tr className="border-b text-left text-sm text-muted-foreground">
              <th scope="col" className={cn("min-w-40 px-4 py-3 font-medium sm:min-w-64", STICKY)}>Capacidade</th>
              {ROLE_ORDER.map((r) => (
                <th key={r} scope="col" className="px-3 py-3 text-center font-medium">{ROLE_LABEL[r]}</th>
              ))}
            </tr>
          </thead>
          {PERMISSION_GROUPS.map((g) => (
            <tbody key={g.id}>
              <tr className="border-b bg-muted/40">
                <th scope="colgroup" colSpan={ROLE_ORDER.length + 1} className="px-4 py-2 text-left font-semibold">
                  <span className="sticky left-4 inline-block">
                    {g.label}
                    {"note" in g && <span className="ml-2 font-normal text-muted-foreground">{g.note}</span>}
                  </span>
                </th>
              </tr>
              {PERMISSIONS.filter((p) => p.group === g.id).map((p) => (
                <tr key={p.key} className="border-b last:border-0">
                  <th scope="row" className={cn("px-4 py-3 text-left font-normal", STICKY)}>
                    {p.label}
                    {"note" in p && <span className="block text-[0.8125rem] text-muted-foreground">{p.note}</span>}
                  </th>
                  {ROLE_ORDER.map((r) => {
                    const on = value(r, p.key);
                    return (
                      <td key={r} className="px-3 py-3 text-center">
                        {isLocked(r, p.key) ? (
                          <span title={LOCKED_CELL.reason} className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1 text-muted-foreground">
                            <Check aria-hidden className="size-4 text-brand-mid" strokeWidth={1.75} />
                            <Lock aria-hidden className="size-3" strokeWidth={1.75} />
                            <span className="sr-only">Permitido (fixo: {LOCKED_CELL.reason})</span>
                          </span>
                        ) : (
                          <label className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
                            <input
                              type="checkbox"
                              className="size-4 accent-primary"
                              aria-label={`${p.label} — ${ROLE_LABEL[r]}`}
                              checked={on}
                              disabled={rows.loading || saving.has(key(r, p.key))}
                              onChange={() => toggle(r, p.key)}
                            />
                          </label>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </section>
  );
}
