import type { Platform } from "@/lib/types";

// Los van Badges.tsx ("use client"): een serverpagina kan alleen componenten uit zo'n bestand gebruiken, geen gewone waarden
// Herkenbare kleuren en korte tekens per platform (merklogo's zitten niet in onze iconenset)
export const platformStyle: Record<Platform, { mark: string; bg: string; soft: string; text: string }> = {
  instagram: {
    mark: "IG",
    bg: "bg-[linear-gradient(135deg,#f9a33c,#e1306c_55%,#833ab4)]",
    soft: "bg-pink-50 dark:bg-pink-950/40",
    text: "text-pink-700 dark:text-pink-300",
  },
  linkedin: { mark: "in", bg: "bg-[#0a66c2]", soft: "bg-sky-50 dark:bg-sky-950/40", text: "text-sky-800 dark:text-sky-300" },
  tiktok: {
    mark: "TT",
    bg: "bg-[#111] shadow-[inset_-2px_-2px_0_#25f4ee,inset_2px_2px_0_#fe2c55]",
    soft: "bg-zinc-100 dark:bg-zinc-800/60",
    text: "text-zinc-800 dark:text-zinc-200",
  },
  x: { mark: "X", bg: "bg-[#0f1419] dark:bg-[#e7e9ea] dark:text-black", soft: "bg-zinc-100 dark:bg-zinc-800/60", text: "text-zinc-800 dark:text-zinc-200" },
  facebook: { mark: "f", bg: "bg-[#1877f2]", soft: "bg-blue-50 dark:bg-blue-950/40", text: "text-blue-800 dark:text-blue-300" },
};
