import { copy as zh } from './zh'
export const copy = {
  noReply:
    'Model bir yanıt döndürmedi. Lütfen isteğinizi farklı şekilde ifade edin veya yeniden deneyin.',
  noResults:
    'Araçlar kullanılabilir bir sonuç döndürmedi: eşleşen içerik bulunamadı ya da sorgu başarısız oldu. Farklı anahtar kelimeler veya daha net bir istek deneyin ve dosyaların kullanılabilir olduğunu kontrol edin.',
  completed: 'İstenen işlemler tamamlandı, ancak model bir özet yazmadı.',
  generationLimit:
    'Yanıt çok uzadı ya da kendini tekrar etmeye başladı, bu yüzden üretim durduruldu. Şimdiye kadar yazılan kısım korundu; daha kısa ve daha net bir istekle tekrar deneyin.',
  inputUnusable:
    'Araç girdisi kullanılamadı (ayrıştırılamadı, kesildi ya da zorunlu bağımsız değişkenler eksikti) art arda {n} kez; yeniden denemeler durduruldu. Lütfen isteği yeniden gönderin.',
  allErrors:
    'Art arda {n} turda tüm araç çağrıları başarısız oldu; çalışma durduruldu. Lütfen isteği yeniden gönderin.',
  redundant:
    'Model, ilerleme kaydetmeden {n} tur boyunca aynı içeriği yeniden okudu veya aynı sonucu aldı; çalışma durduruldu. Lütfen isteği yeniden gönderin.',
  identical:
    'Model, ilerleme kaydetmeden tam olarak aynı turu tekrar tekrar yineledi; çalışma durduruldu. Lütfen isteği yeniden gönderin.',
  streamTooLong:
    'Model tek bir turda {mib} MiB’den fazla çıktı üretti; çalışma durduruldu. Lütfen isteği yeniden gönderin.',
} satisfies Record<keyof typeof zh, string>
