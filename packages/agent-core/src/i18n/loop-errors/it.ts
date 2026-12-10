import { copy as zh } from './zh'
export const copy = {
  noReply: 'Il modello non ha fornito alcuna risposta. Riformula la richiesta o riprova.',
  noResults:
    'Gli strumenti non hanno restituito un risultato utilizzabile: non è stato trovato alcun contenuto corrispondente oppure la ricerca non è riuscita. Prova con parole chiave diverse o una richiesta più specifica e verifica che i file siano disponibili.',
  completed:
    'Le azioni richieste sono state completate, ma il modello non ha scritto alcun riepilogo.',
  generationLimit:
    'La risposta è diventata troppo lunga o ha iniziato a ripetersi, quindi la generazione è stata interrotta. La parte già scritta è stata conservata; prova con una richiesta più breve e specifica.',
  inputUnusable:
    'I dati di input dello strumento non sono utilizzabili (non analizzabili, troncati o con argomenti obbligatori mancanti) per {n} volte consecutive; i tentativi sono stati interrotti. Invia di nuovo la richiesta.',
  allErrors:
    'Tutte le chiamate agli strumenti sono fallite per {n} turni consecutivi; l’esecuzione è stata interrotta. Invia di nuovo la richiesta.',
  redundant:
    'Il modello ha continuato a rileggere lo stesso materiale o a ottenere lo stesso risultato per {n} turni senza fare progressi; l’esecuzione è stata interrotta. Invia di nuovo la richiesta.',
  identical:
    'Il modello ha continuato a ripetere esattamente lo stesso turno senza fare progressi; l’esecuzione è stata interrotta. Invia di nuovo la richiesta.',
  streamTooLong:
    'Il modello ha generato più di {mib} MiB in un singolo turno; l’esecuzione è stata interrotta. Invia di nuovo la richiesta.',
} satisfies Record<keyof typeof zh, string>
