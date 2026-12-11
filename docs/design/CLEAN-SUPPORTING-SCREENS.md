# UX-05 — Tinh giản các màn còn lại
- Nhóm của tôi: tên nhóm và vai trò, công nợ cá nhân hai chiều (nợ gốc còn lại, chưa tự bù). Không hiện số 0, không suy ra đã hoàn tất quyết toán.
- Trang nhóm: Phần của bạn và Tổng chi nhóm từ tất cả khoản chi còn hiệu lực kể từ khi tạo nhóm, không phụ thuộc bộ lọc chốt và không phải số tiền đã trả. Đọc SQL chính xác, không lấy tổng từ 100 khoản hiển thị. Giữ thứ tự ưu tiên khoản đủ điều kiện chốt, phân trang 100.
- Chi tiết khoản chi: phần chia của cá nhân và người ứng tiền trước; mặc định chỉ nợ của mình; chủ nhóm/admin có phạm vi cả nhóm và đối soát. Các món chia chung vẫn xem được theo chính sách cũ. Giữ quyền sửa/xóa/chốt của người tạo và xác nhận thanh toán.
- Form: thu gọn khoảng cách, chọn tất cả người chia khi cần. Giữ mặc định, validation, idempotency, notes, draft và payload.
- Chi định kỳ: lần phát sinh tới hoặc tạm dừng, số tiền và lịch sử; không đổi lịch hoặc worker.
- Thông báo: chỉ navbar hiện số chưa đọc; số chính xác vẫn có live region cho accessibility. Thao tác đọc tất cả/xóa đã đọc trong menu React; giữ xác nhận xóa, không sửa logic polling.
- Cá nhân: gọn phần hồ sơ và đưa số thiết bị xuống chi tiết. Giữ cơ chế cài PWA, push, đăng xuất và phiên.
- Không migration, không thay thuật toán, không sửa dữ liệu gốc hay quyền. Chưa nghiệm thu mobile; CI và staging phải pass trước prod.
