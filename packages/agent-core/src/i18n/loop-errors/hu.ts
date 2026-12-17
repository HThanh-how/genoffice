import { copy as zh } from './zh'
export const copy = {
  noReply: 'A modell nem adott választ. Kérjük, fogalmazza át a kérését, vagy próbálja újra.',
  noResults:
    'Az eszközök nem adtak használható eredményt: nem található egyező tartalom, vagy a keresés hibába ütközött. Próbáljon más kulcsszavakat vagy pontosabb kérést, és ellenőrizze, hogy a fájlok elérhetők-e.',
  completed: 'A kért műveletek elvégződtek, de a modell nem írt összefoglalót.',
  generationLimit:
    'A válasz túl hosszú lett, vagy ismétlődni kezdett, ezért a generálás leállt. A már megírt rész megmarad; próbálkozzon rövidebb, pontosabb kéréssel.',
  inputUnusable:
    'Az eszköz bemeneti adata használhatatlan volt (nem értelmezhető, csonka vagy hiányoznak a kötelező argumentumok) {n}-szer egymás után; az újrapróbálkozás leállt, kérjük, küldje el újra a kérést.',
  allErrors:
    'Minden eszközhívás {n} körön át egymás után sikertelen volt; a futás leállt. Kérjük, küldje el újra a kérést.',
  redundant:
    'A modell {n} körön át ugyanazt az anyagot olvasta újra, vagy ugyanazt az eredményt kapta, érdemi előrelépés nélkül; a futás leállt. Kérjük, küldje el újra a kérést.',
  identical:
    'A modell pontosan ugyanazt a kört ismételte, érdemi előrelépés nélkül; a futás leállt. Kérjük, küldje el újra a kérést.',
  streamTooLong:
    'A modell egyetlen körben {mib} MiB-nál többet adott ki; a futás leállt. Kérjük, küldje el újra a kérést.',
} satisfies Record<keyof typeof zh, string>
