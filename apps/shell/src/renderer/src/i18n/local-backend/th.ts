import type { zh } from './zh'

export const copy = {
  using: 'กำลังทำงานบน: {name}',
  cpu: 'CPU',
  fellBack: 'เริ่มแบ็กเอนด์ GPU ไม่ได้ โมเดลจึงทำงานบน CPU',
  fellBackLowMemory: 'หน่วยความจำว่างไม่พอสำหรับ GPU โมเดลจึงทำงานบน CPU',
  fellBackPrevious:
    'การทำงานบน GPU ครั้งก่อนไม่เสร็จสมบูรณ์ โมเดลจึงทำงานบน CPU เลือก Vulkan เพื่อลองอีกครั้ง',
  gpuNote:
    '"auto" จะใช้การ์ดจอ (Vulkan) เมื่อพบไดรเวอร์ที่ใช้งานได้ และกลับไปใช้ CPU หากเริ่มไม่ได้ ส่วน "cpu" จะไม่ใช้การ์ดจอเลย การเปลี่ยนแปลงมีผลเมื่อโหลดโมเดลครั้งถัดไป',
} satisfies Record<keyof typeof zh, string>
