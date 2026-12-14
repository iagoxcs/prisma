"use client";

import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Camera, KeyRound, Mail, MessageCircle } from "lucide-react";
import type { UserIdentity } from "@supabase/supabase-js";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { UserAvatar } from "@/components/ui/user-avatar";
import { AVATAR_BUCKET, AVATAR_INPUT_TYPES, avatarExtension, toAvatarBlob, useAvatarUrls } from "@/lib/avatar";
import { M365_FUNCTION, M365_LINKED_PARAM, m365ErrorMessage } from "@/lib/m365";
import { checkNewPassword, isPwned, MIN_PASSWORD, passwordErrorMessage } from "@/lib/password";
import { getSupabase } from "@/lib/supabase/client";
import { MSG_ERROR, MSG_OK } from "@/lib/ui";
import { ROLE_LABEL } from "@/types/domain";

export default function ContaPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando…</p>}>
      <Conta />
    </Suspense>
  );
}

// Mensagens do Supabase no retorno do linkIdentity, traduzidas para o usuário.
function linkError(description: string | null): string {
  const d = (description ?? "").toLowerCase();
  if (d.includes("already linked")) return "Esta conta do Discord já está vinculada a outro usuário do Prisma.";
  if (d.includes("manual linking")) return "A vinculação de contas ainda não foi habilitada. Avise um administrador.";
  return "Não foi possível vincular o Discord. Tente de novo.";
}

function discordName(identity: UserIdentity): string {
  const d = identity.identity_data ?? {};
  const claims = (d.custom_claims ?? {}) as Record<string, unknown>;
  return String(claims.global_name ?? d.full_name ?? d.name ?? d.user_name ?? "Conta do Discord");
}

