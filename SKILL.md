---
name: viettel-sinvoice-downloader
description: >-
  Tải PDF hoá đơn điện tử Viettel (S-Invoice) từ file XML hoặc từ MST và mã tra cứu.
  Use when the user mentions Viettel, S-Invoice, vinvoice, tải PDF hoá đơn Viettel,
  mã số bí mật, hoá đơn Viettel Telecom, or asks to download a Viettel e-invoice PDF from XML.
compatibility: Cần gọi được https://vinvoice.viettel.vn hoặc https://vietteltelecom.vn. Script cần Node.js 18 trở lên. Không thêm dependency.
metadata:
  author: buigiathanh
  version: "1.0.0"
  homepage: https://github.com/buigiathanh/viettel-sinvoice-downloader
---

# Tải PDF hoá đơn Viettel

Tải file PDF hoá đơn điện tử do Viettel phát hành. Chỉ chạy script trong skill này. Không tự gọi captcha, không tự ghép cookie, không đổi host.

Trả lời người dùng bằng tiếng Việt, trừ khi họ viết bằng ngôn ngữ khác.

## Khi nào dùng

Dùng skill khi người dùng muốn:

- Tải PDF từ file XML hoá đơn Viettel
- Tải PDF khi đã có MST người bán và mã số bí mật
- Tải PDF hoá đơn Viettel Telecom khi có ký hiệu, số và ngày lập

Không dùng skill này cho hoá đơn meInvoice, M-Invoice, VININVOICE, Thái Sơn, EasyInvoice, hay để lập hoá đơn.

## Bảo mật

- Mã số bí mật là mã tra cứu trên hoá đơn. Dùng để gọi cổng Viettel, không ghi vào file skill, không nhắc lại đầy đủ trong câu trả lời.
- Không lưu XML hay PDF vào thư mục skill.
- Không xin mật khẩu cổng thuế. Skill này không đăng nhập hộ người nộp thuế.

## Chuẩn bị

1. Xác định đầu vào: một file `.xml`, hoặc MST kèm mã số bí mật, hoặc MST kèm ký hiệu, số và ngày lập.
2. Chạy script từ thư mục skill. Cần Node.js 18 trở lên và máy gọi được mạng.
3. Nếu không chạy được lệnh hoặc không gọi được mạng, đưa đúng lệnh cho người dùng tự chạy. Không giả vờ đã tải PDF.

## Lệnh

Một hoá đơn mỗi lần. Đường dẫn tương đối từ thư mục skill.

Từ file XML. PDF ghi cạnh file XML, trừ khi có `--out`:

```bash
node scripts/download-viettel-pdf.mjs hoa-don.xml
node scripts/download-viettel-pdf.mjs --xml hoa-don.xml --out ./hoa-don.pdf
```

Từ MST và mã số bí mật. PDF ghi ở thư mục hiện tại:

```bash
node scripts/download-viettel-pdf.mjs --tax-code 0312345678 --reservation-code ABC123XYZ --out ./hoa-don.pdf
```

Từ ký hiệu, số và ngày lập (`YYYY-MM-DD`), dùng khi không có mã số bí mật:

```bash
node scripts/download-viettel-pdf.mjs --tax-code 0312345678 --serial C26TAA --number 123 --issued-at 2026-12-01 --out ./hoa-don.pdf
```

`--help` in cách dùng và thoát 0.

## File XML

Script đọc các trường sau. Không đoán mã nếu XML không có.

| Trường | Trong XML |
|---|---|
| MST người bán | `MST` trong thẻ `NBan`. 10 số, 13 số, hoặc chi nhánh `10 số-3 số` |
| Mã số bí mật | `TTKhac`, tên trường **Mã số bí mật** (cũng nhận số bảo mật, mã bảo mật) |
| Ký hiệu | `KHHDon` |
| Số | `SHDon`. Số 0 đứng trước được bỏ khi gọi cổng |
| Ngày lập | `NLap` |
| Tên file | `KHMSHDon` + `KHHDon` + `SHDon` khi đủ cả ba |

Có mã số bí mật thì script gọi S-Invoice trước. Cổng đó từ chối, và XML vẫn có ký hiệu, số, ngày lập, thì script thử Viettel Telecom. Thiếu cả hai cách thì dừng, không gọi mạng.

## Hai cổng

| Cách | Khi nào | Host |
|---|---|---|
| S-Invoice | Có MST và mã số bí mật | `vinvoice.viettel.vn` |
| Viettel Telecom | Có MST, ký hiệu, số và ngày lập | `vietteltelecom.vn` |

Script tự lấy captcha của S-Invoice và cookie của trang Viettel Telecom. Không bảo người dùng giải câu đố.

## Kết quả

Thành công: exit 0, một dòng JSON trên stdout, file PDF đã ghi.

```json
{"ok":true,"path":"/duong/dan/hoa-don.pdf","filename":"1c26taa_123.pdf","bytes":48211,"source":"sinvoice"}
```

`source` là `sinvoice` hoặc `telecom`.

Thất bại: exit 1, một dòng JSON.

```json
{"ok":false,"error":"Không thấy MST người bán hợp lệ trong file XML."}
```

Đọc `error` và nói lại cho người dùng. Không bịa nội dung PDF.

## Lỗi thường gặp

- File không phải `.xml`, rỗng, không đọc được, hoặc lớn hơn 2 MB: dừng trước khi gọi mạng.
- Thiếu MST người bán, hoặc MST không phải 10 số / 13 số / dạng chi nhánh.
- Không có mã số bí mật và cũng thiếu ký hiệu, số hoặc ngày lập.
- Mã, ký hiệu hoặc số sai định dạng.
- Cổng không kết nối được, hoặc không trả PDF. Chạy lại một lần nếu là lỗi kết nối. Cổng trả lỗi nghiệp vụ thì dừng và báo `error`.
- PDF lớn hơn 15 MB: không ghi file.

## Giới hạn

- Mỗi lần một hoá đơn.
- Chỉ hoá đơn tra được trên cổng Viettel công khai bằng dữ liệu người dùng đã có.
- Không đổi PDF sang XML, không kiểm chữ ký số.
