# testferry

[English](README.md) · [Hướng dẫn setup](docs/setup-guide.vi.md)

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
- Service Java dùng annotation của Spring và repo component test có init schema Oracle hoặc PostgreSQL dạng file SQL. Repo database
  không bắt buộc.

## Chạy thử ví dụ

```sh
git clone https://github.com/KienNT792/testferry.git
cd testferry/examples/orders-workspace
node ../../bin/testferry.js explore
node ../../bin/testferry.js prep "GET /api/v1/orders/{id}"
```

## Setup project của bạn

Đặt thư mục testferry vào workspace chứa các repo. Cấu trúc thư mục của các repo tùy ý:

```text
workspace/
  testferry/                repo này, hoặc ví dụ script/testferry
  services/                 các repo service
  component-tests/          các repo component test tương ứng
  database/                 file SQL, không bắt buộc
  testferry-projects/       dữ liệu của bạn, do testferry tạo
```

| Bước                   | Lệnh hoặc file         | Kết quả                                            |
| ---------------------- | ---------------------- | -------------------------------------------------- |
| 1. Cài đặt             | `init`                 | agent trong Kiro biết cách dùng testferry          |
| 2. Map cặp repo        | `pair`, `pair add`     | bạn xác nhận service nào đi với repo test nào      |
| 3. Liệt kê API         | `explore`              | toàn bộ endpoint kèm test, và những chỗ chưa rõ    |
| 4. Mô tả repo test     | `config.json`          | đường dẫn và lệnh chạy test                        |
| 5. Tạo template        | `kit`, `doctor`        | base class, template, thư viện cho test mới        |
| 6. Chứng minh template | `gen <case> --compare` | kết quả trùng với một test team đã viết, bạn duyệt |

Bắt đầu bằng `node testferry\bin\testferry.js init`. Lệnh này tạo lệnh ngắn `tf` trong workspace, sau đó chỉ cần
`tf pair`, `tf next`... [Hướng dẫn setup](docs/setup-guide.vi.md) giải thích từng bước kèm
ví dụ và danh sách lỗi thường gặp. Bước 4 đến 6 chỉ tốn công ở service đầu tiên, service sau dùng lại được.

## Dùng hằng ngày

| Bạn muốn                                    | Lệnh                                         |
| ------------------------------------------- | -------------------------------------------- |
| Biết bước tiếp theo là gì và ai làm         | `next`                                       |
| Chuyển đổi hoặc viết test cho một API       | `prep "POST /orders"`, sau đó theo `next`    |
| Viết test cho API vừa làm xong              | `changes`, sau đó `next`                     |
| Sinh file, kiểm tra và chạy một case        | `build <case> --run`                         |
| Xem coverage, truy vết và rủi ro còn lại    | `report`                                     |
| Đọc kết quả của một build trên Jenkins      | `results <thư mục> --build <số>`             |
| Kiểm tra Helm chart trước khi chạy trên EKS | `cluster`                                    |
| Tạo base class, template cho repo cũ        | `kit`, sau đó `kit --write`                  |
| Bổ sung Helm chart, Jenkinsfile còn thiếu   | `stack --like <nhánh mẫu>`                   |
| Lấy DDL, procedure từ SIT cho DB test       | `schema pull`, sau đó `schema pull --write`  |
| Cập nhật tool từ file zip                   | chạy `update.cmd`                            |
| Xem hoặc sửa cặp repo                       | `pair`, `pair set <tên> --tests <đường dẫn>` |

Khi dùng Kiro, bạn chỉ cần yêu cầu, ví dụ "Dùng testferry viết test cho endpoint mới của project orders". Agent tự chạy
lệnh và dừng ở `NEXT user`, vì các quyết định đó thuộc về bạn.

## Chạy trên Kubernetes (EKS)

Jenkins cài một Helm release riêng cho mỗi build, chạy test bằng Kubernetes Job rồi gỡ release. testferry không deploy và
không cần quyền vào cụm. Tool làm hai việc:

1. **Trước khi build:** `cluster` đọc chart, Dockerfile và script để tìm lỗi chỉ xuất hiện trên cụm, ví dụ stub không được
   chép vào chart, cấu hình còn trỏ SIT, hoặc Job tự chạy lại test đã lỗi.
2. **Sau khi build:** `results` đọc báo cáo Serenity hoặc JUnit XML và cập nhật từng case. Lỗi do môi trường chưa sẵn sàng
   được ghi là `BLOCKED`, tách khỏi test sai.

Repo test chưa có Helm chart, Dockerfile, Jenkinsfile? `stack --like <nhánh mẫu>` đọc nhánh đã convert để biết cần những
thành phần nào, không chép file hay giá trị nào từ đó. Bạn nhập thông số bằng `stack fill`, rồi `stack write` sinh file.

Chi tiết: [Tests in Kubernetes](docs/cluster.md), [Setup for Kubernetes](docs/stack.md).

## An toàn dữ liệu

- `testferry-projects/` chứa dữ liệu nội bộ của bạn. Không commit thư mục này lên repo công khai.
- `dbquery` chỉ sinh câu `SELECT`, tối đa 5 dòng mỗi bảng, che cột nhạy cảm và chỉ đọc bảng đã được duyệt.
- `schema pull` dùng MCP server sẵn có trong workspace, chỉ đọc cấu trúc (bảng, khóa, sequence, source), không đọc dòng dữ
  liệu nào, và cần bạn duyệt một lần.
- `init --guard` cài hook chặn agent ghi dữ liệu qua MCP server của database. Hook giảm rủi ro nhưng không thay thế
  tài khoản chỉ đọc.

## Tài liệu

- [Hướng dẫn setup project](docs/setup-guide.vi.md)
- Tiếng Anh: [Pairs](docs/pairs.md), [The whole API](docs/explore.md), [Commands](docs/commands.md),
  [Case file](docs/case-file.md), [Tests in Kubernetes](docs/cluster.md),
  [Kit](docs/kit.md), [Setup for Kubernetes](docs/stack.md), [Update](docs/update.md), [Templates](docs/templates.md), [Test design](docs/test-design.md),
  [Database access](docs/database.md), [PostgreSQL](docs/postgresql.md), [Architecture](docs/architecture.md), [Testing](docs/testing.md)
