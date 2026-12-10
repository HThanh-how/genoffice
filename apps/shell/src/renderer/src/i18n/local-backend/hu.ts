import type { zh } from './zh'

export const copy = {
  using: 'Ezen fut: {name}',
  cpu: 'CPU',
  fellBack: 'A GPU-háttérrendszer nem indult el, ezért a modell a CPU-n fut.',
  fellBackLowMemory: 'Nincs elég szabad memória a GPU-hoz, ezért a modell a CPU-n fut.',
  fellBackPrevious:
    'Egy korábbi GPU-s futás nem fejeződött be, ezért a modell a CPU-n fut. A Vulkan kiválasztásával újra megpróbálhatja.',
  gpuNote:
    'Az „auto” a videokártyát (Vulkan) használja, ha működő illesztőprogramot talál, és CPU-ra vált, ha az nem indul el. A „cpu” soha nem használja a videokártyát. A módosítás a modell következő betöltésekor lép érvénybe.',
} satisfies Record<keyof typeof zh, string>
