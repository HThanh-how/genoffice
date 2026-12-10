import { copy as zh } from './zh'
export const copy = {
  busy: '本機模型仍在處理上一個請求。請等它完成，或按下停止後再重新發送。',
  notReady: '本機模型尚未就緒。請開啟「設定」，下載或重新載入本機聊天模型後再試。',
  contextOverflow: '對話對本機模型來說太長。請開始新的對話，或在「設定」中增加上下文長度。',
  insufficientRam: '可用記憶體不足，無法執行本機模型（至少需要 2.5 GiB）。請關閉其他程式後再試。',
  nativeCrash: '本機模型程序意外停止。請重新發送請求，系統會自動重新啟動。',
  modelDamaged: '本機模型檔案遺失或已損壞。請開啟「設定」，刪除該模型後重新下載。',
} satisfies Record<keyof typeof zh, string>
