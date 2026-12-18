import { ANCHOR_OFFSET, CARD_DARK, CARD_LIGHT, SERIF_NUM } from "@/components/landing/styles";
import { posterSrc, videoSrc, type LandingVideo } from "@/lib/landing/content";
import { cn } from "@/lib/utils";

/** Player sem autoplay: preload="none" garante que nada é baixado antes do clique. */
export function VideoPlayer({ video, className }: { video: LandingVideo; className?: string }) {
  return (
    <video
      controls
      preload="none"
      playsInline
      poster={posterSrc(video.file)}
      aria-label={video.title}
      className={cn("aspect-video w-full bg-amb-navy object-cover", className)}
    >
      <source src={videoSrc(video.file)} type="video/mp4" />
    </video>
  );
}

/**
 * Card de pílula: âncora no id do vídeo (os links "Assistir" apontam para ela).
 * "dark" sobre a faixa azul-marinho; "light" sobre o bege.
 */
export function VideoCard({ video, index, tone }: { video: LandingVideo; index: number; tone: "dark" | "light" }) {
  const dark = tone === "dark";
  return (
    <article id={video.id} className={cn(dark ? CARD_DARK : CARD_LIGHT, "flex flex-col overflow-hidden", ANCHOR_OFFSET)}>
      <VideoPlayer video={video} />
      <div className="flex flex-1 flex-col gap-2 p-5">
        <div className="flex items-baseline justify-between gap-3">
          <span className={cn(SERIF_NUM, "text-2xl", dark ? "text-amb-aqua" : "text-amb-teal")}>
            {String(index).padStart(2, "0")}
          </span>
          <span className={cn("text-xs tabular-nums", dark ? "text-amb-paper/60" : "text-amb-text")}>{video.duration}</span>
        </div>
        <h3 className={cn("text-[0.9375rem] leading-snug font-semibold", dark ? "text-amb-paper" : "text-amb-ink")}>
          {video.title}
        </h3>
        <p className={cn("text-sm leading-relaxed font-light", dark ? "text-amb-paper/70" : "text-amb-text")}>
          {video.description}
        </p>
      </div>
    </article>
  );
}
