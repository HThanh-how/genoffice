import type { zh } from './zh'

export const copy = {
  using: 'Działa na: {name}',
  cpu: 'CPU',
  fellBack: 'Nie udało się uruchomić backendu GPU, więc model działa na procesorze (CPU).',
  fellBackLowMemory: 'Za mało wolnej pamięci dla GPU, więc model działa na procesorze (CPU).',
  fellBackPrevious:
    'Poprzednie uruchomienie na GPU nie zakończyło się, więc model działa na procesorze (CPU). Wybierz Vulkan, aby spróbować ponownie.',
  gpuNote:
    '„auto” używa karty graficznej (Vulkan), gdy znajdzie działający sterownik, a gdy się nie uruchomi, wraca do procesora. „cpu” nigdy nie używa karty graficznej. Zmiana działa przy następnym wczytaniu modelu.',
} satisfies Record<keyof typeof zh, string>
