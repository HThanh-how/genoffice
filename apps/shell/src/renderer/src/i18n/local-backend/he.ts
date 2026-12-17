import type { zh } from './zh'

export const copy = {
  using: 'פועל על: {name}',
  cpu: 'CPU',
  fellBack: 'לא ניתן היה להפעיל את מנוע ה-GPU, ולכן המודל פועל על המעבד (CPU).',
  fellBackLowMemory: 'אין מספיק זיכרון פנוי עבור ה-GPU, ולכן המודל פועל על המעבד (CPU).',
  fellBackPrevious:
    'הרצה קודמת על GPU לא הסתיימה, ולכן המודל פועל על המעבד (CPU). בחרו Vulkan כדי לנסות שוב.',
  gpuNote:
    '"auto" משתמש בכרטיס המסך (Vulkan) כשנמצא דרייבר תקין, וחוזר למעבד אם הוא לא מצליח לעלות. "cpu" אף פעם לא משתמש בכרטיס המסך. שינוי נכנס לתוקף בטעינה הבאה של המודל.',
} satisfies Record<keyof typeof zh, string>
