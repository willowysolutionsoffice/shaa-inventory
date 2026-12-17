"use client";

import qz from "qz-tray";
import { toast } from "sonner";
import { api } from "@/lib/api";

export const THERMAL_ROLL_WIDTH_MM = 80;
const RECEIPT_WIDTH_MM = 70;
const CSS_PIXELS_PER_MM = 96 / 25.4;
const RECEIPT_FEED_ALLOWANCE_MM = 3;
const RP82_DOTS_PER_MM = 8;
// The billing PC exposes its Rugtek RP82 under the Windows queue name RP80.
const RP82_RECEIPT_QUEUE = /^(?:RP80|(?:Rugtek\s+)?RP[- ]?82(?:\s+Compact(?:\s+UE)?)?)(?:\s+Printer)?(?:\s+\(Copy \d+\))?$/i;

export const POS_RECEIPT_TERMS = [
  "No returns. Exchange only within 7 days of purchase.",
  "Only one exchange is allowed per invoice.",
  "Exchange is allowed only for unused items in original condition.",
  "Exchange is allowed only for the same brand.",
  "The original invoice is required for exchange.",
  "No cash refunds.",
  "No credit note or store credit.",
  "No warranty on fancy/fashion items unless provided by the manufacturer.",
  "Dry cleaning is recommended. The store is not responsible for damage caused by improper washing or handling.",
  "GST is not charged separately as we are registered under the GST Composition Scheme.",
];

export const CHEMMAD_RECEIPT_HEADER = {
  name: "SHAASHOPY CHEMMAD",
  gstin: "32AFJFS9358F2ZM",
};

const HILITE_MALL_RECEIPT_HEADER = {
  name: "SHAASHOPY HILITE MALL",
  gstin: "32AFJFS9358F1ZN",
};

export function thermalReceiptHeader(branchName: string, fallback = HILITE_MALL_RECEIPT_HEADER) {
  if (/chemmad/i.test(branchName)) return CHEMMAD_RECEIPT_HEADER;
  if (/hi\s*lite\s*mall/i.test(branchName)) return HILITE_MALL_RECEIPT_HEADER;
  return fallback;
}

export interface ThermalPrintData {
  invoiceNo: string;
  date: Date | string | null | undefined;
  customerName: string;
  customerPhone: string;
  header?: typeof HILITE_MALL_RECEIPT_HEADER;
  salesmanName?: string;
  items: { sku: string; name: string; qty: number; unitPrice: number; total: number }[];
  itemDiscount?: number;
  couponDiscount: number;
  couponCode: string;
  manualDiscount: number;
  grandTotal: number;
  payments: { method: string; amount: number }[];
  change: number;
}

function methodLabel(method: string) {
  const m = method.toLowerCase();
  if (m === "cash") return "Cash";
  if (m === "card") return "Cr/Dr Card";
  if (m === "upi") return "UPI";
  return method;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const formatAmount = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
}).format;

function formatColumnAmount(amount: number): string {
  return formatAmount(amount).replace(/,/g, ",<wbr>");
}

function summaryRow(label: string, value: string): string {
  return `<div class="summary-row"><span>${escapeHtml(label)}</span><span>${escapeHtml(value)}</span></div>`;
}

function buildPaymentHtml({ payments, grandTotal, change }: ThermalPrintData): string {
  const paymentLines = payments.length ? payments : [{ method: "cash", amount: grandTotal }];
  const breakdown = paymentLines.map(({ method, amount }) => summaryRow(methodLabel(method), formatAmount(amount))).join("");
  const changeRow = change > 0 ? summaryRow("Change", formatAmount(change)) : "";
  const totalPaid = paymentLines.reduce((sum, payment) => sum + payment.amount, 0) - change;
  return breakdown + changeRow + summaryRow("Total Paid", formatAmount(totalPaid));
}

function receiptDate(value: ThermalPrintData["date"]) {
  const date = value instanceof Date ? value : new Date(value ?? "");
  if (Number.isNaN(date.getTime())) return { day: "—", time: "—" };
  return {
    day: `${date.getDate()}-${date.getMonth() + 1}-${date.getFullYear()}`,
    time: `${date.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })} hrs`,
  };
}

