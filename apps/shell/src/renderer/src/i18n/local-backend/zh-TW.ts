import type { zh } from './zh'

export const copy = {
  using: '使用中的後端：{name}',
  cpu: 'CPU',
  fellBack: 'GPU 後端無法啟動，模型正在 CPU 上執行。',
  fellBackLowMemory: '可用記憶體不足，無法使用 GPU，模型正在 CPU 上執行。',
  fellBackPrevious: '上一次使用 GPU 時未能完成，模型正在 CPU 上執行。選擇 Vulkan 可再試一次。',
  gpuNote:
    '「自動」會在找到可用的顯示卡驅動程式時使用顯示卡（Vulkan），無法啟動時退回 CPU。「cpu」一律只用處理器。變更會在下次載入模型時生效。',
} satisfies Record<keyof typeof zh, string>
