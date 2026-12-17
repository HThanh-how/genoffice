import type { zh } from './zh'

export const copy = {
  using: 'Em execução em: {name}',
  cpu: 'CPU',
  fellBack: 'O backend de GPU não conseguiu iniciar, por isso o modelo roda na CPU.',
  fellBackLowMemory: 'Não há memória livre suficiente para a GPU, por isso o modelo roda na CPU.',
  fellBackPrevious:
    'Uma execução anterior na GPU não terminou, por isso o modelo roda na CPU. Escolha Vulkan para tentar de novo.',
  gpuNote:
    '"auto" usa a placa de vídeo (Vulkan) quando encontra um driver que funciona e volta para a CPU se ela não iniciar. "cpu" nunca usa a placa de vídeo. Uma alteração vale na próxima vez que o modelo for carregado.',
} satisfies Record<keyof typeof zh, string>