const pendingQzSignatures = new Map<string, { signature: string; count: number }>();

function setupQZSecurity() {
  qz.security.setCertificatePromise(async () => {
    const res = await fetch("/api/backend/qz/certificate", { cache: "no-store" });

    if (!res.ok) {
      throw new Error("QZ certificate not found");
    }

    return await res.text();
  }, { rejectOnFailure: true });

  qz.security.setSignatureAlgorithm("SHA512");

  // QZ normally sends only a digest to the signing callback. Let the backend
  // authorize the complete request, and return its digest and signature.
  qz.api.setSha256Type(async (request: string) => {
    const { digest, signature } = await api.post<{ digest: string; signature: string }>("/qz/sign", {
      request,
    });
    if (!/^[0-9a-f]{64}$/.test(digest) || !signature) {
      throw new Error("QZ signature is missing or invalid");
    }
    const pending = pendingQzSignatures.get(digest);
    pendingQzSignatures.set(digest, { signature, count: (pending?.count ?? 0) + 1 });
    return digest;
  });

  qz.security.setSignaturePromise(async (digest: string) => {
    const pending = pendingQzSignatures.get(digest);
    if (!pending) throw new Error("QZ signature is missing");
    if (--pending.count === 0) pendingQzSignatures.delete(digest);
    return pending.signature;
  });
}

function writeReceiptForBrowserPrint(doc: Document, invoiceHtml: string) {
  doc.open();
  doc.write(invoiceHtml);
  doc.close();

  const receiptHeight = doc.querySelector(".receipt")?.getBoundingClientRect().height;
  if (!receiptHeight) return;

  // Keep the page in portrait and allow for rounding at the bottom of the receipt.
  const pageHeightMm = Math.max(
    THERMAL_ROLL_WIDTH_MM,
    Math.ceil(receiptHeight / CSS_PIXELS_PER_MM),
  ) + RECEIPT_FEED_ALLOWANCE_MM;
  const pageStyle = doc.createElement("style");
  pageStyle.textContent = `@page { size: ${THERMAL_ROLL_WIDTH_MM}mm ${pageHeightMm}mm; margin: 0; }`;
  doc.head.appendChild(pageStyle);
}

/** Print on an 80 mm roll using a page length based on the rendered receipt. */
export function printHtmlViaBrowser(invoiceHtml: string) {
  try {
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = `${THERMAL_ROLL_WIDTH_MM}mm`;
    iframe.style.height = "0";
    iframe.style.border = "none";
    iframe.style.zIndex = "-9999";
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc) {
      const win = window.open("", "_blank", "width=420,height=600");
      if (win) {
        writeReceiptForBrowserPrint(win.document, invoiceHtml);
        win.focus();
        setTimeout(() => {
          win.print();
          win.close();
        }, 350);
      }
      return;
    }

    writeReceiptForBrowserPrint(doc, invoiceHtml);

    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch (e) {
        console.warn("Iframe print error, falling back to window.print", e);
        window.print();
      }
      setTimeout(() => {
        try {
          document.body.removeChild(iframe);
        } catch {}
      }, 3000);
    }, 350);
  } catch (err) {
    console.error("Browser print fallback failed:", err);
    window.print();
  }
}

async function printRp82Receipt(printer: string, invoiceHtml: string) {
  const config = qz.configs.create(printer, {
    units: "mm",
    density: RP82_DOTS_PER_MM,
  });
  // Leave the bottom allowance to the feed-and-cut command instead of the raster.
  const receiptHtml = invoiceHtml.replace(
    "</head>",
    "<style>.receipt { padding-bottom: 0; }</style></head>",
  );
  const feedDots = RECEIPT_FEED_ALLOWANCE_MM * RP82_DOTS_PER_MM;
  const feedAndCut = `1D5642${feedDots.toString(16).padStart(2, "0")}`;

  await qz.print(config, [
    "\x1b@\x1ba\x01", // Initialize the printer and center the raster.
    {
      type: "raw",
      format: "html",
      flavor: "plain",
      data: receiptHtml,
      options: {
        language: "ESCPOS",
        imageEncoding: "gs_v_0",
        quantization: "luma",
        pageWidth: RECEIPT_WIDTH_MM * RP82_DOTS_PER_MM,
      },
    },
    { type: "raw", format: "command", flavor: "hex", data: feedAndCut },
  ]);
}