function Conta() {
  const { session, profile, can } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const [identities, setIdentities] = useState<UserIdentity[] | null>(null);
  // Retorno do linkIdentity: erro vem na query; sucesso traz ?code= (trocado pela sessão no init).
  const [error, setError] = useState<string | null>(() => {
    const err = params.get("error");
    if (!err) return null;
    return err === "access_denied" ? "Vinculação cancelada no Discord." : linkError(params.get("error_description"));
  });
  const [notice, setNotice] = useState<string | null>(() =>
    params.has("code") && !params.has("error") ? "Discord vinculado." : null,
  );
  const [busy, setBusy] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState(false);

  const load = useCallback(
    () =>
      getSupabase()
        .auth.getUserIdentities()
        .then(({ data, error }) => {
          if (error) setError("Não foi possível carregar as formas de acesso.");
          else setIdentities(data.identities);
        }),
    [],
  );

  // Limpa a URL de retorno e recarrega as identidades quando a troca do ?code= termina.
  useEffect(() => {
    if (params.has("error") || params.has("code") || params.has(M365_LINKED_PARAM)) router.replace("/conta/");
    load();
    const { data: sub } = getSupabase().auth.onAuthStateChange((event) => {
      if (event === "USER_UPDATED" || event === "SIGNED_IN") setTimeout(load, 0);
    });
    return () => sub.subscription.unsubscribe();
  }, [params, router, load]);

  const discord = identities?.find((i) => i.provider === "discord") ?? null;
  const onlyIdentity = (identities?.length ?? 0) < 2;

  async function link() {
    setBusy(true);
    setError(null);
    setNotice(null);
    const { error } = await getSupabase().auth.linkIdentity({
      provider: "discord",
      options: { redirectTo: `${window.location.origin}/conta/` },
    });
    if (error) {
      setBusy(false);
      setError(linkError(error.message));
    }
  }

  async function unlink() {
    if (!discord || onlyIdentity) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const { error } = await getSupabase().auth.unlinkIdentity(discord);
    setBusy(false);
    setConfirmUnlink(false);
    if (error) setError("Não foi possível desvincular o Discord. Tente de novo.");
    else setNotice("Discord desvinculado. O login pelo Discord deixa de funcionar.");
    load();
  }

  if (!profile) return null;

  return (
    <div className="max-w-2xl space-y-6">
      <h1>Minha conta</h1>

      <section className="surface-card space-y-1 p-5 text-sm">
        <div className="text-base font-semibold">{profile.name}</div>
        <div className="text-muted-foreground">{session?.user.email}</div>
        <div className="text-muted-foreground">{ROLE_LABEL[profile.role]}</div>
      </section>

      <AvatarSection userId={profile.id} name={profile.name} />

      <PasswordSection hasPassword={identities === null ? null : identities.some((i) => i.provider === "email")} />

      {/* O assistente pelo Discord pede assistant.use (o banco recusa o vínculo sem ela: profile_by_discord_id). */}
      {can("assistant.use") && (
        <section className="surface-card space-y-4 p-5">
          <div className="flex items-start gap-3">
            <MessageCircle className="mt-0.5 size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
            <div className="space-y-1">
              <h2 className="text-base font-semibold">Discord</h2>
              <p className="text-sm text-muted-foreground">
                Vincule sua conta do Discord para entrar no Prisma por ela e usar o assistente do Prisma no servidor.
              </p>
            </div>
          </div>

          {identities === null && !error && <p className="text-sm text-muted-foreground">Carregando…</p>}

          {identities !== null && discord && (
            <div className="space-y-3">
              <p className="text-sm">
                Vinculado a <span className="font-medium">{discordName(discord)}</span>
                {discord.created_at && (
                  <span className="text-muted-foreground">
                    {" "}desde <span className="num">{new Date(discord.created_at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}</span>
                  </span>
                )}
              </p>
              <Button variant="outline" disabled={busy || onlyIdentity} onClick={() => setConfirmUnlink(true)}>
                Desvincular
              </Button>
              {onlyIdentity && (
                <p className="text-sm text-muted-foreground">
                  O Discord é sua única forma de acesso. Para desvincular, defina uma senha em &quot;Esqueci a senha&quot; na tela de login.
                </p>
              )}
            </div>
          )}

          {identities !== null && !discord && (
            <Button disabled={busy} onClick={link}>
              {busy ? "Abrindo o Discord…" : "Vincular Discord"}
            </Button>
          )}

          {notice && <p role="status" className={MSG_OK}>{notice}</p>}
          {error && <p role="alert" className={MSG_ERROR}>{error}</p>}
        </section>
      )}

      {/* P54: mesma capacidade do assistente; a m365-link confere de novo no banco (role_can). */}
      {can("assistant.use") && <MicrosoftSection userId={profile.id} linked={params.get(M365_LINKED_PARAM) === "conectado"} />}

      <ConfirmDialog
        open={confirmUnlink}
        title="Desvincular o Discord?"
        description="Você deixa de entrar no Prisma pelo Discord e o assistente do Prisma deixa de reconhecer sua conta. Dá para vincular de novo depois."
        confirmLabel="Desvincular"
        destructive
        busy={busy}
        onConfirm={unlink}
        onCancel={() => setConfirmUnlink(false)}
      />
    </div>
  );
}

interface M365Connection {
  email: string;
  display_name: string;
  linked_at: string;
}

// Microsoft 365 (P54): o assistente lê a agenda e os e-mails da pessoa e muda a agenda com prévia, só na DM.
// Conectar abre a Microsoft pela m365-link (start); o retorno passa por /conta/microsoft/. Desconectar apaga a
// própria linha (RLS): os tokens somem do Prisma. A tabela não deixa o front ler os tokens.
function MicrosoftSection({ userId, linked }: { userId: string; linked: boolean }) {
  const [conn, setConn] = useState<M365Connection | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(linked ? "Conta Microsoft conectada." : null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const load = useCallback(
    () =>
      getSupabase()
        .from("m365_connections")
        .select("email, display_name, linked_at")
        .eq("user_id", userId)
        .maybeSingle()
        .then(({ data, error }) => {
          if (error) setError("Não foi possível carregar a conta Microsoft.");
          else setConn(data);
        }),
    [userId],
  );

  useEffect(() => {
    load();
  }, [load]);

  async function connect() {
    setBusy(true);
    setError(null);
    setNotice(null);
    const { data, error } = await getSupabase().functions.invoke(M365_FUNCTION, { body: { action: "start" } });
    if (error || typeof data?.url !== "string") {
      const detail = await (error as { context?: Response } | null)?.context?.json().catch(() => null);
      setBusy(false);
      setError(m365ErrorMessage(detail));
      return;
    }
    window.location.assign(data.url);
  }

  async function disconnect() {
    setBusy(true);
    setError(null);
    setNotice(null);
    const { error } = await getSupabase().from("m365_connections").delete().eq("user_id", userId);
    setBusy(false);
    setConfirmDisconnect(false);
    if (error) setError("Não foi possível desconectar a conta Microsoft. Tente de novo.");
    else setNotice("Conta Microsoft desconectada. O assistente não lê mais sua agenda nem seus e-mails.");
    load();
  }

  return (
    <section className="surface-card space-y-4 p-5">
      <div className="flex items-start gap-3">
        <Mail className="mt-0.5 size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
        <div className="space-y-1">
          <h2 className="text-base font-semibold">Microsoft 365 (Outlook e Teams)</h2>
          <p className="text-sm text-muted-foreground">
            Conecte sua conta da Ambiente para o assistente do Prisma, na mensagem direta do Discord, ler sua agenda e
            seus e-mails e marcar reuniões do Teams. Ele não envia e-mails, e toda mudança na agenda espera a sua
            confirmação.
          </p>
        </div>
      </div>

      {conn === undefined && !error && <p className="text-sm text-muted-foreground">Carregando…</p>}

      {conn && (
        <div className="space-y-3">
          <p className="text-sm">
            Conectada a <span className="font-medium">{conn.email}</span>
            <span className="text-muted-foreground">
              {" "}desde{" "}
              <span className="num">{new Date(conn.linked_at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}</span>
            </span>
          </p>
          <Button variant="outline" disabled={busy} onClick={() => setConfirmDisconnect(true)}>
            Desconectar
          </Button>
        </div>
      )}

      {conn === null && (
        <Button disabled={busy} onClick={connect}>
          {busy ? "Abrindo a Microsoft…" : "Conectar conta Microsoft"}
        </Button>
      )}

      {notice && <p role="status" className={MSG_OK}>{notice}</p>}
      {error && <p role="alert" className={MSG_ERROR}>{error}</p>}

      <ConfirmDialog
        open={confirmDisconnect}
        title="Desconectar a conta Microsoft?"
        description="O assistente deixa de ler sua agenda e seus e-mails, e o Prisma apaga o acesso guardado. Para tirar também a permissão do lado da Microsoft, remova o app Prisma – assistente em myapps.microsoft.com. Dá para conectar de novo depois."
        confirmLabel="Desconectar"
        destructive
        busy={busy}
        onConfirm={disconnect}
        onCancel={() => setConfirmDisconnect(false)}
      />
    </section>
  );
}

// Foto de perfil (P18): só a própria. Recortada no navegador (256 px, WebP) e gravada em avatars/{id}/{uuid}.
function AvatarSection({ userId, name }: { userId: string; name: string }) {
  const [path, setPath] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const urls = useAvatarUrls([path]);

  useEffect(() => {
    getSupabase()
      .from("profiles")
      .select("avatar_path")
      .eq("id", userId)
      .single()
      .then(({ data, error }) => {
        if (error) return setError("Não foi possível carregar a foto.");
        setPath(data?.avatar_path ?? null);
      });
  }, [userId]);

  async function upload(file: File) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const blob = await toAvatarBlob(file);
      const next = `${userId}/${crypto.randomUUID()}.${avatarExtension(blob)}`;
      const supabase = getSupabase();
      const up = await supabase.storage.from(AVATAR_BUCKET).upload(next, blob, { contentType: blob.type });
      if (up.error) throw new Error("Não foi possível enviar a foto. Tente de novo.");
      const { error } = await supabase.from("profiles").update({ avatar_path: next }).eq("id", userId);
      if (error) {
        await supabase.storage.from(AVATAR_BUCKET).remove([next]);
        throw new Error("Não foi possível salvar a foto. Tente de novo.");
      }
      if (path) await supabase.storage.from(AVATAR_BUCKET).remove([path]);
      setPath(next);
      setNotice("Foto atualizada.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível enviar a foto.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  async function remove() {
    if (!path) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const supabase = getSupabase();
    const { error } = await supabase.from("profiles").update({ avatar_path: null }).eq("id", userId);
    if (error) setError("Não foi possível remover a foto. Tente de novo.");
    else {
      await supabase.storage.from(AVATAR_BUCKET).remove([path]);
      setPath(null);
      setNotice("Foto removida.");
    }
    setBusy(false);
    setConfirmRemove(false);
  }

  return (
    <section className="surface-card space-y-4 p-5">
      <div className="flex items-start gap-3">
        <Camera className="mt-0.5 size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
        <div className="space-y-1">
          <h2 className="text-base font-semibold">Foto de perfil</h2>
          <p className="text-sm text-muted-foreground">Aparece nos cards e listas de tarefas. Use JPG, PNG ou WebP; a foto é recortada em quadrado.</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <UserAvatar name={name} url={path ? urls.get(path) : null} size="lg" />
        <div className="flex flex-wrap gap-2">
          <input
            ref={input}
            type="file"
            accept={AVATAR_INPUT_TYPES}
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
            }}
          />
          <Button disabled={busy || path === undefined} onClick={() => input.current?.click()}>
            {busy ? "Salvando…" : path ? "Trocar foto" : "Enviar foto"}
          </Button>
          {path && (
            <Button variant="outline" disabled={busy} onClick={() => setConfirmRemove(true)}>
              Remover
            </Button>
          )}
        </div>
      </div>
      {notice && <p role="status" className={MSG_OK}>{notice}</p>}
      {error && <p role="alert" className={MSG_ERROR}>{error}</p>}
      <ConfirmDialog
        open={confirmRemove}
        title="Remover a foto de perfil?"
        description="As tarefas voltam a mostrar suas iniciais. Dá para enviar outra foto depois."
        confirmLabel="Remover"
        destructive
        busy={busy}
        onConfirm={remove}
        onCancel={() => setConfirmRemove(false)}
      />
    </section>
  );
}

// Troca de senha (P18): pede a atual. O Auth confere a senha atual com a opção
// "Require current password when changing password" ligada no projeto.
function PasswordSection({ hasPassword }: { hasPassword: boolean | null }) {
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    const invalid = checkNewPassword(password, confirm, current);
    if (invalid) return setError(invalid);
    setBusy(true);
    setError(null);
    if (await isPwned(password)) {
      setBusy(false);
      return setError("Esta senha aparece em vazamentos conhecidos. Escolha outra.");
    }
    const { error } = await getSupabase().auth.updateUser({ password, current_password: current });
    setBusy(false);
    if (error) return setError(passwordErrorMessage(error));
    setCurrent("");
    setPassword("");
    setConfirm("");
    setNotice("Senha alterada.");
  }

  return (
    <section className="surface-card space-y-4 p-5">
      <div className="flex items-start gap-3">
        <KeyRound className="mt-0.5 size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
        <div className="space-y-1">
          <h2 className="text-base font-semibold">Senha</h2>
          <p className="text-sm text-muted-foreground">Para trocar, informe a senha atual e a nova.</p>
        </div>
      </div>

      {hasPassword === null && <p className="text-sm text-muted-foreground">Carregando…</p>}

      {hasPassword === false && (
        <p className="text-sm text-muted-foreground">
          Você entra só pelo Discord. Para criar uma senha, use &quot;Esqueci a senha&quot; na tela de login.
        </p>
      )}

      {hasPassword && (
        <form onSubmit={onSubmit} className="max-w-sm space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="current-password">Senha atual</Label>
            <Input id="current-password" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-password">Nova senha</Label>
            <Input id="new-password" type="password" autoComplete="new-password" required minLength={MIN_PASSWORD} value={password} onChange={(e) => setPassword(e.target.value)} />
            <p className="text-[0.8125rem] text-muted-foreground">Mínimo de <span className="num">{MIN_PASSWORD}</span> caracteres.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="confirm-password">Repita a nova senha</Label>
            <Input id="confirm-password" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </div>
          {notice && <p role="status" className={MSG_OK}>{notice}</p>}
          {error && <p role="alert" className={MSG_ERROR}>{error}</p>}
          <Button type="submit" disabled={busy}>
            {busy ? "Salvando…" : "Trocar senha"}
          </Button>
        </form>
      )}
    </section>
  );
}
