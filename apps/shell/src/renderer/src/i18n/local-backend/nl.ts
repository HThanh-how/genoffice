import type { zh } from './zh'

export const copy = {
  using: 'Draait op: {name}',
  cpu: 'CPU',
  fellBack: 'De GPU-backend kon niet starten, dus het model draait op de CPU.',
  fellBackLowMemory: 'Er is te weinig vrij geheugen voor de GPU, dus het model draait op de CPU.',
  fellBackPrevious:
    'Een eerdere GPU-run is niet afgerond, dus het model draait op de CPU. Kies Vulkan om het opnieuw te proberen.',
  gpuNote:
    '"auto" gebruikt de videokaart (Vulkan) als er een werkend stuurprogramma is en valt terug op de CPU als dat niet start. "cpu" gebruikt de videokaart nooit. Een wijziging geldt bij de volgende keer dat het model wordt geladen.',
} satisfies Record<keyof typeof zh, string>
