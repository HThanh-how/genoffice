import { copy as zh } from './zh'
export const copy = {
  noReply: '模型沒有給出回答。請換個說法重新提問，或稍後再試。',
  noResults:
    '工具沒有返回可用的結果：沒有找到符合的內容，或查詢失敗。請換用其他關鍵字或把需求說得更具體，並確認檔案可用。',
  completed: '已依要求完成操作，但模型沒有寫出總結。',
  generationLimit:
    '模型的回答過長或開始重複，已停止生成。已寫出的部分會保留；請縮小範圍或把問題說得更具體後再試。',
  inputUnusable:
    '工具參數連續 {n} 次無法使用（無法解析、被截斷或缺少必填參數），已停止重試，請重新發送請求。',
  allErrors: '工具呼叫連續 {n} 輪全部失敗，已停止執行。請重新發送請求。',
  redundant:
    '模型連續 {n} 輪重複讀取相同內容或得到相同結果，沒有任何進展，已停止執行。請重新發送請求。',
  identical: '模型一直重複完全相同的一輪，沒有任何進展，已停止執行。請重新發送請求。',
  streamTooLong: '模型在單輪中輸出超過 {mib} MiB，已停止執行。請重新發送請求。',
} satisfies Record<keyof typeof zh, string>
