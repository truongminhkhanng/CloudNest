# CloudNest Unified

© 2026 truongminhkhang.com

CloudNest mở cùng một repo GitHub riêng trong File Explorer và trên một domain chạy Cloudflare Workers. Bạn có thể bật từng phần riêng. Khi cả hai cùng chạy, hãy chọn **cùng repo và cùng nhánh**. Tắt máy Windows xong, domain vẫn đọc và ghi trực tiếp vào GitHub.

## Sử dụng giao diện web

Mở **Tổng quan** để truy cập nhanh các tệp trong kho. Trên máy tính, bấm một lần để chọn, bấm đúp để mở. Trên màn hình cảm ứng, chạm vào tên để mở. Menu ba chấm có các thao tác như đổi tên, di chuyển và gắn sao. **Gần đây** và **Có gắn sao** được lưu riêng cho từng repo và nhánh trong trình duyệt đang dùng.

Kéo tệp vào thư mục đích hoặc chọn **Tải tệp lên**. Mở **Hoạt động** ở góc phải để xem đợt tải gần nhất của tab, thư mục đích và kết quả từng tệp. Giữ tab mở trong khi tải. Trên domain, trạng thái **Đã lưu trên GitHub** xuất hiện sau khi kho xác nhận. Trong bản chạy cục bộ với Node, tệp được lưu vào thư mục dữ liệu trên máy.

## Dùng cùng nhánh trên nhiều thiết bị

1. Trên domain, mở **Chọn nhánh dữ liệu**. Gõ một phần tên vào **Lọc nhanh nhánh**, chọn nhánh rồi xem nhánh có danh mục CloudNest, NAS cũ hay đang trống.
2. Bấm **Dùng nhánh và sao chép liên kết**. Web chuyển sang nhánh vừa chọn và sao chép liên kết chứa tên repo và nhánh. Nếu trình duyệt yêu cầu sao chép thủ công, liên kết sẽ hiện ngay bên dưới. Để chỉ đổi nhánh trên web, chọn **Dùng nhánh này**.
3. Trên thiết bị khác, chọn cùng kho và nhánh. Nếu dùng ứng dụng Windows, bạn có thể dán liên kết vừa sao chép. Nếu đang dùng một ổ khác và muốn giữ ổ đó, chọn **Thêm ổ**. Dán liên kết vào **Repo hoặc liên kết nhánh**. Bấm **Kết nối GitHub** để app quét và chọn đúng nhánh. Bấm **Gắn ổ đã chọn** rồi **Mở trong Explorer**.

Khi chỉ nhập tên repo, bạn cũng có thể tự chọn trong danh sách **Nhánh dữ liệu**. Bấm **Quét lại nhánh** để cập nhật danh sách sau khi tạo hoặc đổi tên nhánh trên GitHub. Mỗi thiết bị nhớ lựa chọn riêng. Để tiếp tục thấy cùng thư mục sau khi đổi nhánh, chọn lại trên cả hai.

## Dùng trên Windows

