# UX-01 — Văn phong nghiệp vụ Group Expense

Áp dụng cho giao diện tiếng Việt; ưu tiên từ quen thuộc, một hành động rõ. Không thay đổi phép tính, schema, route, quyền, trạng thái DB hay sự kiện đã lưu.

| Ngữ cảnh | Nhãn chuẩn |
|---|---|
| Expense | Khoản chi |
| Payable / receivable | Cần trả / Cần nhận |
| Khoản nợ chưa hết | Còn nợ |
| Tiền đã chuyển, chưa xác nhận | Chờ [Tên] xác nhận / Chờ bạn xác nhận |
| Xác nhận hai phía | Đã hoàn tất (giao dịch thanh toán) |
| Bù trừ không chuyển tiền | Đã bù nợ; không gọi là đã trả tiền |
| Nợ trước bù trừ | Cần trả / Cần nhận (trước bù nợ) |
| Chuẩn bị kỳ | Bật quyết toán |
| Cho phép giao dịch trong kỳ | Mở thanh toán theo kỳ (khác bật quyết toán) |
| Kỳ đã khóa số liệu | Đã chốt số liệu (khác kỳ hoàn tất) |
| Kỳ đóng | Đã quyết toán xong |
| Recurring | Chi định kỳ |
| Dispute | Trao đổi về khoản nợ |

## Quy tắc
- Không dùng “Đã hoàn tất” cho giao dịch pending; không coi thông báo lịch sử là trạng thái hiện tại. Không khẳng định xác minh ngân hàng.
- Phân biệt số tiền trước bù nợ, số tiền cần chuyển, số tiền đang chờ và số tiền đã xác nhận.
- Phân biệt bật quyết toán để chuẩn bị/chốt kỳ và mở thanh toán theo kỳ. Không đổi các cờ kỹ thuật hoặc quyền của owner.
- Dùng tên người khi có dữ liệu; người ngoài giao dịch không được gán hành động xác nhận.
- Nội dung lỗi nói rõ vấn đề và bước tiếp theo. Giữ thông tin cần kiểm tra tại màn đối soát.
- Giữ cảnh báo công nợ chưa thay đổi khi chưa xác nhận.
- Giữ so khớp với title/body cũ của notification producer; chỉ đổi nhãn presentation theo event kind.
- UX-01 chỉ sửa văn phong; gom công nợ theo người, giảm metric, đổi quyền và thiết kế màn hình nằm ở các bước sau.

Tham khảo: https://www.nngroup.com/articles/10-usability-heuristics/ và https://www.nngroup.com/articles/error-message-guidelines/.
