import { copy as zh } from './zh'
export const copy = {
  noReply: 'El modelo no devolvió ninguna respuesta. Reformule su solicitud o inténtelo de nuevo.',
  noResults:
    'Las herramientas no devolvieron un resultado utilizable: no se encontró contenido coincidente o la consulta falló. Pruebe con otras palabras clave o una solicitud más específica, y compruebe que los archivos estén disponibles.',
  completed: 'Las acciones solicitadas se completaron, pero el modelo no escribió ningún resumen.',
  generationLimit:
    'La respuesta se volvió demasiado larga o empezó a repetirse, así que se detuvo la generación. Se conserva la parte ya escrita; pruebe con una solicitud más corta y concreta.',
  inputUnusable:
    'Los datos de entrada de la herramienta no se pudieron usar (no se pudieron interpretar, estaban truncados o faltaban argumentos obligatorios) {n} veces seguidas; se detuvieron los reintentos. Vuelva a enviar la solicitud.',
  allErrors:
    'Todas las llamadas a herramientas fallaron durante {n} turnos seguidos; la ejecución se detuvo. Vuelva a enviar la solicitud.',
  redundant:
    'El modelo siguió releyendo el mismo material u obteniendo el mismo resultado durante {n} turnos sin avanzar; la ejecución se detuvo. Vuelva a enviar la solicitud.',
  identical:
    'El modelo repitió exactamente el mismo turno sin avanzar; la ejecución se detuvo. Vuelva a enviar la solicitud.',
  streamTooLong:
    'El modelo generó más de {mib} MiB en un solo turno; la ejecución se detuvo. Vuelva a enviar la solicitud.',
} satisfies Record<keyof typeof zh, string>
