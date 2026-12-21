# CloudNest Drive

© 2026 truongminhkhang.com

## Chạy trên máy

Cần Node.js 18 trở lên. Trong thư mục dự án, chạy `npm start` và mở http://127.0.0.1:8787. Bản local dùng thư viện có sẵn của Node. Dừng bằng Ctrl+C. Có thể đặt biến môi trường `PORT` để đổi cổng.

Chọn **Mới → Tạo thư mục**. Bấm một lần để chọn, bấm đúp hoặc nhấn Enter để mở. Trong thư mục, chọn **Mới → Tải tệp lên**. Mỗi tệp tối đa 4 MiB. Bấm đúp vào ảnh để xem trước, hoặc vào tệp khác để tải xuống. Mở menu **⋮ → Chia sẻ → Tạo liên kết** để cấp một URL riêng cho tệp. Liên kết ảnh PNG, JPEG, GIF, WebP và AVIF dùng được trong thuộc tính `src` của thẻ ảnh. Trong mục **Tệp đang chia sẻ**, chọn **Quản lý liên kết → Thu hồi liên kết** để ngừng phục vụ tệp qua URL đó. Các bản sao đã tải về vẫn thuộc người nhận.

Local chỉ lắng nghe trên 127.0.0.1. Người dùng hoặc tiến trình có quyền truy cập localhost có thể mở dashboard. URL local chỉ dùng trên máy đang chạy ứng dụng. Dùng địa chỉ HTTPS của Worker cho người nhận bên ngoài.

Mở thư mục cần xóa, chọn **Xóa thư mục → Chuyển vào thùng rác**. Cả cây thư mục sẽ rời kho và các liên kết chia sẻ trong đó bị thu hồi. Để lấy lại, mở **Thùng rác → Khôi phục**. Nếu thư mục cha đã bị xóa riêng, khôi phục cha trước. Nếu tên cũ đã có người dùng, thư mục được khôi phục với hậu tố riêng. Tệp trong thùng rác vẫn chiếm dung lượng. Muốn chia sẻ lại sau khi khôi phục, hãy tạo liên kết mới.

Để xóa vĩnh viễn, mở **Thùng rác → Dọn thùng rác**. Kiểm tra tổng số mục rồi xác nhận. Thao tác áp dụng cho cả nội dung thư mục và các mục đang ẩn do bộ lọc. Sau khi dọn, CloudNest không còn khôi phục được các mục này. Bản sao lưu riêng và lịch sử commit của repo GitHub vẫn có thể chứa nội dung cũ.

Dashboard và bản xem thử có thẻ `noindex`. Máy chủ gửi `X-Robots-Tag: noindex` trên cả phản hồi tệp chia sẻ. `/robots.txt` cho phép trình thu thập đọc chỉ thị này.

### Dữ liệu

Trong dashboard, chọn **Loại mục** để lọc thư mục, PDF, hình ảnh hoặc các nhóm tệp khác. Có thể nhập thêm tên để thu hẹp kết quả. Bộ lọc tìm trong toàn kho khi ở **Kho của tôi**, hoặc trong danh sách đang xem khi ở **Thùng rác** và **Tệp đang chia sẻ**.

Bấm đúp PDF hoặc chọn **⋮ → Xem PDF** để đọc ngay trong dashboard. Nút **Tải PDF xuống** cũng có trong cửa sổ xem trước.

Để di chuyển hoặc đưa nhiều mục vào thùng rác, chọn **Chọn nhiều mục**, bấm các mục cần xử lý rồi chọn thao tác. Trên máy tính, dùng Ctrl (⌘ trên Mac) để chọn từng mục, Shift để chọn một dải. Khi tên mục có tiêu điểm, phím cách bật hoặc bỏ chọn mục đó, Ctrl+A (⌘A) chọn tất cả kết quả đang hiển thị. Mỗi lần xử lý tối đa 1.000 mục. Nếu có tên trùng ở đích, cả nhóm vẫn ở nguyên vị trí cũ.

Để đổi tên hoặc di chuyển tệp, mở menu **⋮** hoặc bấm chuột phải rồi chọn **Đổi tên** hoặc **Di chuyển**. Với thư mục, mở thư mục rồi chọn **Chỉnh sửa thư mục**. Sửa tên hoặc chọn **Thư mục chứa** và bấm **Lưu thay đổi**. URL chia sẻ hiện có tiếp tục hoạt động. Để xóa riêng một tệp, chọn **⋮ → Chuyển vào thùng rác** rồi xác nhận. Có thể khôi phục từ **Thùng rác**. Khi trùng tên, tệp khôi phục được thêm hậu tố trước phần mở rộng thông thường.

Local giữ cấu trúc thư mục ở `data/db.json` và nội dung tệp ở `data/blobs/`. Có thể đặt `CLOUDNEST_DATA_DIR` để dùng thư mục khác. Sao lưu cả thư mục khi đã dừng ứng dụng. Nếu máy ngắt đúng lúc đang ghi và lần ghi tiếp theo luôn báo bận, dừng mọi tiến trình CloudNest đang dùng thư mục dữ liệu, sao lưu rồi bỏ thư mục khóa rỗng `data/.write-lock`. Khởi động lại để tiếp tục.