1. Cài [Git for Windows](https://gitforwindows.org/) với Git Credential Manager và [WinFsp](https://winfsp.dev/rel/). App Windows x64 dùng .NET Framework 4.8.
2. Mở `CloudNest-Windows.exe` (trong gói dự án ở `dist\windows`). File này chứa cả giao diện và thành phần quét nhánh, và tự đặt chúng vào thư mục ứng dụng của tài khoản Windows.
3. Nhập URL **repo dữ liệu private** hoặc `owner/repo`, bấm **Kết nối GitHub** rồi đăng nhập nếu được yêu cầu. Khi app hiển thị danh sách, chọn nhánh rồi chọn ký tự ổ còn trống (mặc định **U:**). Với repo mới, hãy tạo một README trên GitHub để có commit và nhánh đầu tiên. Tài khoản kết nối cần quyền ghi lên nhánh đó.
   Nhánh có nhãn **NAS cũ** mở trực tiếp danh mục `pc-nas.json`. Nhánh **CloudNest** dùng chung danh mục với web. Để tạo nhánh riêng, chọn nhánh nguồn rồi bấm **Tạo nhánh…**. Nhánh mới bắt đầu với cùng các tệp tại thời điểm tạo. Tắt ổ đang gắn trước khi kết nối sang nhánh khác.
4. Chọn **Gắn ổ đã chọn**. App nhớ repo, nhánh và ký tự ổ theo tài khoản Windows. Git Credential Manager quản lý thông tin đăng nhập. Nếu GitHub thu hồi quyền, bấm **Kết nối GitHub** để đăng nhập lại.
   Ký tự ổ chỉ quyết định đường dẫn trong Explorer. Để đổi từ N: sang U: trên cùng dữ liệu, chờ trạng thái **Đã đồng bộ**, chọn **Tắt ổ**, giữ nguyên repo và nhánh, chọn **U:** nếu còn trống rồi bấm **Gắn ổ đã chọn**. Các lối tắt và ứng dụng dùng đường dẫn N: cần chuyển sang U:.
5. Chọn **Mở trong Explorer** để tạo thư mục, sao chép, đổi tên, đọc hoặc xóa tệp. **Hoạt động đồng bộ** hiển thị phần tệp đang gửi, kết quả hoặc lỗi. Đóng cửa sổ cài đặt vẫn cho phép ổ chạy. Dùng **Tắt ổ** khi cần tháo.
6. **Bật ổ khi đăng nhập Windows** được chọn sẵn và áp dụng khi kết nối thành công. Nếu chuyển bộ chương trình sang đường dẫn mới, mở app ở chỗ mới rồi tắt/bật lại tùy chọn này.

Máy kết nối ra GitHub qua HTTPS. App ổ đĩa không mở cổng nhận kết nối. Chỉ danh mục, hàng chờ ghi và cài đặt nằm ở `%LOCALAPPDATA%\CloudNest Unified`. Duyệt thư mục tải metadata. Đọc nội dung mới lấy phần tệp cần dùng vào RAM. Tệp đang gửi cần chỗ trống tạm trên máy. Sau khi đồng bộ thành công, app dọn các phần chờ. Explorer có thể hiển thị dung lượng của ổ chứa hàng chờ. Các ứng dụng Windows có thể tạo bản tạm riêng khi mở tài liệu.

## Dùng trên domain

1. Tạo ứng dụng **Self-hosted** cho toàn bộ hostname của bạn trong Cloudflare Zero Trust → Access controls → Applications. Chọn phương thức xác thực, ví dụ mã dùng một lần qua email. Thêm policy **Allow → Include → Emails** với từng địa chỉ được phép. Sao chép **Application Audience (AUD)** và địa chỉ team dạng `https://<team>.cloudflareaccess.com`.
2. Trong ứng dụng Access, chọn **Edit → Overview → Session Duration → 1 month** (30 ngày, 720 giờ). Đặt thời hạn của policy Allow theo thời hạn ứng dụng. Chính sách đăng nhập của tổ chức, việc thu hồi phiên và cookie của trình duyệt ảnh hưởng đến lần đăng nhập tiếp theo. Cửa sổ ẩn danh có thể bỏ cookie khi đóng. [Quản lý phiên Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/)
3. Trong `wrangler.toml`, bật `routes` và điền hostname thực thuộc zone Cloudflare. Bật `[vars]`, điền `GITHUB_REPO`, `GITHUB_BRANCH`, `ACCESS_ISSUER`, `ACCESS_AUD`. Chọn hostname riêng để chạy song song với bản Cloudflare cũ. Mặc định Worker có tên `cloudnest-unified`.
4. Tạo GitHub fine-grained token chỉ cho repo dữ liệu với **Contents: Read and write**. Ở thư mục gốc dùng Node.js 24, chạy từng lệnh bên dưới. Wrangler nhận token ở dấu nhắc của lệnh secret.

```sh
npm ci
npx wrangler login
npx wrangler secret put GITHUB_TOKEN
npm run cloud:deploy
```

5. Mở domain bằng trình duyệt, đăng nhập bằng email được phép. Bảo vệ mặc định phủ toàn hostname bao gồm cả đường dẫn chia sẻ `/s/…`. Nếu bạn chủ động cho phép người bên ngoài xem link đã chia sẻ, hãy áp dụng ngoại lệ Access riêng chỉ cho `/s/*`. Worker chỉ phục vụ tệp đang có mã chia sẻ hợp lệ. Có thể thu hồi mã trong dashboard. Dashboard và API quản lý luôn cần Access. Trong menu **Chọn nhánh dữ liệu**, chọn cùng kho và nhánh để mở các tệp đang dùng trên thiết bị khác. Trình duyệt ghi nhớ nhánh đã chọn trong cookie bảo mật 30 ngày.

Giới hạn ứng dụng là **100.000.000 byte/tệp**. Web tách tệp lớn thành các phần tối đa **4.000.000 byte**. Đủ phần mới công bố tệp. Web và máy tính đọc cùng định dạng `cloudnest/db.json` và `cloudnest/files/`. Web cũng đọc và ghi trực tiếp nhánh NAS cũ có `pc-nas.json` để chọn cùng nhánh với app đang dùng định dạng cũ. Các quota của tài khoản GitHub và Cloudflare vẫn áp dụng.

## Đồng bộ và khôi phục

- Ổ kiểm tra nhánh định kỳ khoảng 10 giây. Hãy đóng tệp sau khi sửa để app gửi phiên bản hoàn chỉnh. Mở lại tab web hoặc chờ khoảng một phút ở dashboard để thấy thay đổi. Có thể tải lại ngay.
- Các thay đổi độc lập được hợp nhất. Nếu hai bên đổi cùng một mục theo hai cách khác nhau, app giữ bản đã công bố trên GitHub và giữ hàng chờ cục bộ. Khi mất mạng, đóng tệp và giữ nguyên thư mục dữ liệu của app để lần bật sau gửi lại được.
- Khi nhận báo xung đột, sao chép tệp cục bộ cần giữ từ ổ ảo ra thư mục khác. Tắt ổ, chọn **Xử lý xung đột**, rồi bật lại. App giữ riêng danh mục và các phần chờ trong thư mục `.backup-…` cạnh dữ liệu app. Sao chép bản đã giữ trở lại với tên mới nếu cần.
- Xóa trong Explorer đưa mục vào **Thùng rác** trên web sau khi đồng bộ. Web hỗ trợ khôi phục hoặc dọn thùng rác. Lịch sử Git vẫn có thể chứa các phiên bản trước.
- Repo web CloudNest cũ có thể dùng trực tiếp nếu tên mục hợp lệ trên Windows. Nếu được báo tên không hợp lệ, đổi tên mục đó trên web. Bản NAS cũ dùng nhánh riêng và danh mục `pc-nas.json`. App Windows có thể kết nối trực tiếp vào nhánh NAS cũ. Khi web và app cùng chọn nhánh NAS cũ, thay đổi tệp và thư mục được ghi lại theo `pc-nas.json` và `parts/` để app đọc được. Web lưu thùng rác và liên kết chia sẻ của nhánh NAS cũ trong `cloudnest/legacy-web.json`, cùng commit với danh mục. Có thể khôi phục trên web các mục được chuyển vào thùng rác từ web sau khi cập nhật. Thao tác xóa trong Explorer trên nhánh NAS cũ vẫn bỏ mục khỏi danh mục. Bộ này không tự di chuyển dữ liệu cũ.

## Mang mã nguồn lên GitHub và tạo phiên bản

Đưa **toàn bộ mã nguồn, kể cả `.github/workflows/release.yml`**, lên repo mã nguồn của bạn. Repo mã nguồn có thể tách riêng repo dữ liệu. Thư mục `dist` chứa bản Windows dựng sẵn trong ZIP mang về, được bỏ qua khi commit mã nguồn. Quy trình build tạo lại thư mục này.

- Vào **Actions → Build CloudNest → Run workflow** để build thử. Trong lần chạy thành công, mục **Artifacts** có Windows x64, macOS Apple Silicon và Linux x64.
- Muốn xuất bản GitHub Release, tạo và đẩy một tag dạng `v1.0.0` trên commit có workflow. Khi web và ba job desktop đạt, workflow đính kèm các gói cùng SHA-256 vào Release của tag. Cho phép GitHub Actions hoạt động trong repo và cho job release quyền ghi Contents. Pipeline không cần token của repo dữ liệu hoặc tài khoản Cloudflare.
- Windows có giao diện cài đặt. macOS và Linux dùng dòng lệnh để kết nối và gắn ổ. macOS cần [macFUSE](https://macfuse.github.io/), Linux cần FUSE 2 và quyền dùng `/dev/fuse`. Cài Git + Git Credential Manager, cấu hình Git dùng trình quản lý thông tin đăng nhập của tài khoản hệ điều hành. Sau khi giải nén:

```sh
./cloudnest connect
mkdir -p "$HOME/CloudNest"
./cloudnest mount "$HOME/CloudNest"
```

Giữ tiến trình mount chạy, mở thư mục trong Finder hoặc trình quản lý tệp. Dùng Ctrl+C để tháo ổ. Ở terminal khác dùng `./cloudnest status` để đọc lần cập nhật gần nhất. Lệnh `recover` hoạt động khi đã tháo ổ và lưu riêng hàng chờ như trên Windows.

## Kiểm thử và build lại

Lõi danh mục trong `rust/catalog` xử lý quan hệ giữa thư mục cha và con. Worker dùng bản WebAssembly khi dựng đường dẫn, nhận diện mục NAS cũ và xử lý vùng chọn nhiều thư mục. Ổ Windows gọi cùng thư viện qua DLL để dựng đường dẫn và lập chỉ mục liệt kê thư mục. Engine có bản WebAssembly nhúng để dùng khi thiếu DLL hoặc chạy trên hệ điều hành khác. Trình khởi động Windows nằm trong `rust/launcher`. WinForms phụ trách giao diện, Go phụ trách gắn ổ và đồng bộ, JavaScript phụ trách API web và gọi GitHub.

Để build từ mã nguồn, cài Rust stable và PowerShell 7, rồi chạy từ thư mục gốc.

```powershell
rustup target add wasm32-unknown-unknown
cargo test --workspace --locked
./rust/build-catalog.ps1
```

Sau khi sửa lõi Rust, chạy lại script trước khi thử các client. Đo thời gian dựng đường dẫn bằng `node rust/bench-folders.mjs`.

Từ thư mục gốc chạy `npm ci`, `npm test`, `npm run cloud:build`. Lệnh cuối build thử Worker trên máy. Trong `windows`, chạy `go test -v ./...` (Go theo `go.mod`, Node 24 cho fixture liên thông). Trên Windows đặt `CGO_ENABLED=0`. Đặt thêm `PCNAS_MOUNT_TEST=yes` nếu có WinFsp để kiểm thử trên một ổ tạm X:, Y: hoặc Z: chưa được dùng. Đóng gói app Windows bằng PowerShell từ thư mục gốc:

```powershell
.\desktop\build.ps1
```

Các bài thử dùng repo GitHub mô phỏng và kho tạm. Chúng kiểm tra đọc theo nhu cầu, khôi phục hàng chờ, đọc/ghi chéo giữa hai client, đổi tên, thùng rác, xung đột, Access JWT và toàn vẹn tệp 100 MB. Kiểm thử qua tài khoản GitHub, domain Access và driver Mac/Linux thực hiện trên môi trường đích.

## Gắn nhiều ổ NAS trên Windows

Mở ứng dụng và chọn **Thêm ổ**. Nhập repo, chọn **Kết nối GitHub**, chọn nhánh dữ liệu và một ký tự ổ còn trống, rồi bấm **Gắn ổ đã chọn**. Lặp lại để gắn repo khác hoặc nhánh khác của cùng repo. Dùng danh sách **Ổ NAS** để xem trạng thái, mở trong Explorer hoặc tắt riêng từng ổ. Mỗi ổ có tùy chọn **Bật ổ khi đăng nhập Windows** riêng. Ổ đã cấu hình trước khi nâng cấp vẫn là mục đầu tiên và tiếp tục dùng hàng chờ hiện có.
