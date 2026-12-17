import type { zh } from './zh'

export const copy = {
  using: 'Běží na: {name}',
  cpu: 'CPU',
  fellBack: 'Backend GPU se nepodařilo spustit, model proto běží na procesoru (CPU).',
  fellBackLowMemory: 'Pro GPU není dost volné paměti, model proto běží na procesoru (CPU).',
  fellBackPrevious:
    'Předchozí běh na GPU nebyl dokončen, model proto běží na procesoru (CPU). Chcete-li to zkusit znovu, zvolte Vulkan.',
  gpuNote:
    '„auto“ použije grafickou kartu (Vulkan), pokud najde funkční ovladač, a při selhání spuštění se vrátí k procesoru. „cpu“ grafickou kartu nepoužije nikdy. Změna se projeví při dalším načtení modelu.',
} satisfies Record<keyof typeof zh, string>