export async function printHtmlWithQZ(
  invoiceHtml: string,
  fallbackToBrowser = true
) {
  try {
    setupQZSecurity();

    if (!qz.websocket.isActive()) {
      await qz.websocket.connect({ retries: 1, delay: 0.5 });
    }

    const printer = localStorage.getItem("pos_printer_name") || await qz.printers.getDefault();
    if (fallbackToBrowser && (!printer || printer.toLowerCase().includes("pdf"))) {
      printHtmlViaBrowser(invoiceHtml);
      return;
    }

    if (printer && RP82_RECEIPT_QUEUE.test(printer.trim())) {
      await printRp82Receipt(printer, invoiceHtml);
    } else {
      const config = qz.configs.create(printer, {
        margins: 0,
        units: "mm",
        size: { width: THERMAL_ROLL_WIDTH_MM },
        orientation: "portrait",
        scaleContent: false,
        rasterize: false,
      });

      await qz.print(config, [
        {
          type: "pixel",
          format: "html",
          flavor: "plain",
          data: invoiceHtml,
          options: { pageWidth: RECEIPT_WIDTH_MM },
        },
      ]);
    }

    toast.success("Invoice sent to printer.");
  } catch (err: any) {
    console.warn("[QZ print error]", err?.message || err);

    if (fallbackToBrowser) {
      toast.info("Direct printing failed. Opening standard print window...");
      printHtmlViaBrowser(invoiceHtml);
      return;
    }

    toast.error("QZ printing failed. Please ensure QZ Tray is running.");
    throw err;
  }
}

