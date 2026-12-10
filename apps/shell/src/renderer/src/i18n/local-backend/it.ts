import type { zh } from './zh'

export const copy = {
  using: 'In esecuzione su: {name}',
  cpu: 'CPU',
  fellBack: 'Il backend GPU non si è avviato, quindi il modello viene eseguito sulla CPU.',
  fellBackLowMemory:
    'Memoria libera insufficiente per la GPU, quindi il modello viene eseguito sulla CPU.',
  fellBackPrevious:
    'Un’esecuzione precedente su GPU non è terminata, quindi il modello viene eseguito sulla CPU. Scegli Vulkan per riprovare.',
  gpuNote:
    '«auto» usa la scheda grafica (Vulkan) se trova un driver funzionante e torna alla CPU se non riesce ad avviarsi. «cpu» non usa mai la scheda grafica. Una modifica si applica al prossimo caricamento del modello.',
} satisfies Record<keyof typeof zh, string>
