import { copy as zh } from './zh'
export const copy = {
  busy: 'El modelo local todavía está procesando la solicitud anterior. Espere a que termine o pulse Detener y vuelva a enviarla.',
  notReady:
    'El modelo local no está listo. Abra Configuración, descargue o recargue el modelo de chat local e inténtelo de nuevo.',
  contextOverflow:
    'La conversación es demasiado larga para el modelo local. Inicie una nueva conversación o aumente el tamaño del contexto en Configuración.',
  insufficientRam:
    'No hay suficiente memoria libre para ejecutar el modelo local (se necesitan al menos 2.5 GiB). Cierre otros programas e inténtelo de nuevo.',
  nativeCrash:
    'El proceso del modelo local se detuvo inesperadamente. Vuelva a enviar la solicitud; se reiniciará automáticamente.',
  modelDamaged:
    'El archivo del modelo local falta o está dañado. Abra Configuración, elimine el modelo y descárguelo de nuevo.',
} satisfies Record<keyof typeof zh, string>
