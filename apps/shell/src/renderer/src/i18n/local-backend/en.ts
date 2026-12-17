import type { zh } from './zh'

export const copy = {
  using: 'Running on: {name}',
  cpu: 'CPU',
  fellBack: 'The GPU backend could not start, so the model runs on the CPU.',
  fellBackLowMemory: 'Not enough free memory for the GPU, so the model runs on the CPU.',
  fellBackPrevious:
    'An earlier GPU run did not finish, so the model runs on the CPU. Choose Vulkan to try again.',
  gpuNote:
    'Auto uses the graphics card (Vulkan) when a working driver is found and falls back to the CPU if it cannot start. CPU never uses the graphics card. A change applies the next time the model loads.',
} satisfies Record<keyof typeof zh, string>
