import { copy as zh } from './zh'
export const copy = {
  noReply:
    'Das Modell hat keine Antwort geliefert. Bitte formulieren Sie Ihre Anfrage um oder versuchen Sie es erneut.',
  noResults:
    'Die Werkzeuge haben kein brauchbares Ergebnis geliefert: Es wurde nichts Passendes gefunden oder die Suche ist fehlgeschlagen. Versuchen Sie andere Suchbegriffe oder eine genauere Anfrage und prüfen Sie, ob die Dateien verfügbar sind.',
  completed:
    'Die angeforderten Aktionen wurden ausgeführt, das Modell hat jedoch keine Zusammenfassung geschrieben.',
  generationLimit:
    'Die Antwort wurde zu lang oder begann sich zu wiederholen, daher wurde die Erstellung gestoppt. Der bereits geschriebene Teil bleibt erhalten; versuchen Sie es mit einer kürzeren, genaueren Anfrage.',
  inputUnusable:
    'Die Eingabe für das Werkzeug war unbrauchbar (nicht lesbar, abgeschnitten oder ohne erforderliche Argumente) – {n}-mal hintereinander; die Wiederholungen wurden beendet. Bitte senden Sie die Anfrage erneut.',
  allErrors:
    'Alle Werkzeugaufrufe sind {n} Durchläufe hintereinander fehlgeschlagen; der Lauf wurde beendet. Bitte senden Sie die Anfrage erneut.',
  redundant:
    'Das Modell hat {n} Durchläufe lang dasselbe Material erneut gelesen oder dasselbe Ergebnis erhalten, ohne voranzukommen; der Lauf wurde beendet. Bitte senden Sie die Anfrage erneut.',
  identical:
    'Das Modell hat immer wieder exakt denselben Durchlauf wiederholt, ohne voranzukommen; der Lauf wurde beendet. Bitte senden Sie die Anfrage erneut.',
  streamTooLong:
    'Das Modell hat in einem einzelnen Durchlauf mehr als {mib} MiB ausgegeben; der Lauf wurde beendet. Bitte senden Sie die Anfrage erneut.',
} satisfies Record<keyof typeof zh, string>
