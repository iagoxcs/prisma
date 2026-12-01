"use client";

import { useState } from "react";
import { initials } from "@/lib/format";
import { cn } from "@/lib/utils";

// Avatar da identidade: círculo com a foto de perfil (P18) ou, sem foto, as iniciais em `num` sobre bg-brand-shallow.
const SIZES = { xs: "size-6 text-[0.625rem]", sm: "size-7 text-xs", lg: "size-16 text-lg" } as const;

export function UserAvatar({
  name,
  url,
  size = "sm",
  className,
}: {
  name: string;
  url?: string | null;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const showPhoto = !!url && failed !== url;
  return (
    <span
      title={name}
      role="img"
      aria-label={name}
      className={cn("num flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-brand-shallow text-foreground", SIZES[size], className)}
    >
      {showPhoto ? (
        // eslint-disable-next-line @next/next/no-img-element -- site estático, URL assinada e temporária
        <img src={url} alt="" className="size-full object-cover" onError={() => setFailed(url)} />
      ) : (
        <span aria-hidden>{initials(name)}</span>
      )}
    </span>
  );
}
