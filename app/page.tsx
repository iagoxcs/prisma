"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { PrismaMark } from "@/components/brand/prisma-mark";
import { LOGIN_ROUTE, PANEL_ROUTE } from "@/lib/routes";

// Provisório (I7, fatia 2): a raiz só encaminha. Na fatia 3 vira a página inicial pública.
export default function RootRedirect() {
  const { loading, session } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    router.replace(session ? PANEL_ROUTE : LOGIN_ROUTE);
  }, [loading, session, router]);

  return (
    <div className="flex min-h-screen items-center justify-center p-8">
      <PrismaMark size={40} title="Carregando" className="animate-pulse motion-reduce:animate-none" />
    </div>
  );
}
