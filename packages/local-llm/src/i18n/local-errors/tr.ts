import { copy as zh } from './zh'
export const copy = {
  busy: 'Yerel model önceki isteği hâlâ işliyor. Tamamlanmasını bekleyin ya da Durdur’a basıp yeniden gönderin.',
  notReady:
    'Yerel model hazır değil. Ayarlar’ı açın, yerel sohbet modelini indirin veya yeniden yükleyin, sonra tekrar deneyin.',
  contextOverflow:
    'Konuşma yerel model için çok uzun. Yeni bir konuşma başlatın ya da Ayarlar’dan bağlam boyutunu artırın.',
  insufficientRam:
    'Yerel modeli çalıştırmak için yeterli boş bellek yok (en az 2.5 GiB gerekir). Diğer programları kapatıp tekrar deneyin.',
  nativeCrash:
    'Yerel model işlemi beklenmedik şekilde durdu. Isteği yeniden gönderin; işlem otomatik olarak yeniden başlatılır.',
  modelDamaged:
    'Yerel model dosyası eksik veya bozuk. Ayarlar’ı açın, modeli silin ve yeniden indirin.',
} satisfies Record<keyof typeof zh, string>
