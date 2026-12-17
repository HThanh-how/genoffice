import { copy as zh } from './zh'
export const copy = {
  noReply:
    'Model neposkytl žádnou odpověď. Zkuste svůj požadavek formulovat jinak nebo to zkuste znovu.',
  noResults:
    'Nástroje nevrátily použitelný výsledek: nebyl nalezen žádný odpovídající obsah nebo vyhledávání selhalo. Zkuste jiná klíčová slova nebo konkrétnější požadavek a zkontrolujte, zda jsou soubory k dispozici.',
  completed: 'Požadované akce byly dokončeny, ale model nenapsal žádné shrnutí.',
  generationLimit:
    'Odpověď byla příliš dlouhá nebo se začala opakovat, proto bylo generování zastaveno. Část, která už byla napsána, se zachovala; zkuste kratší a konkrétnější požadavek.',
  inputUnusable:
    'Vstupní data nástroje nebyla použitelná (nešla zpracovat, byla useknutá nebo chyběly povinné argumenty) {n}krát za sebou; opakování bylo zastaveno. Pošlete požadavek znovu.',
  allErrors:
    'Všechna volání nástrojů selhala po dobu {n} kol za sebou; běh byl zastaven. Pošlete požadavek znovu.',
  redundant:
    'Model {n} kol za sebou znovu četl stejný materiál nebo dostával stejný výsledek bez jakéhokoli pokroku; běh byl zastaven. Pošlete požadavek znovu.',
  identical:
    'Model stále opakoval přesně stejné kolo bez jakéhokoli pokroku; běh byl zastaven. Pošlete požadavek znovu.',
  streamTooLong:
    'Model v jediném kole vygeneroval více než {mib} MiB; běh byl zastaven. Pošlete požadavek znovu.',
} satisfies Record<keyof typeof zh, string>
