# UX-02 — Phạm vi xem công nợ và thanh toán

| Quyền | Công nợ / lịch sử thanh toán thường | Quyết toán theo kỳ |
|---|---|---|
| Thành viên | Chỉ khoản có mình là người trả hoặc người nhận | Chỉ khoản của mình trong kỳ đã chốt; trạng thái cá nhân |
| Chủ nhóm / admin | Mặc định cá nhân, có thể chuyển Cả nhóm để đọc | Chủ nhóm có quyền quản lý kỳ; admin thường có quyền xem tiến độ toàn nhóm theo chính sách hiện hữu |
| Người được ủy quyền quản lý kỳ | Công nợ thường theo vai trò nhóm thực tế | Quyền quản lý kỳ hiện hữu, không tự mở quyền xem toàn bộ lịch sử giao dịch ngoài kỳ |
| Người ngoài / đã rời nhóm | Không truy cập | Không truy cập |

- Data access layer kiểm tra thành viên active, nhóm chưa lưu trữ, vai trò DB. Truy vấn danh sách lọc theo người trả/nhận trước LIMIT. API detail và page dùng cùng service; ID không liên quan trả 404.
- Chủ nhóm/admin được xem, không được xác nhận hoặc từ chối thay hai bên.
- Không sửa dữ liệu, phép tính, trạng thái, bù trừ, migration, quyền tạo/chốt kỳ, hay quyền sửa khoản chi.
- Giữ dữ liệu khoản chi dùng chung và chi tiết phân chia món theo chính sách chia sẻ nhóm cũ. UX-05 sẽ tinh giản cách trình bày tổng số tiền khoản chi; không coi phạm vi này là chính sách ẩn toàn bộ chi tiêu nhóm.
- Kiểm thử smoke trên database fixture: owner, member, admin, hạ quyền, outsider, detail ID trực tiếp và quyền xác nhận. Không chạy các thao tác kiểm thử trên production.
- Tham chiếu: https://nextjs.org/docs/app/guides/authentication (authorization gần nguồn dữ liệu, Route Handlers kiểm tra quyền).
