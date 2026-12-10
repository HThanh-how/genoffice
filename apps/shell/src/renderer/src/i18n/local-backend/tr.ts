import type { zh } from './zh'

export const copy = {
  using: 'Çalıştığı yer: {name}',
  cpu: 'CPU',
  fellBack: 'GPU arka ucu başlatılamadı, bu yüzden model CPU üzerinde çalışıyor.',
  fellBackLowMemory: 'GPU için yeterli boş bellek yok, bu yüzden model CPU üzerinde çalışıyor.',
  fellBackPrevious:
    "Önceki GPU çalıştırması tamamlanmadı, bu yüzden model CPU üzerinde çalışıyor. Yeniden denemek için Vulkan'ı seçin.",
  gpuNote:
    '"auto", çalışan bir sürücü bulunduğunda ekran kartını (Vulkan) kullanır, başlatılamazsa CPU\'ya döner. "cpu" ekran kartını hiç kullanmaz. Değişiklik, model bir sonraki yüklenişinde geçerli olur.',
} satisfies Record<keyof typeof zh, string>
