import { copy as zh } from './zh'
export const copy = {
  noReply: 'Model nie zwrócił odpowiedzi. Sformułuj prośbę inaczej lub spróbuj ponownie.',
  noResults:
    'Narzędzia nie zwróciły użytecznego wyniku: nie znaleziono pasującej treści lub wyszukiwanie się nie powiodło. Spróbuj użyć innych słów kluczowych lub bardziej konkretnego zapytania i sprawdź, czy pliki są dostępne.',
  completed: 'Żądane czynności zostały wykonane, ale model nie napisał podsumowania.',
  generationLimit:
    'Odpowiedź stała się zbyt długa lub zaczęła się powtarzać, dlatego generowanie zostało zatrzymane. Część, która już powstała, została zachowana; spróbuj krótszego, bardziej konkretnego zapytania.',
  inputUnusable:
    'Dane wejściowe narzędzia były nieprzydatne (nie dało się ich przetworzyć, były obcięte lub brakowało wymaganych argumentów) {n} razy z rzędu; ponawianie zostało zatrzymane. Wyślij prośbę ponownie.',
  allErrors:
    'Wszystkie wywołania narzędzi nie powiodły się przez {n} kolejnych tur; działanie zostało zatrzymane. Wyślij prośbę ponownie.',
  redundant:
    'Model przez {n} tur wciąż czytał ten sam materiał lub otrzymywał ten sam wynik, bez postępu; działanie zostało zatrzymane. Wyślij prośbę ponownie.',
  identical:
    'Model wciąż powtarzał dokładnie tę samą turę, bez postępu; działanie zostało zatrzymane. Wyślij prośbę ponownie.',
  streamTooLong:
    'Model wygenerował więcej niż {mib} MiB w jednej turze; działanie zostało zatrzymane. Wyślij prośbę ponownie.',
} satisfies Record<keyof typeof zh, string>
