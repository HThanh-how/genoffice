import { copy as zh } from './zh'
export const copy = {
  busy: 'Het lokale model verwerkt nog het vorige verzoek. Wacht tot het klaar is of druk op Stoppen en stuur daarna opnieuw.',
  notReady:
    'Het lokale model is niet gereed. Open Instellingen, download of herlaad het lokale chatmodel en probeer het opnieuw.',
  contextOverflow:
    'Het gesprek is te lang voor het lokale model. Start een nieuw gesprek of verhoog de contextgrootte in Instellingen.',
  insufficientRam:
    'Er is niet genoeg vrij geheugen om het lokale model uit te voeren (minimaal 2.5 GiB is nodig). Sluit andere programma’s en probeer het opnieuw.',
  nativeCrash:
    'Het proces van het lokale model is onverwacht gestopt. Stuur het verzoek opnieuw; het wordt automatisch opnieuw gestart.',
  modelDamaged:
    'Het bestand van het lokale model ontbreekt of is beschadigd. Open Instellingen, verwijder het model en download het opnieuw.',
} satisfies Record<keyof typeof zh, string>
