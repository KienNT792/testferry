# testferry

[English](README.md)

testferry chuyển đổi và viết component test cho service Java. Script đọc code, schema database và test cũ rồi sinh
file test. AI agent hoặc người dùng chỉ điền các giá trị cần phán đoán.

## Vì sao cần

Cách làm thủ công là gọi môi trường dùng chung, chép response vào test rồi lặp lại. Cách này chậm, phụ thuộc
service khác và để lại dữ liệu rác. Nếu giao toàn bộ cho AI, agent phải đọc hàng nghìn dòng cho mỗi endpoint và dễ
tự bịa phần không tìm thấy.

| Script làm                                                   | Agent hoặc người dùng làm             |
| ------------------------------------------------------------ | ------------------------------------- |
| Tìm bảng, procedure, downstream, cache, message của endpoint | Chọn dữ liệu test                     |
| Lấy toàn bộ assertion từ test cũ                             | Xác định kết quả mong đợi theo đặc tả |
| Suy ra test condition từ validation và exception             | Quyết định condition nào bỏ qua       |
| Sinh câu lệnh `INSERT`, `DELETE`, stub và test class         |                                       |
| Kiểm tra kết quả, chạy test hai lần                          | Duyệt những phần chưa có căn cứ       |

## Yêu cầu

- Node.js 18 trở lên. Không cần package nào khác, không cần mạng.
- Service Java dùng annotation của Spring và repo component test có init schema Oracle dạng file SQL. Repo database
  không bắt buộc.

## Chạy thử ví dụ

```sh
git clone https://github.com/KienNT792/testferry.git
cd testferry/examples/orders-workspace
node ../../bin/testferry.js plan
node ../../bin/testferry.js prep "GET /api/v1/orders/{id}"
```

## Dùng cho dự án của bạn

Nếu máy không dùng được Git với GitHub, chọn **Code > Download ZIP**, giải nén và đổi tên thư mục thành `testferry`.
Đặt thư mục này cạnh các repo:

```text
workspace/
  testferry/                repo này
  services/                 các repo service, cấu trúc thư mục tùy ý
  component-tests/          các repo component test tương ứng
  database/                 file SQL, không bắt buộc
  testferry-projects/       dữ liệu của bạn, do testferry tạo
```

```bat
node testferry\bin\testferry.js init
node testferry\bin\testferry.js pair
node testferry\bin\testferry.js pair add
node testferry\bin\testferry.js next
```

### Map cặp repo service và component test

| Lệnh                                 | Tác dụng                                                         |
| ------------------------------------ | ---------------------------------------------------------------- |
| `pair`                               | Xem các cặp đã lưu, cặp được gợi ý và repo chưa có cặp           |
| `pair add`                           | Hỏi lần lượt đường dẫn service, component test, database rồi lưu |
| `pair add --all`                     | Lưu tất cả cặp được gợi ý, sau đó hỏi xác nhận từng cặp          |
| `pair set <tên> --tests <đường dẫn>` | Sửa đường dẫn. Cặp đã sửa phải xác nhận lại                      |
| `pair confirm <tên>`                 | Hiện căn cứ và hỏi xác nhận                                      |
| `pair remove <tên>`                  | Xóa cặp khỏi danh sách, không đụng vào repo                      |

Các cặp nằm trong `testferry-projects/pairs.json`. Căn cứ để xác nhận là số endpoint của service mà test thực sự gọi,
không chỉ là tên thư mục. testferry không làm việc với cặp chưa được xác nhận.

Lệnh `next` luôn cho biết ai làm bước tiếp theo và làm thế nào:

- `NEXT agent`: agent thực hiện, sau đó chạy lệnh ở dòng `RUN`.
- `NEXT user`: bạn cần quyết định, ví dụ duyệt template hoặc thêm object vào init schema.

Sau khi chạy `init`, bạn chỉ cần yêu cầu agent trong Kiro: "Dùng testferry chuyển đổi test của project orders".

## Liệt kê toàn bộ API

`explore` ghi danh sách mọi endpoint kèm test cũ, case và trạng thái vào `apis.md`. Lệnh này cũng chỉ ra những chỗ trong
code có thể còn endpoint mà tool không đọc được. Mỗi chỗ cần một câu trả lời: thêm vào `extraEndpoints` trong
`config.json`, hoặc bạn ghi lý do bỏ qua vào `ignored` trong `approvals.json`.

Để đối chiếu với service đang chạy:

```bat
curl http://localhost:8080/v3/api-docs -o api-docs.json
node testferry\bin\testferry.js explore --openapi api-docs.json
```

## Quy trình cho một endpoint

1. `prep "POST /orders"` tạo packet và case file.
2. Agent đọc packet, điền mọi dấu `"?"` trong case file.
3. `build <case>` sinh file và kiểm tra.
4. `run <case>` compile rồi chạy test hai lần để phát hiện dữ liệu chưa dọn sạch.
5. `report` tạo báo cáo truy vết từ endpoint đến case, căn cứ, test condition và kết quả.

Với API vừa viết xong, chạy `changes` để tìm endpoint mới hoặc đã đổi, sau đó chạy `next`.

## An toàn dữ liệu

- `testferry-projects/` chứa dữ liệu nội bộ của bạn. Không commit thư mục này lên repo công khai.
- `dbquery` chỉ sinh câu `SELECT`, tối đa 5 dòng mỗi bảng, che cột nhạy cảm và chỉ đọc bảng đã được duyệt.
- `init --guard` cài hook chặn agent ghi dữ liệu qua MCP server của database. Hook giảm rủi ro nhưng không thay thế
  tài khoản chỉ đọc.

Tài liệu chi tiết bằng tiếng Anh nằm trong [docs](docs/getting-started.md).
