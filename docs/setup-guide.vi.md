# Setup một project

[English](setup-guide.md)

Hướng dẫn này đưa một service từ chưa có gì đến test hoàn chỉnh đầu tiên. Mỗi service chỉ cần setup một lần. Từ service
thứ hai, phần lớn các bước rất ngắn vì có thể dùng lại template của service đầu.

| Bước                                                       | Ai làm                | Kết quả                                      |
| ---------------------------------------------------------- | --------------------- | -------------------------------------------- |
| [1. Cài đặt](#1-cài-đặt)                                   | bạn                   | tool nằm trong workspace                     |
| [2. Map cặp repo](#2-map-cặp-repo)                         | bạn                   | `pairs.json` có cặp đã xác nhận              |
| [3. Liệt kê API](#3-liệt-kê-api)                           | agent, bạn quyết định | `apis.md` không còn chỗ mở                   |
| [4. Điền config.json](#4-điền-configjson)                  | agent hoặc bạn        | đường dẫn và lệnh của repo test              |
| [5. Viết template](#5-viết-template)                       | agent hoặc bạn        | ba file sinh ra test giống test của team     |
| [6. Chứng minh template](#6-chứng-minh-template)           | agent, bạn duyệt      | kết quả trùng với một test team đã viết      |
| [7. Bảo vệ database](#7-bảo-vệ-database)                   | bạn, không bắt buộc   | agent không ghi được vào database dùng chung |
| [8. Hoàn thành test đầu tiên](#8-hoàn-thành-test-đầu-tiên) | agent                 | một case chạy đạt hai lần                    |

Ở bất kỳ lúc nào, lệnh `next` cho biết đang ở bước nào và ai làm.

## Chuẩn bị

- [ ] Node.js 18 trở lên: `node --version`
- [ ] Repo service và repo component test tương ứng đã có trên máy
- [ ] Repo test có file init schema (`CREATE TABLE ...`)
- [ ] Nếu team đã có test viết theo cách mới: một test được coi là chuẩn, dùng làm mẫu cho template
- [ ] Nên có nhưng không bắt buộc: repo database và local stack để chạy test

Mọi lệnh chạy ở thư mục gốc của workspace, dùng `cmd` hoặc PowerShell.

## 1. Cài đặt

Đặt tool vào workspace. Vị trí tùy ý, ví dụ `testferry` hoặc `script\testferry`. Các lệnh dưới đây dùng `testferry`; nếu
đặt chỗ khác thì đổi phần đầu của đường dẫn.

```bat
git clone https://github.com/KienNT792/testferry.git
```

Nếu máy không dùng được Git với GitHub, chọn **Code > Download ZIP**, giải nén và đổi tên thư mục thành `testferry`.

```text
workspace\
  .kiro\
  testferry\
  services\shop\orders-service\
  component-tests\shop\orders-ct\
  database\orders-db\
```

```bat
node testferry\bin\testferry.js init
```

```text
write   C:\work\workspace\.kiro\skills\testferry\SKILL.md
Workspace: C:\work\workspace
```

**Kiểm tra dòng `Workspace`.** Nếu sai thư mục, chạy `set TESTFERRY_WORKSPACE=C:\work\workspace` rồi chạy lại `init`. Lệnh
`init` cũng cài skill để agent trong Kiro biết cách dùng testferry.

Rút gọn lệnh trong một phiên terminal:

| Terminal   | Lệnh                                                    | Sau đó dùng |
| ---------- | ------------------------------------------------------- | ----------- |
| `cmd`      | `doskey tf=node testferry\bin\testferry.js $*`          | `tf next`   |
| PowerShell | `function tf { node testferry\bin\testferry.js @args }` | `tf next`   |

## 2. Map cặp repo

```bat
node testferry\bin\testferry.js pair
node testferry\bin\testferry.js pair add
```

`pair` gợi ý service nào đi với repo test nào. `pair add` hỏi lần lượt các đường dẫn và tên, sau đó hiện căn cứ:

```text
orders
  service          services/shop/orders-service
  component tests  component-tests/shop/orders-ct
  database         database/orders-db
  evidence         the tests call 2 of 3 endpoints of the service
                   for example /api/v1/orders, /api/v1/orders/{orderId}
Do these folders belong together? [y/N]
```

Chỉ trả lời `y` khi đúng cặp. Con số thấp là bình thường nếu có ít test cũ. Nếu là 0, cần kiểm tra lại.

Sau khi xác nhận, tool tạo thư mục `testferry-projects\orders`. Cách sửa cặp và map nhiều repo: [Pairs](pairs.md).

## 3. Liệt kê API

```bat
node testferry\bin\testferry.js explore
```

```text
3 endpoints: 0 with a case, 2 with only an old test, 1 without a test, 0 left out
List: testferry-projects/orders/apis.md
```

Dòng `OPEN` chỉ ra chỗ có thể còn endpoint mà tool không đọc được. Mỗi chỗ cần một câu trả lời trước khi viết test mới.
Nếu service chạy được, nên đối chiếu với trang OpenAPI của service. Chi tiết: [The whole API](explore.md).

## 4. Điền config.json

Trong `testferry-projects\orders\config.json`, tool để `"?"` ở những giá trị không tự biết được.

| Key                | Điền gì                                                           | Tìm ở đâu                                     |
| ------------------ | ----------------------------------------------------------------- | --------------------------------------------- |
| `tests`            | thư mục chứa test cũ                                              | thường tool tự tìm được                       |
| `initSchema`       | file SQL tạo database local                                       | phần volume của database trong `compose.yaml` |
| `outputs[].path`   | vị trí của ba loại file, dùng `{{suite}}` làm tên                 | thư mục của test mẫu                          |
| `testClass`        | tên test class, ví dụ `{{suite}}Test`                             | test mẫu                                      |
| `commands.compile` | lệnh compile test, ví dụ `mvn -q test-compile`                    | pipeline của team                             |
| `commands.test`    | lệnh chạy một class, ví dụ `mvn -q test -Dtest={{testClass}}`     | pipeline của team                             |
| `cleanedTables`    | bảng được procedure truncate dọn trước mỗi lần chạy, hoặc `["*"]` | base class của test                           |
| `firstId`          | id case đầu tiên, nếu cần tránh trùng id đã có                    | các file data hiện có                         |

Đường dẫn tính từ repo component test. Ví dụ hoàn chỉnh:

```json
{
  "tests": "src/test/java",
  "initSchema": "docker/init.sql",
  "testClass": "{{suite}}Test",
  "outputs": [
    {
      "per": "endpoint",
      "template": "templates/data.csv.tpl",
      "path": "src/test/resources/data/{{suite}}.csv"
    },
    {
      "per": "stub",
      "template": "templates/stub.json.tpl",
      "path": "stubs/{{suite}}-{{caseId}}-{{stubIndex}}.json"
    },
    {
      "per": "endpoint",
      "template": "templates/test.java.tpl",
      "path": "src/test/java/com/example/orders/{{testClass}}.java"
    }
  ],
  "commands": {
    "compile": "mvn -q test-compile",
    "test": "mvn -q test -Dtest={{testClass}}"
  }
}
```

Nếu test chạy trên Kubernetes, `cluster` khai báo Helm chart, ví dụ `"cluster": { "chart": "helm/orders" }`. Project mới có sẵn
giá trị này khi tool tìm thấy chart. Nếu máy bạn không chạy được test, đặt `"test": ""`, khi đó kết quả chỉ lấy từ build.
Chi tiết: [Tests in Kubernetes](cluster.md). Repo chưa có chart? Xem [Setup for Kubernetes](stack.md).

## 5. Viết template

**Repo chỉ có test cũ?** Để testferry tự sinh mọi thứ mà test mới cần: base class, template, cấu hình Serenity. Với
`pom.xml` sẵn có, tool chỉ thêm thư viện còn thiếu, không thay file:

```bat
node testferry\bin\testferry.js kit
node testferry\bin\testferry.js kit --write
```

Sau đó compile, xem `git diff`, duyệt template như ở bước 6 và bỏ qua phần còn lại của bước 5 và 6. Chi tiết:
[Kit](kit.md).

**Team đã có test viết theo cách mới?** Viết template giống các test đó.

Template là bản sao của test mẫu, trong đó phần thay đổi được thay bằng biến. Làm lần lượt từng file của test mẫu.

**File data.** Team đang viết:

```csv
case_id,sql_1,sql_2
cleanup,DELETE FROM CUSTOMER_ORDER,DELETE FROM ACCOUNT WHERE ID = 1
1001,"INSERT INTO ACCOUNT (ID, TIER) VALUES (1, 'GOLD')",
```

`templates\data.csv.tpl` trở thành:

```text
case_id,sql_1,sql_2
{{#cleanupPairs}}
cleanup,{{csv 0}},{{csv 1}}
{{/cleanupPairs}}
{{#cases}}
{{#dmlPairs}}
{{csv caseId}},{{csv 0}},{{csv 1}}
{{/dmlPairs}}
{{/cases}}
```

**Test class.** Team đang viết:

```java
@Test
void createOrder() {
    Response response = given().body("{\"accountId\":1}").request("POST", "/api/v1/orders");
    verify(response, 201, "{\"status\":\"PENDING\"}");
}
```

Phần method trong `templates\test.java.tpl` trở thành:

```text
{{#cases}}
@Test
void {{caseName}}() {
    Response response = given().body("{{java request.body}}").request("{{method}}", "{{java request.path}}");
    verify(response, {{expected.code}}, "{{java expected.body}}");
}
{{/cases}}
```

Quy tắc:

- Import, base class, phần xác thực và xóa cache chép nguyên văn. Chỉ phần khác nhau giữa các test mới dùng biến.
- Dùng `{{java ...}}` trong chuỗi Java, `{{csv ...}}` trong CSV, `{{json ...}}` trong JSON. Tool tự thêm dấu nháy và escape.
- Xóa dòng có `TESTFERRY-SAMPLE`. Còn dòng này thì `doctor` còn báo lỗi.
- Test của bạn không có file stub thì xóa mục đó khỏi `outputs`. Có thêm loại file khác thì thêm mục.

Cú pháp và danh sách biến: [Templates](templates.md). Sau đó kiểm tra, lặp lại đến khi không còn `ERROR`:

```bat
node testferry\bin\testferry.js doctor
```

## 6. Chứng minh template

Cho tool sinh lại chính test mẫu rồi so với bản gốc:

```bat
node testferry\bin\testferry.js prep "POST /api/v1/orders" --name OrderCreate
```

1. Chọn `--name` sao cho đường dẫn trong `outputs` trỏ đúng vào file của test mẫu.
2. Điền `cases\OrderCreate.json` đúng bằng dữ liệu của test mẫu: id, tên, các dòng data, stub, giá trị mong đợi.
3. So sánh. Lệnh này không ghi file test nào:

```bat
node testferry\bin\testferry.js gen OrderCreate --compare
```

```text
SAME    src/test/resources/data/OrderCreate.csv
SAME    stubs/OrderCreate-100001-1.json
DIFFERS src/test/java/com/example/orders/OrderCreateTest.java: 1 lines only in the file, 1 only in testferry
  file      - .header("X-User", "qa")
  testferry + .header("X-User", "tester")
```

| Kết quả   | Ý nghĩa và cách xử lý                                                            |
| --------- | -------------------------------------------------------------------------------- |
| `SAME`    | giống nhau, chỉ có thể khác khoảng trắng                                         |
| `ORDER`   | cùng nội dung nhưng khác thứ tự dòng. Chấp nhận được nếu thứ tự không quan trọng |
| `DIFFERS` | khác về hình thức thì sửa template, khác về dữ liệu thì sửa case                 |
| `MISSING` | đường dẫn trong `outputs` hoặc `--name` trỏ sang file khác                       |

Khi chỉ còn khác tên, thứ tự và định dạng, **bạn** duyệt trong `testferry-projects\orders\approvals.json`:

```json
{ "templates": true }
```

Chỉ đổi giá trị này, giữ nguyên các giá trị khác. Mọi test về sau phụ thuộc vào bước này, vì vậy không duyệt khi còn một
khác biệt chưa giải thích được.

Test mẫu đã có sẵn, nên `build OrderCreate` không ghi đè khi nội dung còn khác. Dùng `--force` nếu muốn testferry quản lý
test này từ nay, hoặc xóa case file nếu muốn giữ nguyên test mẫu.

## 7. Bảo vệ database

Chỉ cần khi agent có MCP server nối vào database dùng chung như SIT:

```bat
node testferry\bin\testferry.js init --guard
```

Hook này chặn agent ghi dữ liệu. Nếu tool không nhận ra tên server, thêm `--mcp <tên>`. Sau đó khởi động lại phiên Kiro.
Chỉ có tài khoản database chỉ đọc mới bảo vệ chắc chắn. Chi tiết: [Database access](database.md).

## 8. Hoàn thành test đầu tiên

Yêu cầu agent trong Kiro:

> Dùng testferry chuyển đổi test của project orders. Làm trước một endpoint.

Hoặc tự làm theo từng bước:

```bat
node testferry\bin\testferry.js next
```

| Kết quả      | Bạn làm gì                                                                 |
| ------------ | -------------------------------------------------------------------------- |
| `NEXT agent` | không cần làm gì. Nếu không dùng agent: đọc `READ`, sửa `EDIT`, chạy `RUN` |
| `NEXT user`  | đưa ra quyết định. Dòng `WHY` nêu lý do                                    |

Setup hoàn tất khi:

- [ ] `pair` hiện `ok` ở project
- [ ] `explore` không còn `OPEN`
- [ ] `doctor` không còn `ERROR`
- [ ] `approvals.json` có `"templates": true`
- [ ] `run <case>` hiện `PASS test run 1` và `PASS test run 2`, hoặc `results` cho thấy mọi case của build đều đạt

## Service tiếp theo

```bat
node testferry\bin\testferry.js pair add payment --service services\shop\payment-service --tests component-tests\shop\payment-ct
node testferry\bin\testferry.js pair confirm payment --like orders
```

`--like` chép template và cấu hình. Kiểm tra lại đường dẫn output và tên package trong template rồi làm tiếp từ bước 3.
Vẫn phải làm lại bước 6 vì repo khác có thể có cách viết khác.

## Commit những gì

| Đường dẫn trong `testferry-projects`                                    | Commit                                                       |
| ----------------------------------------------------------------------- | ------------------------------------------------------------ |
| `pairs.json`                                                            | có, trong repo private của team                              |
| `<tên>/config.json`, `approvals.json`, `templates/`, `cases/`, `locks/` | có, cùng repo đó                                             |
| `<tên>/apis.md`, `known.json`, `report.md`, `results.json`              | có, nếu muốn chia sẻ tiến độ                                 |
| `<tên>/work/`                                                           | không: packet, log và câu truy vấn. Đã có trong `.gitignore` |

Thư mục này mô tả hệ thống nội bộ. Không đưa lên repo công khai.

## Cập nhật testferry

Máy không vào được GitHub: `update.cmd` đưa file zip vừa tải vào repo của công ty, commit, push và cập nhật skill cho Kiro.
Xem [Update from a ZIP file](update.md).

Thay thư mục `testferry` bằng bản mới rồi chạy lại `init`, thêm `--guard` nếu đang dùng. Dữ liệu của bạn nằm ngoài thư mục
này nên không bị ảnh hưởng. Nên đọc [changelog](../CHANGELOG.md) trước.

## Lỗi thường gặp

| Thông báo                                                   | Nguyên nhân và cách xử lý                                                                            |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `Folder not found: ... (searched in ...)`                   | sai đường dẫn, hoặc tool nhận sai workspace. Xem bước 1                                              |
| `... holds several repositories. Choose one`                | bạn nhập thư mục chứa nhiều repo. Chọn một thư mục trong danh sách                                   |
| `No pair is confirmed yet`, `The pair ... is not confirmed` | chạy `pair confirm <tên>`. Đổi đường dẫn thì phải xác nhận lại                                       |
| `the service folder has no HTTP endpoint`                   | nhập ngược service và test, hoặc module nằm sâu hơn một cấp                                          |
| `"initSchema" does not exist`                               | đường dẫn tính từ repo component test, không phải từ workspace                                       |
| `... is still the sample`                                   | xóa dòng `TESTFERRY-SAMPLE` sau khi viết xong template                                               |
| `no value for {{...}}`                                      | gõ sai tên biến trong template. Danh sách biến ở [Templates](templates.md)                           |
| `These files exist and were not written by testferry`       | file do người khác viết hoặc đã sửa tay. So bằng `gen <case> --compare` rồi mới quyết định `--force` |
| `Run 1 passed and run 2 failed`                             | test để lại dữ liệu. Thêm bảng đó vào `cleanup` của case                                             |
| `not valid JSON ... Write paths with "/"`                   | đường dẫn Windows có dấu `\` trong file JSON                                                         |
| `Unknown option`                                            | gõ sai, hoặc option của lệnh khác. Xem [Commands](commands.md)                                       |
