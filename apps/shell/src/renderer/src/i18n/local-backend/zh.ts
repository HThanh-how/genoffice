export const copy = {
  using: '在用后端：{name}',
  cpu: 'CPU',
  fellBack: 'GPU 后端无法启动，模型正在 CPU 上运行。',
  fellBackLowMemory: '可用内存不足，无法使用 GPU，模型正在 CPU 上运行。',
  fellBackPrevious: '上一次使用 GPU 时未能完成，模型正在 CPU 上运行。选择 Vulkan 可再试一次。',
  gpuNote:
    '“自动”会在找到可用显卡驱动时使用显卡（Vulkan），无法启动时回退到 CPU。“cpu”始终只用处理器。更改在下次加载模型时生效。',
} as const

export { copy as zh }
