import { ANCHOR_OFFSET, CARD } from "@/components/landing/styles";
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
      className={cn("aspect-video w-full bg-muted object-cover", className)}
    >
      <source src={videoSrc(video.file)} type="video/mp4" />
    </video>
  );
}

/** Card de pílula: âncora no id do vídeo (os links "Assistir" apontam para ela). */
export function VideoCard({ video, index }: { video: LandingVideo; index: number }) {
  return (
    <article id={video.id} className={cn(CARD, "flex flex-col overflow-hidden", ANCHOR_OFFSET)}>
      <VideoPlayer video={video} />
      <div className="flex flex-1 flex-col gap-1.5 p-4">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-[0.9375rem] font-medium">
            <span className="num text-brand-mid">{String(index).padStart(2, "0")}</span> {video.title}
          </h3>
          <span className="num shrink-0 pt-0.5 text-xs text-muted-foreground">{video.duration}</span>
        </div>
        <p className="text-sm text-muted-foreground">{video.description}</p>
      </div>
    </article>
  );
}
