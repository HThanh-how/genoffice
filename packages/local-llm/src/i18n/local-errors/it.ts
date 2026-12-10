import { copy as zh } from './zh'
export const copy = {
  busy: 'Il modello locale sta ancora elaborando la richiesta precedente. Attendi che termini oppure premi Interrompi, poi invia di nuovo.',
  notReady:
    'Il modello locale non è pronto. Apri Impostazioni, scarica o ricarica il modello di chat locale, quindi riprova.',
  contextOverflow:
    'La conversazione è troppo lunga per il modello locale. Avvia una nuova conversazione oppure aumenta la dimensione del contesto nelle Impostazioni.',
  insufficientRam:
    'Memoria libera insufficiente per eseguire il modello locale (ne servono almeno 2.5 GiB). Chiudi gli altri programmi e riprova.',
  nativeCrash:
    'Il processo del modello locale si è interrotto inaspettatamente. Invia di nuovo la richiesta; il processo si riavvia automaticamente.',
  modelDamaged:
    'Il file del modello locale è mancante o danneggiato. Apri Impostazioni, elimina il modello e scaricalo di nuovo.',
} satisfies Record<keyof typeof zh, string>
