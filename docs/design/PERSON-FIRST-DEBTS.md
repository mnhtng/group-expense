# UX-04 — Công nợ theo người

- Cần trả/Cần nhận tách riêng. Mỗi ID người dùng là một mục; cùng tên không được gộp. Tổng cá nhân có thể cộng các nhóm vì schema chỉ cho phép VND; không thực hiện bù nợ xuyên nhóm hoặc xuyên người.
- Tổng từ nghĩa vụ còn dư hợp lệ trong PostgreSQL, không từ danh sách 250/500 entries. Chỉ đếm nghĩa vụ còn dư; số tiền đang chờ xác nhận vẫn thuộc công nợ, tiền có thể thanh toán là chỉ số riêng.
- Mở người để xem chi tiết khoản chi phân trang 50; mỗi khoản giữ link gốc. Chủ nhóm/admin có tab Cả nhóm theo cặp có hướng (chỉ còn công nợ); lịch sử hoàn tất vẫn giữ.
- Lịch sử trả tiền cá nhân có phân trang và lọc theo người/hướng/nhóm. Đây là lịch sử cash settlement thông thường, chứng từ bù nợ và paired cash trong kỳ vẫn tra cứu qua chi tiết nghĩa vụ/kỳ.
- Link thanh toán theo người mở đúng cặp trong một nhóm, chỉ hai bên liên quan được thao tác. Tối đa 50 khoản/lần như API hiện hữu; chuyển trang không giữ lựa chọn chưa gửi. Không có thanh toán gộp xuyên nhóm. Form tổng quát cũ không thay đổi cap 500.
- Bảo toàn dữ liệu gốc, quyền, engine, hai phía xác nhận, auto-close, navbar. Không migration, không sửa nghiệp vụ tính tiền. Staging CI và kiểm thử mobile trước prod.
