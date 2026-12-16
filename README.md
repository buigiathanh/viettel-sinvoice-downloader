# viettel-sinvoice-downloader

Skill hướng dẫn trợ lý AI tải PDF hoá đơn điện tử Viettel (S-Invoice) từ file XML, hoặc từ mã số thuế người bán và mã tra cứu.

Thư mục này là một Agent Skill. Tên thư mục phải giữ là `viettel-sinvoice-downloader`, trùng với `name` trong `SKILL.md`.

Script làm cùng việc với công cụ tải PDF Viettel: đọc MST người bán và mã số bí mật trong XML, rồi lấy PDF từ cổng tra cứu. Không có mã bí mật thì dùng ký hiệu, số và ngày lập.

## Cài đặt

- Claude: nén thư mục `viettel-sinvoice-downloader` thành file ZIP (thư mục skill nằm ở gốc file nén), tải lên phần Skills, rồi bật skill. Không giải nén trước khi tải lên Claude.
- Claude Code: chép thư mục vào `~/.claude/skills/viettel-sinvoice-downloader` hoặc `.claude/skills/viettel-sinvoice-downloader`.
- Cursor: chép thư mục vào `.cursor/skills/viettel-sinvoice-downloader`.
- Nền tảng khác: đặt thư mục có `SKILL.md` vào nơi công cụ đọc Agent Skills.

Máy cần Node.js 18 trở lên để chạy script. Không cần `npm install`.

## Chạy script

Trong thư mục skill:

```bash
node scripts/download-viettel-pdf.mjs hoa-don.xml
node scripts/download-viettel-pdf.mjs --xml hoa-don.xml --out ./hoa-don.pdf
node scripts/download-viettel-pdf.mjs --tax-code 0312345678 --reservation-code ABC123XYZ --out ./hoa-don.pdf
node scripts/download-viettel-pdf.mjs --tax-code 0312345678 --serial C26TAA --number 123 --issued-at 2026-12-01 --out ./hoa-don.pdf
```

Thành công thì stdout là một dòng JSON `ok: true` và file PDF đã được ghi. `source` là `sinvoice` (cổng vinvoice, khi có mã số bí mật) hoặc `telecom` (Viettel Telecom, khi dùng ký hiệu, số và ngày lập).

Thất bại thì exit 1 và stdout là `{"ok":false,"error":"..."}`.

## Dữ liệu cần có

Trong file XML hoá đơn Viettel:

- MST người bán nằm trong thẻ người bán (`NBan` / `MST`).
- Mã số bí mật nằm ở thông tin khác, trường **Mã số bí mật**.
- Nếu không có mã bí mật: ký hiệu (`KHHDon`), số (`SHDon`) và ngày lập (`NLap`).

File XML tối đa 2 MB. PDF tải về tối đa 15 MB. Mỗi lần một hoá đơn.

## Giới hạn

- Chỉ dùng cho hoá đơn tra được trên cổng Viettel bằng dữ liệu đã có trong XML hoặc do người dùng đưa.
- Không dùng cho nhà cung cấp hoá đơn khác.
- Không lưu XML, mã tra cứu hay PDF trong thư mục skill.

Hướng dẫn cho trợ lý: `SKILL.md`.
