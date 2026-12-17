import type { zh } from './zh'

export const copy = {
  using: 'Đang dùng: {name}',
  cpu: 'CPU',
  fellBack: 'Không khởi động được backend GPU nên model đang chạy bằng CPU.',
  fellBackLowMemory: 'Không đủ RAM trống cho GPU nên model đang chạy bằng CPU.',
  fellBackPrevious:
    'Lần chạy GPU trước chưa hoàn tất nên model đang chạy bằng CPU. Chọn Vulkan để thử lại.',
  gpuNote:
    'Auto dùng card đồ họa (Vulkan) khi có driver chạy được và tự lùi về CPU nếu không khởi động được. CPU không bao giờ dùng card đồ họa. Thay đổi có hiệu lực ở lần nạp model kế tiếp.',
} satisfies Record<keyof typeof zh, string>
