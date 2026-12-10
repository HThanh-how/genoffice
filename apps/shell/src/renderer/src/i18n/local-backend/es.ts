import type { zh } from './zh'

export const copy = {
  using: 'En ejecución en: {name}',
  cpu: 'CPU',
  fellBack: 'El backend de GPU no pudo iniciarse, por lo que el modelo se ejecuta en la CPU.',
  fellBackLowMemory:
    'No hay memoria libre suficiente para la GPU, por lo que el modelo se ejecuta en la CPU.',
  fellBackPrevious:
    'Una ejecución anterior con GPU no terminó, por lo que el modelo se ejecuta en la CPU. Elige Vulkan para volver a intentarlo.',
  gpuNote:
    '«auto» usa la tarjeta gráfica (Vulkan) cuando encuentra un controlador que funciona y vuelve a la CPU si no puede iniciarse. «cpu» nunca usa la tarjeta gráfica. Un cambio se aplica la próxima vez que se cargue el modelo.',
} satisfies Record<keyof typeof zh, string>
