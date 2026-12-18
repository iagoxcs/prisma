import { Instrument_Serif, Outfit } from "next/font/google";

// Fontes da identidade do site da Ambiente, carregadas só na página inicial (docs/IDENTIDADE-VISUAL.md §10.1).
// Outfit no texto e nos títulos; Instrument Serif itálica só nos destaques (fim do título, números das listas).

export const outfit = Outfit({
  variable: "--font-outfit",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  display: "swap",
});

export const instrumentSerif = Instrument_Serif({
  variable: "--font-instrument-serif",
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  display: "swap",
});
