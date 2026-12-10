import { copy as zh } from './zh'
export const copy = {
  busy: 'Model lokalny nadal przetwarza poprzednią prośbę. Poczekaj, aż zakończy, lub naciśnij Zatrzymaj, a następnie wyślij ponownie.',
  notReady:
    'Model lokalny nie jest gotowy. Otwórz Ustawienia, pobierz lub przeładuj lokalny model czatu i spróbuj ponownie.',
  contextOverflow:
    'Rozmowa jest za długa dla modelu lokalnego. Rozpocznij nową rozmowę lub zwiększ rozmiar kontekstu w Ustawieniach.',
  insufficientRam:
    'Za mało wolnej pamięci, aby uruchomić model lokalny (potrzeba co najmniej 2.5 GiB). Zamknij inne programy i spróbuj ponownie.',
  nativeCrash:
    'Proces modelu lokalnego zatrzymał się nieoczekiwanie. Wyślij prośbę ponownie; proces uruchomi się automatycznie.',
  modelDamaged:
    'Plik modelu lokalnego jest brakujący lub uszkodzony. Otwórz Ustawienia, usuń model i pobierz go ponownie.',
} satisfies Record<keyof typeof zh, string>
