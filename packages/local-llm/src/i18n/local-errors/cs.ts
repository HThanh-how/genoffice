import { copy as zh } from './zh'
export const copy = {
  busy: 'Místní model stále zpracovává předchozí požadavek. Počkejte, až skončí, nebo stiskněte Zastavit a pošlete znovu.',
  notReady:
    'Místní model není připraven. Otevřete Nastavení, stáhněte nebo znovu načtěte místní chatovací model a zkuste to znovu.',
  contextOverflow:
    'Konverzace je pro místní model příliš dlouhá. Začněte novou konverzaci, nebo zvyšte velikost kontextu v Nastavení.',
  insufficientRam:
    'Není dost volné paměti pro spuštění místního modelu (potřeba je alespoň 2.5 GiB). Zavřete ostatní programy a zkuste to znovu.',
  nativeCrash:
    'Proces místního modelu se neočekávaně zastavil. Pošlete požadavek znovu; proces se automaticky restartuje.',
  modelDamaged:
    'Soubor místního modelu chybí nebo je poškozen. Otevřete Nastavení, model smažte a stáhněte jej znovu.',
} satisfies Record<keyof typeof zh, string>
