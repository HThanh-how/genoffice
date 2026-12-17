import { copy as zh } from './zh'
export const copy = {
  busy: 'Das lokale Modell arbeitet noch an der vorherigen Anfrage. Warten Sie, bis es fertig ist, oder drücken Sie „Stopp“ und senden Sie die Anfrage erneut.',
  notReady:
    'Das lokale Modell ist nicht bereit. Öffnen Sie die Einstellungen, laden Sie das lokale Chat-Modell herunter oder neu und versuchen Sie es erneut.',
  contextOverflow:
    'Die Unterhaltung ist für das lokale Modell zu lang. Starten Sie eine neue Unterhaltung oder erhöhen Sie die Kontextgröße in den Einstellungen.',
  insufficientRam:
    'Nicht genug freier Speicher, um das lokale Modell auszuführen (mindestens 2.5 GiB werden benötigt). Schließen Sie andere Programme und versuchen Sie es erneut.',
  nativeCrash:
    'Der Prozess des lokalen Modells wurde unerwartet beendet. Senden Sie die Anfrage erneut; er wird automatisch neu gestartet.',
  modelDamaged:
    'Die Datei des lokalen Modells fehlt oder ist beschädigt. Öffnen Sie die Einstellungen, löschen Sie das Modell und laden Sie es erneut herunter.',
} satisfies Record<keyof typeof zh, string>
