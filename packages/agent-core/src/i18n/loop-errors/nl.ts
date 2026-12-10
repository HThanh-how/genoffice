import { copy as zh } from './zh'
export const copy = {
  noReply: 'Het model gaf geen antwoord. Formuleer uw verzoek opnieuw of probeer het nog eens.',
  noResults:
    'De tools gaven geen bruikbaar resultaat: er is niets gevonden dat overeenkomt, of het zoeken is mislukt. Probeer andere zoekwoorden of een specifiekere vraag en controleer of de bestanden beschikbaar zijn.',
  completed:
    'De gevraagde acties zijn voltooid, maar het model heeft geen samenvatting geschreven.',
  generationLimit:
    'Het antwoord werd te lang of begon zich te herhalen, daarom is het genereren gestopt. Het al geschreven deel blijft bewaard; probeer een kortere, specifiekere vraag.',
  inputUnusable:
    'De invoer voor de tool was onbruikbaar (niet te lezen, afgekapt of zonder verplichte argumenten) {n} keer achter elkaar; opnieuw proberen is gestopt. Stuur het verzoek opnieuw.',
  allErrors:
    'Alle toolaanroepen zijn {n} beurten achter elkaar mislukt; de run is gestopt. Stuur het verzoek opnieuw.',
  redundant:
    'Het model bleef {n} beurten lang hetzelfde materiaal opnieuw lezen of hetzelfde resultaat krijgen zonder vooruitgang; de run is gestopt. Stuur het verzoek opnieuw.',
  identical:
    'Het model herhaalde steeds precies dezelfde beurt zonder vooruitgang; de run is gestopt. Stuur het verzoek opnieuw.',
  streamTooLong:
    'Het model heeft in één beurt meer dan {mib} MiB uitgevoerd; de run is gestopt. Stuur het verzoek opnieuw.',
} satisfies Record<keyof typeof zh, string>
