import type { zh } from './zh'

export const copy = {
  using: 'इस पर चल रहा है: {name}',
  cpu: 'CPU',
  fellBack: 'GPU बैकएंड शुरू नहीं हो सका, इसलिए मॉडल CPU पर चल रहा है।',
  fellBackLowMemory: 'GPU के लिए पर्याप्त खाली मेमोरी नहीं है, इसलिए मॉडल CPU पर चल रहा है।',
  fellBackPrevious:
    'GPU पर पिछला रन पूरा नहीं हुआ, इसलिए मॉडल CPU पर चल रहा है। दोबारा कोशिश करने के लिए Vulkan चुनें।',
  gpuNote:
    '"auto" काम करने वाला ड्राइवर मिलने पर ग्राफ़िक्स कार्ड (Vulkan) इस्तेमाल करता है और शुरू न होने पर CPU पर लौट आता है। "cpu" कभी ग्राफ़िक्स कार्ड इस्तेमाल नहीं करता। बदलाव अगली बार मॉडल लोड होने पर लागू होता है।',
} satisfies Record<keyof typeof zh, string>
