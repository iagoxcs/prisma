// Flor de lótus em traço fino, o grafismo do site da Ambiente. Decorativa: aria-hidden e sem cliques.
// A cor vem de currentColor (ex.: text-amb-aqua/40), sempre de token.

type Petal = { angle: number; length: number };

const OUTER: readonly Petal[] = [-84, -63, -42, -21, 0, 21, 42, 63, 84].map((angle) => ({
  angle,
  length: 300 - Math.abs(angle) * 0.9,
}));
const INNER: readonly Petal[] = [-60, -40, -20, 0, 20, 40, 60].map((angle) => ({
  angle,
  length: 200 - Math.abs(angle) * 0.6,
}));

/** Pétala apontando para cima, com a base na origem. */
function petalPath(length: number): string {
  const w = length * 0.2;
  const r = (n: number) => Math.round(n * 10) / 10;
  return `M0 0 C${r(w)} ${r(-length * 0.3)} ${r(w * 0.9)} ${r(-length * 0.75)} 0 ${r(-length)} C${r(-w * 0.9)} ${r(-length * 0.75)} ${r(-w)} ${r(-length * 0.3)} 0 0Z`;
}

export function LotusLines({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="-320 -330 640 350"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.1}
      className={className}
    >
      {[...OUTER, ...INNER].map((p, i) => (
        <path key={i} d={petalPath(p.length)} transform={`rotate(${p.angle})`} vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  );
}
