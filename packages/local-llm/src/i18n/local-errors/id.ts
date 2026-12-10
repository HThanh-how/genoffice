import { copy as zh } from './zh'
export const copy = {
  busy: 'Model lokal masih memproses permintaan sebelumnya. Tunggu hingga selesai atau tekan Berhenti, lalu kirim lagi.',
  notReady:
    'Model lokal belum siap. Buka Pengaturan, unduh atau muat ulang model obrolan lokal, lalu coba lagi.',
  contextOverflow:
    'Percakapan terlalu panjang untuk model lokal. Mulai percakapan baru, atau perbesar ukuran konteks di Pengaturan.',
  insufficientRam:
    'Memori kosong tidak cukup untuk menjalankan model lokal (minimal 2.5 GiB dibutuhkan). Tutup program lain lalu coba lagi.',
  nativeCrash:
    'Proses model lokal berhenti secara tidak terduga. Kirim ulang permintaan; proses akan dimulai ulang secara otomatis.',
  modelDamaged:
    'File model lokal hilang atau rusak. Buka Pengaturan, hapus model, lalu unduh ulang.',
} satisfies Record<keyof typeof zh, string>
