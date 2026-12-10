import { copy as zh } from './zh'
export const copy = {
  noReply: 'Model tidak memberikan jawapan. Sila ungkapkan semula permintaan anda atau cuba lagi.',
  noResults:
    'Alat tidak memulangkan hasil yang boleh digunakan: tiada kandungan yang sepadan ditemui, atau carian gagal. Cuba kata kunci lain atau permintaan yang lebih spesifik, dan semak sama ada fail tersedia.',
  completed: 'Tindakan yang diminta telah selesai, tetapi model tidak menulis ringkasan.',
  generationLimit:
    'Jawapan menjadi terlalu panjang atau mula berulang, jadi penjanaan telah dihentikan. Bahagian yang sudah ditulis dikekalkan; cuba permintaan yang lebih ringkas dan khusus.',
  inputUnusable:
    'Input alat tidak boleh digunakan (tidak dapat dihuraikan, terpotong, atau argumen wajib tiada) sebanyak {n} kali berturut-turut; percubaan semula dihentikan. Sila hantar semula permintaan.',
  allErrors:
    'Semua panggilan alat gagal selama {n} giliran berturut-turut; larian dihentikan. Sila hantar semula permintaan.',
  redundant:
    'Model terus membaca semula bahan yang sama atau mendapat hasil yang sama selama {n} giliran tanpa kemajuan; larian dihentikan. Sila hantar semula permintaan.',
  identical:
    'Model terus mengulang giliran yang sama tepat tanpa kemajuan; larian dihentikan. Sila hantar semula permintaan.',
  streamTooLong:
    'Model mengeluarkan lebih daripada {mib} MiB dalam satu giliran; larian dihentikan. Sila hantar semula permintaan.',
} satisfies Record<keyof typeof zh, string>
