# UX-03 — Quyết toán dễ hiểu
- Trang kỳ: giữ trạng thái cá nhân và điều hướng; thanh toán là điểm vào chính. Không thêm tổng ròng xuyên người.
- Tiến độ quản lý: người liên quan đến nghĩa vụ snapshot hoặc pending, proposal, dispute của kỳ. Không lấy số thành viên hiện tại làm mẫu số; người đã rời nhóm có nghĩa vụ lịch sử vẫn được tính. Thành viên thường không nhận danh sách này.
- Danh sách người chưa xong và nguyên nhân; số liệu đối soát và công nợ toàn nhóm mở khi cần. Điều kiện đóng kỳ vẫn là sc031_cycle_ready và completion row, không phải phần trăm người.
- Bù nợ: một headline theo góc nhìn người dùng, dựa trên preview hiện có. Ưu tiên chờ xác nhận, không suy ra đã trả từ bù trừ; 0đ chưa áp dụng không được đánh dấu hoàn tất. Tắt engine hoặc preview cũ thì dùng nhãn dự kiến.
- Giữ nguyên endpoint, action guard, auto-zero, xác nhận hai chiều, lịch sử, DB và navbar. Không đổi nghiệp vụ để hợp với bố cục.
- Kiểm thử: member/admin/owner/delegate, pending 0đ, đề xuất, tranh chấp, mất snapshot, kỳ không có nợ, một chiều, bù nợ hai chiều, residual, tiền đã xác nhận, màn mobile. CI và staging cần nghiệm thu trước prod.
