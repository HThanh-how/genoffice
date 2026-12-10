import type { zh } from './zh'

export const copy = {
  using: 'Berjalan pada: {name}',
  cpu: 'CPU',
  fellBack: 'Bahagian belakang GPU tidak dapat dimulakan, jadi model berjalan pada CPU.',
  fellBackLowMemory: 'Memori bebas tidak mencukupi untuk GPU, jadi model berjalan pada CPU.',
  fellBackPrevious:
    'Larian GPU sebelum ini tidak selesai, jadi model berjalan pada CPU. Pilih Vulkan untuk mencuba lagi.',
  gpuNote:
    '"auto" menggunakan kad grafik (Vulkan) apabila pemacu yang berfungsi ditemui dan kembali kepada CPU jika tidak dapat dimulakan. "cpu" tidak pernah menggunakan kad grafik. Perubahan berkuat kuasa pada kali berikutnya model dimuatkan.',
} satisfies Record<keyof typeof zh, string>
