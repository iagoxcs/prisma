"use client";

import { useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase/client";

// Foto de perfil (P18). Bucket privado: a foto aparece por URL assinada, inline num <img>
// (exceção à regra de anexos registrada em 30/11/2026; o bucket só aceita webp, jpeg e png).
export const AVATAR_BUCKET = "avatars";
export const AVATAR_SIZE = 256; // lado do quadrado gravado, em px
export const AVATAR_INPUT_TYPES = "image/jpeg,image/png,image/webp";
const MAX_INPUT_BYTES = 15 * 1024 * 1024; // foto original do celular; o arquivo gravado fica bem menor
const URL_TTL = 60 * 60; // 1 h

// Recorta o centro da imagem num quadrado de 256 px e grava em WebP (PNG se o navegador não codificar WebP).
export async function toAvatarBlob(file: File): Promise<Blob> {
  if (!AVATAR_INPUT_TYPES.split(",").includes(file.type)) throw new Error("Use uma imagem JPG, PNG ou WebP.");
  if (file.size > MAX_INPUT_BYTES) throw new Error("A imagem passa de 15 MB.");
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("Não foi possível ler a imagem.");
  });
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = AVATAR_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Não foi possível processar a imagem.");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.85));
  if (!blob) throw new Error("Não foi possível processar a imagem.");
  return blob;
}

export function avatarExtension(blob: Blob): string {
  return blob.type === "image/webp" ? "webp" : blob.type === "image/jpeg" ? "jpg" : "png";
}

// URLs assinadas em lote para os caminhos informados (nulos e repetidos são ignorados).
const EMPTY = new Map<string, string>();

export function useAvatarUrls(paths: (string | null | undefined)[]): Map<string, string> {
  const key = [...new Set(paths.filter((p): p is string => !!p))].sort().join("|");
  const [state, setState] = useState<{ key: string; urls: Map<string, string> }>({ key: "", urls: EMPTY });

  useEffect(() => {
    if (!key) return;
    let alive = true;
    getSupabase()
      .storage.from(AVATAR_BUCKET)
      .createSignedUrls(key.split("|"), URL_TTL)
      .then(({ data }) => {
        if (!alive || !data) return;
        const urls = new Map<string, string>();
        for (const d of data) if (d.path && d.signedUrl) urls.set(d.path, d.signedUrl);
        setState({ key, urls });
      });
    return () => {
      alive = false;
    };
  }, [key]);

  // Enquanto as URLs da lista nova não chegam, mantém as anteriores (a foto não pisca a cada recarga).
  return key ? state.urls : EMPTY;
}
