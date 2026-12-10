import { copy as zh } from './zh'
export const copy = {
  busy: 'Mô hình cục bộ vẫn đang xử lý yêu cầu trước. Vui lòng đợi hoàn tất hoặc nhấn Dừng, rồi gửi lại.',
  notReady:
    'Mô hình cục bộ chưa sẵn sàng. Mở Cài đặt, tải xuống hoặc tải lại mô hình trò chuyện cục bộ, rồi thử lại.',
  contextOverflow:
    'Cuộc hội thoại quá dài đối với mô hình cục bộ. Hãy bắt đầu cuộc trò chuyện mới, hoặc tăng kích thước ngữ cảnh trong Cài đặt.',
  insufficientRam:
    'Không đủ bộ nhớ trống để chạy mô hình cục bộ (cần ít nhất 2.5 GiB). Hãy đóng các chương trình khác rồi thử lại.',
  nativeCrash:
    'Tiến trình mô hình cục bộ đã dừng bất ngờ. Vui lòng gửi lại yêu cầu; hệ thống sẽ tự khởi động lại.',
  modelDamaged:
    'Tệp mô hình cục bộ bị thiếu hoặc bị hỏng. Mở Cài đặt, xóa mô hình rồi tải xuống lại.',
} satisfies Record<keyof typeof zh, string>
