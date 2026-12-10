import type { zh } from './zh'

export const copy = {
  using: 'Läuft auf: {name}',
  cpu: 'CPU',
  fellBack: 'Das GPU-Backend konnte nicht starten, das Modell läuft auf der CPU.',
  fellBackLowMemory: 'Nicht genug freier Speicher für die GPU, das Modell läuft auf der CPU.',
  fellBackPrevious:
    'Ein früherer GPU-Lauf wurde nicht beendet, das Modell läuft auf der CPU. Wählen Sie Vulkan, um es erneut zu versuchen.',
  gpuNote:
    '„auto“ nutzt die Grafikkarte (Vulkan), wenn ein funktionierender Treiber gefunden wird, und weicht auf die CPU aus, wenn sie nicht startet. „cpu“ nutzt nie die Grafikkarte. Eine Änderung gilt beim nächsten Laden des Modells.',
} satisfies Record<keyof typeof zh, string>
