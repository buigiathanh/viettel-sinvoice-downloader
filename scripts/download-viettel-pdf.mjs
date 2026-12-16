#!/usr/bin/env node
/**
 * Tải PDF hoá đơn điện tử Viettel từ file XML, hoặc từ MST và mã tra cứu.
 *
 *   node scripts/download-viettel-pdf.mjs hoa-don.xml
 *   node scripts/download-viettel-pdf.mjs --xml hoa-don.xml --out ./hoa-don.pdf
 *   node scripts/download-viettel-pdf.mjs --tax-code 0312345678 --reservation-code ABC123XYZ
 *   node scripts/download-viettel-pdf.mjs --tax-code 0312345678 --serial C26TAA --number 123 --issued-at 2026-12-01
 *
 * stdout: một dòng JSON. exit 0 = đã ghi PDF; 1 = thất bại.
 */

import { readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

const SINVOICE_HOST = "vinvoice.viettel.vn";
const SINVOICE_ORIGIN = `https://${SINVOICE_HOST}`;
const TELECOM_HOST = "vietteltelecom.vn";
const TELECOM_ORIGIN = `https://${TELECOM_HOST}`;
const MAX_XML_BYTES = 2 * 1024 * 1024;
const MAX_PDF_BYTES = 15 * 1024 * 1024;
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

class ViettelPdfError extends Error {
  constructor(message) {
    super(message);
    this.name = "ViettelPdfError";
  }
}

function fail(message) {
  console.log(JSON.stringify({ ok: false, error: message }));
  process.exit(1);
}

function usage() {
  return `Tải PDF hoá đơn Viettel (S-Invoice).

Cách dùng:
  node scripts/download-viettel-pdf.mjs <file.xml> [--out <file.pdf>]
  node scripts/download-viettel-pdf.mjs --xml <file.xml> [--out <file.pdf>]
  node scripts/download-viettel-pdf.mjs --tax-code <MST> --reservation-code <mã>
  node scripts/download-viettel-pdf.mjs --tax-code <MST> --serial <ký-hiệu> --number <số> --issued-at <YYYY-MM-DD>

Có mã số bí mật thì tải từ vinvoice.viettel.vn. Không có mã thì dùng ký hiệu, số và ngày lập trên vietteltelecom.vn.
stdout là một dòng JSON.`;
}

function parseArgs(argv) {
  const out = {
    help: false,
    xml: "",
    outPath: "",
    taxCode: "",
    reservationCode: "",
    serial: "",
    number: "",
    issuedAt: "",
  };
  const positionals = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) fail(`Thiếu giá trị cho ${arg}.`);
      i += 1;
      return value;
    };
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--xml") out.xml = next();
    else if (arg === "--out") out.outPath = next();
    else if (arg === "--tax-code") out.taxCode = next();
    else if (arg === "--reservation-code") out.reservationCode = next();
    else if (arg === "--serial") out.serial = next();
    else if (arg === "--number") out.number = next();
    else if (arg === "--issued-at") out.issuedAt = next();
    else if (arg.startsWith("-")) fail(`Không nhận tham số ${arg}.`);
    else positionals.push(arg);
  }
  if (!out.xml && positionals.length === 1) out.xml = positionals[0];
  else if (positionals.length > 1) fail("Chỉ nhận một file XML mỗi lần.");
  return out;
}

