"use client";

import { Suspense } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { ClientsList } from "@/components/clients/clients-list";
import { KnowledgeList } from "@/components/knowledge/knowledge-list";
import { AuditTab } from "@/components/settings/audit-tab";
import { GeneralTab } from "@/components/settings/general-tab";
import { PermissionsTab } from "@/components/settings/permissions-tab";
import { UsersTab } from "@/components/settings/users-tab";
import { SETTINGS_TABS } from "@/lib/permissions";
import { SEGMENTED, SEGMENT_ITEM } from "@/lib/ui";

// Cada aba abre com a sua capacidade (só UX: a regra real é o RLS). Conhecimento também para quem gere a base.
type TabId = (typeof SETTINGS_TABS)[number]["id"];

// Módulo de configurações: base de conhecimento, clientes, parâmetros e gestão de usuários.
// A aba fica na URL (?tab=) para o "voltar" de um item da base cair no lugar certo.
function Configuracoes() {
  const { can } = useAuth();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const visible = SETTINGS_TABS.filter((t) => can(t.perm) || (t.id === "conhecimento" && can("knowledge.manage")));
  if (visible.length === 0) return <p className="text-sm">Acesso restrito.</p>;

  const requested = params.get("tab");
  const tab: TabId = visible.find((t) => t.id === requested)?.id ?? visible[0].id;
  const select = (id: TabId) => {
    const q = new URLSearchParams(params.toString());
    q.set("tab", id);
    router.replace(`${pathname}?${q.toString()}`, { scroll: false });
  };

  return (
    <div className="space-y-6">
      <h1>Configurações</h1>
      <div role="tablist" aria-label="Seções de configuração" className={SEGMENTED}>
        {visible.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => select(t.id)} className={SEGMENT_ITEM}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "conhecimento" && <KnowledgeList />}
      {tab === "clientes" && <ClientsList />}
      {tab === "geral" && <GeneralTab />}
      {tab === "usuarios" && <UsersTab />}
      {tab === "permissoes" && <PermissionsTab />}
      {tab === "auditoria" && <AuditTab />}
    </div>
  );
}

export default function ConfiguracoesPage() {
  return (
    <Suspense fallback={null}>
      <Configuracoes />
    </Suspense>
  );
}
