import type { zh } from './zh'

export const copy = {
  using: '사용 중인 백엔드: {name}',
  cpu: 'CPU',
  fellBack: 'GPU 백엔드를 시작하지 못해 모델이 CPU에서 실행 중입니다.',
  fellBackLowMemory: 'GPU에 쓸 여유 메모리가 부족해 모델이 CPU에서 실행 중입니다.',
  fellBackPrevious:
    '이전 GPU 실행이 끝나지 않아 모델이 CPU에서 실행 중입니다. Vulkan을 선택하면 다시 시도합니다.',
  gpuNote:
    '"auto"는 작동하는 드라이버가 있으면 그래픽 카드(Vulkan)를 쓰고, 시작하지 못하면 CPU로 전환합니다. "cpu"는 항상 프로세서만 씁니다. 변경 내용은 다음에 모델을 불러올 때 적용됩니다.',
} satisfies Record<keyof typeof zh, string>
