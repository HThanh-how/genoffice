import type { zh } from './zh'

export const copy = {
  using: 'يعمل على: {name}',
  cpu: 'CPU',
  fellBack: 'تعذّر تشغيل واجهة GPU، لذا يعمل النموذج على المعالج (CPU).',
  fellBackLowMemory: 'الذاكرة الحرة لا تكفي لوحدة GPU، لذا يعمل النموذج على المعالج (CPU).',
  fellBackPrevious:
    'لم يكتمل تشغيل سابق على GPU، لذا يعمل النموذج على المعالج (CPU). اختر Vulkan للمحاولة مرة أخرى.',
  gpuNote:
    'يستخدم الخيار «auto» بطاقة الرسوميات (Vulkan) عند العثور على برنامج تشغيل صالح، ويعود إلى المعالج إذا تعذّر التشغيل. أما «cpu» فلا يستخدم بطاقة الرسوميات أبدًا. يسري التغيير عند التحميل التالي للنموذج.',
} satisfies Record<keyof typeof zh, string>
