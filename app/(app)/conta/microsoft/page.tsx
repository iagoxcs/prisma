"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Mail } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { M365_FUNCTION, M365_LINKED_PARAM, m365ErrorMessage, parseM365Return } from "@/lib/m365";
import { getSupabase } from "@/lib/supabase/client";
import { MSG_ERROR } from "@/lib/ui";

// Retorno do OAuth da Microsoft (P54): a página manda code e state à m365-link com o JWT de quem está logado, e a
// função só conclui se o state for desse mesmo usuário. O code vale uma vez: o ref impede a segunda chamada do
// efeito em desenvolvimento, e a URL é limpa antes da resposta.
export default function MicrosoftRetornoPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando…</p>}>
      <Retorno />
    </Suspense>
  );
}

function Retorno() {
  const params = useSearchParams();
  const router = useRouter();
  const started = useRef(false);
  const [ret] = useState(() => parseM365Return(new URLSearchParams(params.toString())));
  const [error, setError] = useState<string | null>(ret.kind === "error" ? ret.message : null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (ret.kind === "none") {
      router.replace("/conta/");
      return;
    }
    if (ret.kind !== "code") return;
    window.history.replaceState(null, "", window.location.pathname);
    getSupabase()
      .functions.invoke(M365_FUNCTION, { body: { action: "finish", code: ret.code, state: ret.state } })
      .then(async ({ error }) => {
        if (!error) {
          router.replace(`/conta/?${M365_LINKED_PARAM}=conectado`);
          return;
        }
        const detail = await (error as { context?: Response }).context?.json().catch(() => null);
        setError(m365ErrorMessage(detail));
      });
  }, [ret, router]);

  return (
    <div className="max-w-2xl space-y-6">
      <h1>Minha conta</h1>
      <section className="surface-card space-y-4 p-5">
        <div className="flex items-start gap-3">
          <Mail className="mt-0.5 size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
          <div className="space-y-1">
            <h2 className="text-base font-semibold">Microsoft 365</h2>
            {!error && <p className="text-sm text-muted-foreground">Conectando sua conta Microsoft…</p>}
          </div>
        </div>
        {error && (
          <>
            <p role="alert" className={MSG_ERROR}>{error}</p>
            <Link href="/conta/" className={buttonVariants({ variant: "outline" })}>
              Voltar para Minha conta
            </Link>
          </>
        )}
      </section>
    </div>
  );
}