## Đưa lên subdomain bằng Cloudflare

Bản Worker phục vụ cùng dashboard, xác minh tài khoản qua Cloudflare Access và lưu dữ liệu vào repo GitHub private. Local và Worker dùng hai kho độc lập. Chỉ tải các tệp muốn dùng online vào dashboard của Worker. Cần Node.js 22.19+ để dùng phiên bản Wrangler trong lockfile.

1. Tạo một **repo GitHub private dành riêng cho dữ liệu**, khởi tạo README để có nhánh đầu tiên. Tạo fine-grained token chỉ cho repo đó với quyền **Contents: Read and write**. Nhánh lưu trữ phải cho phép token cập nhật trực tiếp. Mỗi lần ghi là một commit, nên nội dung và các phiên bản cũ tiêu tốn dung lượng repo.
2. Chọn subdomain trong một zone đang quản lý tại Cloudflare. Trong Zero Trust → Access → Applications, tạo ứng dụng **Self-hosted** cho toàn bộ subdomain. Thêm chính sách **Allow** cho email được phép và bật phương thức đăng nhập, ví dụ mã dùng một lần qua email. Ghi lại **Application Audience (AUD)** và địa chỉ team dạng `https://<team>.cloudflareaccess.com`.
3. Để nhúng tệp vào website khác, trong ứng dụng Access mở **Edit → Destinations → Public path overrides → Manage public paths**. Thêm hai đường dẫn công khai `/s/*` và `/robots.txt`, chọn **Apply → Save**. Người có URL chia sẻ còn hiệu lực đọc được tệp. Dashboard và API quản lý vẫn yêu cầu đăng nhập. [Hướng dẫn Cloudflare](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/#make-specific-paths-public)
4. Trong `wrangler.toml` đã có mẫu. Bỏ dấu `#` ở dòng `routes`, khối `[vars]` và bốn dòng cấu hình bên dưới. Điền thông tin của bạn theo mẫu sau (subdomain chỉ gồm tên máy, không có `https://` hoặc đường dẫn).

   ```toml
   routes = [{ pattern = "<subdomain>", custom_domain = true }]
   ```

   ```toml
   [vars]
   GITHUB_REPO = "<owner>/<repo-private>"
   GITHUB_BRANCH = "<nhánh>"
   ACCESS_ISSUER = "https://<team>.cloudflareaccess.com"
   ACCESS_AUD = "<application-aud-của-dashboard>"
   ```

5. Để triển khai bằng trình duyệt, đưa mã ứng dụng vào một repo GitHub dành cho mã nguồn. Đặt `package.json`, `package-lock.json`, `wrangler.toml`, `drive.mjs`, `server.js` và các thư mục `public/`, `cloud/`, `test/` ở gốc repo. Kết nối **repo mã nguồn** với Cloudflare Workers Builds. Chọn tên Worker `cloudnest-drive`, thư mục gốc của repo, build command `npm test` và deploy command `npx wrangler deploy`. Cấu hình route và vars ở bước 4 phải có trong nhánh triển khai. Trong phần **Settings → Variables and Secrets** của Worker, thêm runtime secret `GITHUB_TOKEN` cho repo dữ liệu rồi lưu và triển khai. Khi tải tệp, Worker ghi thẳng vào repo dữ liệu. Tách hai repo giúp mỗi lần tải tệp không kích hoạt build lại ứng dụng. [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) · [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

   Nếu triển khai qua CLI, chạy `npm ci`, `npm test`, `npm run cloud:build`, rồi `npx wrangler login`. Chạy `npm run cloud:deploy`, sau đó `npx wrangler secret put GITHUB_TOKEN` và nhập token tại lời nhắc.
6. Mở subdomain trong cửa sổ riêng tư, kiểm tra đăng nhập bằng email được phép, tải tệp lên, tạo liên kết, mở liên kết bằng trình duyệt chưa đăng nhập rồi thu hồi và mở lại để kiểm tra. Với tệp nhúng, dùng nguyên URL HTTPS do dashboard tạo.

Worker chạy theo yêu cầu. Không cần VPS hay mở máy cá nhân cho bản online. Chi phí phụ thuộc gói, tên miền và mức sử dụng. Kiểm tra hạn mức Workers, Access và GitHub cho tài khoản trước khi dùng làm kho chính.

[Tài liệu Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) · [Cloudflare Workers Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) · [GitHub Git references](https://docs.github.com/en/rest/git/refs)

## Kiểm tra

`npm test` kiểm tra local trên kho tạm và adapter GitHub bằng API mô phỏng. `npm run cloud:build` đóng gói Worker ở chế độ dry-run. Dashboard dùng chung cho local và Worker nằm trong `public/`. Chọn **Lưới** để duyệt ảnh thu nhỏ hoặc **Danh sách** để xem các thao tác theo dòng. Chọn **⋮ → Xem ảnh** để mở bản xem trước riêng tư, bấm Esc để đóng. Trong **Liên kết chia sẻ**, chọn **Thu hồi liên kết** và xác nhận để ngừng chia sẻ.

`app/index.html` là bản xem thử mở trực tiếp trên máy, có thể chọn tệp và tạo thư mục tạm trong tab. Dùng dashboard local hoặc subdomain Worker để lưu lâu dài.

