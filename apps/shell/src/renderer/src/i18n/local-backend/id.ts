import type { zh } from './zh'

export const copy = {
  using: 'Berjalan di: {name}',
  cpu: 'CPU',
  fellBack: 'Backend GPU tidak bisa dimulai, sehingga model berjalan di CPU.',
  fellBackLowMemory: 'Memori kosong tidak cukup untuk GPU, sehingga model berjalan di CPU.',
  fellBackPrevious:
    'Proses GPU sebelumnya tidak selesai, sehingga model berjalan di CPU. Pilih Vulkan untuk mencoba lagi.',
  gpuNote:
    '"auto" memakai kartu grafis (Vulkan) bila ditemukan driver yang berfungsi dan kembali ke CPU jika tidak bisa dimulai. "cpu" tidak pernah memakai kartu grafis. Perubahan berlaku saat model dimuat berikutnya.',
} satisfies Record<keyof typeof zh, string>