export function buildThermalReceiptHtml(data: ThermalPrintData): string {
  const header = data.header ?? HILITE_MALL_RECEIPT_HEADER;
  const { day, time } = receiptDate(data.date);
  const itemRows = data.items.map((item, index) => `
    <tr>
      <td>${index + 1}</td>
      <td class="item">${escapeHtml(item.name)}</td>
      <td class="code">${escapeHtml(item.sku)}</td>
      <td class="number">${item.qty}</td>
      <td class="number">${formatColumnAmount(item.unitPrice)}</td>
      <td class="number">${formatColumnAmount(item.total)}</td>
    </tr>`).join("");
  const totalQty = data.items.reduce((sum, item) => sum + item.qty, 0);

  const discounts = [
    { label: "Item Discounts", amount: data.itemDiscount ?? 0 },
    { label: `Coupon (${data.couponCode})`, amount: data.couponDiscount },
    { label: "Discount", amount: data.manualDiscount },
  ].filter(({ amount }) => amount > 0)
    .map(({ label, amount }) => summaryRow(label, formatAmount(-amount))).join("");

  const customer = data.customerName === "Select a Customer" ? "" : data.customerName;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Receipt - ${escapeHtml(data.invoiceNo)}</title>
  <style>
    @page { size: portrait; margin: 0; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: #fff;
      color: #000;
      font: 9.5pt/1.18 Arial, "Liberation Sans", sans-serif;
    }
    .receipt {
      width: ${RECEIPT_WIDTH_MM}mm;
      max-width: 100%;
      margin: 0 auto;
      padding: 2mm;
      overflow-wrap: break-word;
    }
    .store, .footer { text-align: center; }
    h1 { font-size: 10pt; margin: 0; }
    h2 { margin: 0; font-size: inherit; font-weight: 400; }
    .voucher-title { margin-top: 1.5mm; text-align: center; }
    .bill-line { display: flex; justify-content: space-between; }
    .bill-no { min-width: 0; margin-right: 2mm; overflow-wrap: anywhere; }
    .bill-time { white-space: nowrap; }
    .field-label { display: inline-block; min-width: 13mm; }
    table { border-collapse: collapse; table-layout: fixed; width: 100%; }
    thead { border-bottom: 0.2mm solid #000; }
    tfoot { display: table-row-group; }
    th, td { padding: 0.6mm 0; text-align: left; vertical-align: top; }
    th { font-weight: 400; }
    th + th, td + td { padding-left: 0.8mm; }
    tbody tr:first-child td { padding-top: 1.7mm; }
    tbody tr:last-child td { padding-bottom: 1.7mm; }
    tr { page-break-inside: avoid; }
    .item, .number { overflow-wrap: anywhere; word-break: break-word; }
    .number { text-align: right; }
    .code { font-size: 7pt; word-break: break-all; }
    .total { border-top: 0.2mm solid #000; border-bottom: 0.2mm solid #000; }
    .total-label { text-align: center; }
    .discounts { border-bottom: 0.2mm solid #000; }
    .summary-row { display: flex; justify-content: space-between; }
    .summary-row span { min-width: 0; }
    .summary-row span + span { margin-left: 2mm; text-align: right; }
    .payments { padding: 0.6mm 0; }
    .payments .summary-row { max-width: 70%; }
    .terms { border-top: 0.2mm solid #000; padding-top: 1.5mm; }
    .terms ol { margin: 3.2mm 0 0; padding: 0; list-style-position: inside; text-align: justify; }
    .footer { border-top: 0.2mm solid #000; margin-top: 0.8mm; padding-top: 1mm; }
  </style>
</head>
<body>
  <main class="receipt">
    <header class="store">
      <h1>${escapeHtml(header.name)}</h1>
      <div>GSTIN/UIN: ${escapeHtml(header.gstin)}</div>
      <div>State Name: Kerala, Code: 32</div>
    </header>

    <section>
      <h2 class="voucher-title">TERMS AND CONDITIONS</h2>
      <div class="bill-line">
        <span class="bill-no"><span class="field-label">Bill No.</span> ${escapeHtml(data.invoiceNo)}</span>
        <span class="bill-time">Time: ${escapeHtml(time)}</span>
      </div>
      <div><span class="field-label">Date:</span> ${escapeHtml(day)}</div>
      ${customer ? `<div><span class="field-label">Buyer:</span> ${escapeHtml(customer)}</div>` : ""}
      ${data.customerPhone ? `<div>${escapeHtml(data.customerPhone)}</div>` : ""}
    </section>

    <table>
      <colgroup>
        <col style="width: 5%">
        <col style="width: 28%">
        <col style="width: 13%">
        <col style="width: 10%">
        <col style="width: 20%">
        <col style="width: 24%">
      </colgroup>
      <thead>
        <tr><th>Sl</th><th>Description</th><th class="code">Code</th><th class="number">Qty</th><th class="number">Rate</th><th class="number">Amount</th></tr>
      </thead>
      <tbody>${itemRows}</tbody>
      <tfoot>
        ${discounts ? `<tr class="discounts"><td colspan="6">${discounts}</td></tr>` : ""}
        <tr class="total">
          <td colspan="3" class="total-label">Total</td>
          <td class="number">${totalQty}</td>
          <td colspan="2" class="number">₹ ${formatAmount(data.grandTotal)}</td>
        </tr>
      </tfoot>
    </table>

    <section class="payments">
      ${buildPaymentHtml(data)}
      ${data.salesmanName ? `<div>Salesman: ${escapeHtml(data.salesmanName)}</div>` : ""}
    </section>

    <section class="terms">
      <h2>TERMS &amp; CONDITIONS</h2>
      <ol>
        ${POS_RECEIPT_TERMS.map((term) => `<li>${escapeHtml(term)}</li>`).join("\n        ")}
      </ol>
    </section>

    <footer class="footer">THANK YOU FOR SHOPPING WITH US<br>VISIT AGAIN</footer>
  </main>
</body>
</html>`;
}

export async function printThermalDirect(data: ThermalPrintData) {
  const html = buildThermalReceiptHtml(data);
  await printHtmlWithQZ(html);
}