function decodeXml(value) {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function tagText(xml, tag) {
  const match = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`, "i"));
  return match ? decodeXml(match[1]).trim() : "";
}

function normalizeField(value) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function isReservationField(field) {
  return (
    field === "ma so bi mat" ||
    field.includes("ma so bi mat") ||
    field === "so bao mat" ||
    field.includes("so bao mat") ||
    field === "sobaomat" ||
    field.includes("ma bao mat") ||
    field === "reservationcode" ||
    field === "reservation code"
  );
}

function extractReservationCode(xml) {
  const pattern =
    /<TTruong>([^<]*)<\/TTruong>\s*(?:<KDLieu>[^<]*<\/KDLieu>\s*)?<DLieu>([^<]*)<\/DLieu>/gi;
  for (const match of xml.matchAll(pattern)) {
    const field = normalizeField(decodeXml(match[1]));
    if (!isReservationField(field)) continue;
    const value = decodeXml(match[2]).trim();
    if (value) return value;
  }
  return "";
}

function normalizeTaxCode(input) {
  const value = input.trim();
  if (/^\d{10}$/.test(value) || /^\d{10}-\d{3}$/.test(value)) return value;
  if (/^\d{13}$/.test(value)) return `${value.slice(0, 10)}-${value.slice(10)}`;
  return "";
}

function sellerTaxCode(xml) {
  const block = xml.match(/<NBan\b[^>]*>([\s\S]*?)<\/NBan>/i);
  return block ? tagText(block[1], "MST") : "";
}

function safeFilename(raw) {
  const base = raw.split(/[/\\]/).pop()?.replace(/[^\w.\-]+/g, "_") ?? "";
  if (!base || base === "." || base === "..") return "hoa-don-viettel.pdf";
  return base.toLowerCase().endsWith(".pdf") ? base : `${base}.pdf`;
}

function pdfFilename(xml, fallback) {
  const form = tagText(xml, "KHMSHDon");
  const serial = tagText(xml, "KHHDon");
  const number = tagText(xml, "SHDon");
  const raw = form && serial && number ? `${form}${serial}_${number}.pdf` : `${fallback}.pdf`;
  return safeFilename(raw);
}

function issueDate(value) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new ViettelPdfError("Ngày lập hoá đơn không hợp lệ.");
  }
  return parsed.toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
}

function readInvoiceXml(xml) {
  const taxCode = normalizeTaxCode(sellerTaxCode(xml));
  if (!taxCode) throw new ViettelPdfError("Không thấy MST người bán hợp lệ trong file XML.");
  const reservationCode = extractReservationCode(xml);
  if (reservationCode && !/^[A-Za-z0-9]{4,64}$/.test(reservationCode)) {
    throw new ViettelPdfError("Mã số bí mật không hợp lệ.");
  }
  const serial = tagText(xml, "KHHDon");
  const number = tagText(xml, "SHDon").replace(/^0+(?=\d)/, "");
  const issuedRaw = tagText(xml, "NLap");
  if (serial && !/^[A-Za-z0-9]{1,20}$/.test(serial)) {
    throw new ViettelPdfError("Ký hiệu hoá đơn không hợp lệ.");
  }
  if (number && !/^\d{1,12}$/.test(number)) {
    throw new ViettelPdfError("Số hoá đơn không hợp lệ.");
  }
  const issuedAt = issuedRaw ? issueDate(issuedRaw) : "";
  if (!reservationCode && !(serial && number && issuedAt)) {
    throw new ViettelPdfError(
      "Không thấy mã số bí mật trong file XML. File cần là hoá đơn Viettel, hoặc có ký hiệu, số và ngày lập.",
    );
  }
  return {
    taxCode,
    reservationCode,
    serial,
    number,
    issuedAt,
    filename: pdfFilename(xml, reservationCode || `${serial}${number}`),
  };
}

function readManualInvoice(args) {
  const taxCode = normalizeTaxCode(args.taxCode);
  if (!taxCode) throw new ViettelPdfError("MST người bán không hợp lệ.");
  const reservationCode = args.reservationCode.trim();
  if (reservationCode && !/^[A-Za-z0-9]{4,64}$/.test(reservationCode)) {
    throw new ViettelPdfError("Mã số bí mật không hợp lệ.");
  }
  const serial = args.serial.trim();
  const number = args.number.trim().replace(/^0+(?=\d)/, "");
  if (serial && !/^[A-Za-z0-9]{1,20}$/.test(serial)) {
    throw new ViettelPdfError("Ký hiệu hoá đơn không hợp lệ.");
  }
  if (number && !/^\d{1,12}$/.test(number)) throw new ViettelPdfError("Số hoá đơn không hợp lệ.");
  const issuedAt = args.issuedAt.trim() ? issueDate(args.issuedAt.trim()) : "";
  if (!reservationCode && !(serial && number && issuedAt)) {
    throw new ViettelPdfError("Cần mã số bí mật, hoặc đủ ký hiệu, số và ngày lập.");
  }
  const filename = safeFilename(
    serial && number ? `${serial}_${number}.pdf` : reservationCode ? `${reservationCode}.pdf` : "hoa-don-viettel.pdf",
  );
  return { taxCode, reservationCode, serial, number, issuedAt, filename };
}

function portalMessage(value) {
  if (typeof value !== "string") return "";
  const message = value.replace(/\s+/g, " ").trim();
  if (!message || message.length > 180) return "";
  return message;
}

function assertHost(url, host) {
  if (url.hostname !== host) throw new ViettelPdfError("Không tải được PDF từ Viettel.");
}

async function fetchPortal(url, options, timeoutMs) {
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    if (error instanceof ViettelPdfError) throw error;
    throw new ViettelPdfError("Không kết nối được cổng tra cứu Viettel.");
  }
}

async function readPdf(response) {
  const length = Number(response.headers.get("content-length") || "0");
  if (length > MAX_PDF_BYTES) throw new ViettelPdfError("File PDF từ Viettel quá lớn.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_PDF_BYTES) throw new ViettelPdfError("File PDF từ Viettel quá lớn.");
  if (bytes.byteLength < 5 || new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") {
    throw new ViettelPdfError("Viettel không trả file PDF.");
  }
  return bytes;
}

async function generateCaptcha() {
  const url = new URL("/api/services/einvoiceuaa/api/captcha/generate", SINVOICE_ORIGIN);
  assertHost(url, SINVOICE_HOST);
  const response = await fetchPortal(
    url,
    {
      headers: {
        accept: "application/json, text/plain, */*",
        "accept-language": "vi",
        referer: `${SINVOICE_ORIGIN}/utilities/invoice-search`,
        "user-agent": USER_AGENT,
      },
    },
    20_000,
  );
  if (!response.ok) throw new ViettelPdfError("Không tải được PDF từ Viettel.");
  const payload = await response.json();
  const token = typeof payload.token === "string" ? payload.token.trim() : "";
  const offsetX = typeof payload.offsetX === "number" ? payload.offsetX : Number.NaN;
  if (!/^[A-Za-z0-9-]{16,80}$/.test(token) || !Number.isFinite(offsetX) || offsetX < 0 || offsetX > 2000) {
    return null;
  }
  return { token, offsetX };
}

async function verifyCaptcha(captcha) {
  const url = new URL("/api/services/einvoiceuaa/api/captcha/verify", SINVOICE_ORIGIN);
  assertHost(url, SINVOICE_HOST);
  const response = await fetchPortal(
    url,
    {
      method: "POST",
      headers: {
        accept: "application/json, text/plain, */*",
        "accept-language": "vi",
        "content-type": "application/json",
        origin: SINVOICE_ORIGIN,
        referer: `${SINVOICE_ORIGIN}/utilities/invoice-search`,
        "user-agent": USER_AGENT,
      },
      body: JSON.stringify(captcha),
    },
    20_000,
  );
  if (!response.ok) throw new ViettelPdfError("Không tải được PDF từ Viettel.");
  const payload = await response.json();
  const token = typeof payload.token === "string" ? payload.token.trim() : "";
  if (payload.success !== true || !/^[A-Za-z0-9-]{16,80}$/.test(token)) {
    throw new ViettelPdfError("Không tải được PDF từ Viettel.");
  }
  return token;
}

async function downloadSinvoicePdf(taxCode, reservationCode) {
  let recaptcha = "";
  try {
    const captcha = await generateCaptcha();
    if (captcha) recaptcha = await verifyCaptcha(captcha);
  } catch (error) {
    if (error instanceof ViettelPdfError && error.message === "Không kết nối được cổng tra cứu Viettel.") {
      throw error;
    }
    recaptcha = "";
  }
  const url = new URL("/api/services/einvoicequery/sync/utility/downloadPDF", SINVOICE_ORIGIN);
  url.searchParams.set("taxCode", taxCode);
  assertHost(url, SINVOICE_HOST);
  const response = await fetchPortal(
    url,
    {
      method: "POST",
      headers: {
        accept: "application/json, text/plain, */*",
        "accept-language": "vi",
        "content-type": "application/json",
        origin: SINVOICE_ORIGIN,
        referer: `${SINVOICE_ORIGIN}/utilities/invoice-search`,
        "user-agent": USER_AGENT,
      },
      body: JSON.stringify({ supplierTaxCode: taxCode, reservationCode, recaptcha }),
    },
    30_000,
  );
  const type = response.headers.get("content-type") || "";
  if (!response.ok || type.includes("application/json") || type.includes("text/")) {
    let message = "";
    try {
      const payload = await response.json();
      message = portalMessage(payload.data) || portalMessage(payload.message) || portalMessage(payload.description);
    } catch {
      message = "";
    }
    throw new ViettelPdfError(message || "Không tải được PDF từ Viettel.");
  }
  return readPdf(response);
}

function collectCookies(response, jar) {
  const headers = response.headers;
  const rows = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [];
  for (const row of rows) {
    const part = row.split(";")[0] ?? "";
    const index = part.indexOf("=");
    if (index > 0) jar.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
  }
}

function cookieHeader(jar) {
  return [...jar.entries()].map(([key, value]) => `${key}=${value}`).join("; ");
}

async function downloadTelecomPdf(input) {
  const jar = new Map();
  const pageUrl = new URL("/hoadondientu/", TELECOM_ORIGIN);
  assertHost(pageUrl, TELECOM_HOST);
  const first = await fetchPortal(
    pageUrl,
    { headers: { "user-agent": USER_AGENT }, redirect: "manual" },
    20_000,
  );
  collectCookies(first, jar);
  const firstHtml = await first.text();
  const seeded = firstHtml.match(/document\.cookie="([^=]+)=([^"]+)"/);
  if (seeded) jar.set(seeded[1], seeded[2]);

  const page = await fetchPortal(
    pageUrl,
    {
      headers: { "user-agent": USER_AGENT, cookie: cookieHeader(jar) },
      redirect: "manual",
    },
    20_000,
  );
  collectCookies(page, jar);
  const html = await page.text();
  const csrf = html.match(/name="csrf-token" content="([^"]+)"/)?.[1]?.trim() || "";
  const xsrf = decodeURIComponent(jar.get("XSRF-TOKEN") || "");
  if (!csrf && !xsrf) throw new ViettelPdfError("Không tải được PDF từ Viettel.");

  const url = new URL("/api/billing/download-sell-billing-detail", TELECOM_ORIGIN);
  assertHost(url, TELECOM_HOST);
  const response = await fetchPortal(
    url,
    {
      method: "POST",
      headers: {
        accept: "application/json, text/plain, */*",
        "content-type": "application/json",
        "user-agent": USER_AGENT,
        "x-csrf-token": csrf || xsrf,
        "x-xsrf-token": xsrf || csrf,
        "x-requested-with": "XMLHttpRequest",
        origin: TELECOM_ORIGIN,
        referer: `${TELECOM_ORIGIN}/hoadondientu/`,
        cookie: cookieHeader(jar),
      },
      body: JSON.stringify({
        invoiceNo: `${input.serial}${input.number}`,
        issueDate: input.issuedAt,
        fileType: "pdf",
        taxCode: input.taxCode,
      }),
      redirect: "manual",
    },
    30_000,
  );
  if (!response.ok) throw new ViettelPdfError("Không tải được PDF từ Viettel.");
  const payload = await response.json();
  if (payload.errorCode !== 0 || typeof payload.dataBase64 !== "string" || !payload.dataBase64) {
    throw new ViettelPdfError(portalMessage(payload.message) || "Viettel không trả file PDF.");
  }
  if (payload.dataBase64.length > Math.ceil((MAX_PDF_BYTES * 4) / 3) + 8) {
    throw new ViettelPdfError("File PDF từ Viettel quá lớn.");
  }
  const bytes = Buffer.from(payload.dataBase64, "base64");
  if (bytes.length < 5 || bytes.subarray(0, 5).toString("latin1") !== "%PDF-") {
    throw new ViettelPdfError("Viettel không trả file PDF.");
  }
  return new Uint8Array(bytes);
}

async function downloadInvoice(invoice) {
  const errors = [];
  if (invoice.reservationCode) {
    try {
      const bytes = await downloadSinvoicePdf(invoice.taxCode, invoice.reservationCode);
      return { bytes, source: "sinvoice" };
    } catch (error) {
      errors.push(error instanceof ViettelPdfError ? error.message : "Không tải được PDF từ Viettel.");
    }
  }
  if (invoice.serial && invoice.number && invoice.issuedAt) {
    try {
      const bytes = await downloadTelecomPdf(invoice);
      return { bytes, source: "telecom" };
    } catch (error) {
      errors.push(error instanceof ViettelPdfError ? error.message : "Không tải được PDF từ Viettel.");
    }
  }
  throw new ViettelPdfError(errors[0] || "Không tải được PDF từ Viettel.");
}

async function loadXml(path) {
  const filePath = resolve(path);
  if (!filePath.toLowerCase().endsWith(".xml")) throw new ViettelPdfError("Chỉ nhận file .xml.");
  let info;
  try {
    info = await stat(filePath);
  } catch {
    throw new ViettelPdfError("Không đọc được file XML.");
  }
  if (!info.isFile() || info.size === 0) throw new ViettelPdfError("Chọn file XML.");
  if (info.size > MAX_XML_BYTES) throw new ViettelPdfError("File XML lớn hơn 2 MB.");
  const xml = (await readFile(filePath, "utf8")).replace(/^\uFEFF/, "");
  return { xml, filePath };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || process.argv.slice(2).length === 0) {
    console.log(usage());
    process.exit(args.help ? 0 : 1);
  }

  let invoice;
  let baseDir = process.cwd();
  if (args.xml) {
    const loaded = await loadXml(args.xml);
    invoice = readInvoiceXml(loaded.xml);
    baseDir = dirname(loaded.filePath);
  } else {
    invoice = readManualInvoice(args);
  }

  const downloaded = await downloadInvoice(invoice);
  const filename = invoice.filename;
  const outPath = resolve(args.outPath || join(baseDir, filename));
  await writeFile(outPath, downloaded.bytes);
  console.log(
    JSON.stringify({
      ok: true,
      path: outPath,
      filename: basename(outPath),
      bytes: downloaded.bytes.byteLength,
      source: downloaded.source,
    }),
  );
}

main().catch((error) => {
  const message = error instanceof ViettelPdfError ? error.message : "Không tải được PDF. Thử lại sau.";
  fail(message);
});
