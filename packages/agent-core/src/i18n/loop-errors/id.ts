import { copy as zh } from './zh'
export const copy = {
  noReply: 'Model tidak memberikan jawaban. Silakan ubah kalimat permintaan Anda atau coba lagi.',
  noResults:
    'Alat tidak memberikan hasil yang dapat dipakai: tidak ada konten yang cocok ditemukan, atau pencarian gagal. Coba kata kunci lain atau permintaan yang lebih spesifik, dan pastikan file tersedia.',
  completed: 'Tindakan yang diminta telah selesai, tetapi model tidak menulis ringkasan.',
  generationLimit:
    'Jawaban menjadi terlalu panjang atau mulai berulang, sehingga pembuatan dihentikan. Bagian yang sudah ditulis tetap disimpan; coba ajukan permintaan yang lebih singkat dan spesifik.',
  inputUnusable:
    'Input alat tidak dapat digunakan (tidak dapat diurai, terpotong, atau argumen wajib hilang) sebanyak {n} kali berturut-turut; percobaan ulang dihentikan. Silakan kirim ulang permintaan.',
  allErrors:
    'Semua panggilan alat gagal selama {n} giliran berturut-turut; proses dihentikan. Silakan kirim ulang permintaan.',
  redundant:
    'Model terus membaca ulang materi yang sama atau mendapatkan hasil yang sama selama {n} giliran tanpa kemajuan; proses dihentikan. Silakan kirim ulang permintaan.',
  identical:
    'Model terus mengulang giliran yang persis sama tanpa kemajuan; proses dihentikan. Silakan kirim ulang permintaan.',
  streamTooLong:
    'Model mengeluarkan lebih dari {mib} MiB dalam satu giliran; proses dihentikan. Silakan kirim ulang permintaan.',
} satisfies Record<keyof typeof zh, string>
