import { copy as zh } from './zh'
export const copy = {
  busy: 'Model tempatan masih memproses permintaan sebelumnya. Tunggu sehingga selesai atau tekan Henti, kemudian hantar semula.',
  notReady:
    'Model tempatan belum sedia. Buka Tetapan, muat turun atau muat semula model sembang tempatan, kemudian cuba lagi.',
  contextOverflow:
    'Perbualan terlalu panjang untuk model tempatan. Mulakan perbualan baharu, atau tingkatkan saiz konteks dalam Tetapan.',
  insufficientRam:
    'Memori kosong tidak mencukupi untuk menjalankan model tempatan (sekurang-kurangnya 2.5 GiB diperlukan). Tutup program lain dan cuba lagi.',
  nativeCrash:
    'Proses model tempatan berhenti secara tidak dijangka. Hantar semula permintaan; ia akan dimulakan semula secara automatik.',
  modelDamaged:
    'Fail model tempatan hilang atau rosak. Buka Tetapan, padam model dan muat turun semula.',
} satisfies Record<keyof typeof zh, string>
