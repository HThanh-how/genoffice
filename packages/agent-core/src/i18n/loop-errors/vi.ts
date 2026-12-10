import { copy as zh } from './zh'
export const copy = {
  noReply: 'Mô hình không đưa ra câu trả lời. Vui lòng diễn đạt lại yêu cầu hoặc thử lại.',
  noResults:
    'Công cụ không trả về kết quả dùng được: không tìm thấy nội dung phù hợp hoặc việc tra cứu bị lỗi. Hãy thử từ khóa khác hoặc nêu yêu cầu cụ thể hơn, và kiểm tra các tệp có sẵn sàng không.',
  completed: 'Các thao tác được yêu cầu đã hoàn thành, nhưng mô hình không viết phần tóm tắt.',
  generationLimit:
    'Câu trả lời quá dài hoặc bắt đầu lặp lại nên việc tạo nội dung đã được dừng. Phần đã viết vẫn được giữ lại; hãy thử lại với yêu cầu ngắn gọn và cụ thể hơn.',
  inputUnusable:
    'Dữ liệu đầu vào của công cụ không dùng được (không phân tích được, bị cắt cụt hoặc thiếu tham số bắt buộc) {n} lần liên tiếp; đã ngừng thử lại, vui lòng gửi lại yêu cầu.',
  allErrors:
    'Mọi lệnh gọi công cụ đều thất bại trong {n} lượt liên tiếp; quá trình chạy đã dừng. Vui lòng gửi lại yêu cầu.',
  redundant:
    'Mô hình liên tục đọc lại cùng một nội dung hoặc nhận cùng một kết quả trong {n} lượt mà không tiến triển; quá trình chạy đã dừng. Vui lòng gửi lại yêu cầu.',
  identical:
    'Mô hình cứ lặp lại đúng một lượt y hệt nhau mà không tiến triển; quá trình chạy đã dừng. Vui lòng gửi lại yêu cầu.',
  streamTooLong:
    'Mô hình đã xuất hơn {mib} MiB trong một lượt; quá trình chạy đã dừng. Vui lòng gửi lại yêu cầu.',
} satisfies Record<keyof typeof zh, string>
