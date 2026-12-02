"use client";

import qz from "qz-tray";
import { toast } from "sonner";

import { DEFAULT_BRANCH, resolveBranch, type BranchInfo } from "@/lib/branch-config";

export type { BranchInfo };
export { DEFAULT_BRANCH, resolveBranch };

// ── Types ─────────────────────────────────────────────────────────────────────

export interface ReceiptItem {
  name: string;
  sku?: string;
  qty: number;
  unitPrice: number;
  total: number;
}

export interface ReceiptPayment {
  method: string;
  amount: number;
}

export interface ReceiptData {
  /** Full invoice number (kept for records / reprint lookups). */
  invoiceNo: string;
  /** Short bill number to print. Falls back to a number parsed out of invoiceNo. */
  billNo?: string;
  date: string;
  time: string;
  customerName?: string;
  customerPhone?: string;
  salesmanName?: string;
  items: ReceiptItem[];
  /** Sum of per-line item discounts (only printed when > 0). */
  itemDiscount?: number;
  couponDiscount?: number;
  couponCode?: string;
  manualDiscount?: number;
  grandTotal: number;
  payments: ReceiptPayment[];
  change?: number;
  /** Optional card reference; masked placeholder is printed when a card payment exists. */
  cardNo?: string;
}

/** @deprecated Use ReceiptData. */
export type ThermalPrintData = ReceiptData;

// ── Shared style (print HTML + on-screen preview) ─────────────────────────────

/**
 * Every size/width used by the receipt. The print HTML and the on-screen
 * preview both read from this object so they cannot drift apart.
 */
export const THERMAL_STYLE = {
  /** Physical paper. */
  paperWidthMm: 80,
  /** Real printable area of the 80mm printer (paper minus dead margins). */
  printableWidthMm: 72,
  /** Receipt content width. Tune down to 66 if the printer still clips. */
  sheetWidthMm: 68,
  sheetPaddingTopMm: 2,
  fontFamily: "Arial, Helvetica, sans-serif",
  fontSizePx: 9,
  lineHeight: 1.3,
  headerFontSizePx: 12,
  smallFontSizePx: 8,
  termsFontSizePx: 8,
  totalFontSizePx: 10,
  cellPaddingYpx: 2,
  numberPaddingRightPx: 2,
  /** SI | Description | Qty | Rate | Amount */
  columns: ["6%", "38%", "10%", "22%", "24%"],
  /** 68mm expressed in CSS pixels, for the on-screen preview. */
  get sheetWidthPx() {
    return Math.round((this.sheetWidthMm * 96) / 25.4);
  },
} as const;

export const THERMAL_TERMS: readonly string[] = [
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

// ── Helpers ───────────────────────────────────────────────────────────────────

const esc = (value: unknown): string =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const toNumber = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/** 299 → "299.00" (Indian grouping). */
export function formatAmount(value: unknown): string {
  return toNumber(value).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function methodLabel(method: string): string {
  const m = String(method ?? "").toLowerCase();
  if (m === "cash") return "Cash";
  if (m === "card") return "Card";
  if (m === "upi") return "UPI";
  return method;
}

/**
 * Short bill number. `INV-2026-0330-MWUH8P4C` → `330`.
 * Falls back to the full invoice number (wrapped safely by the table CSS).
 */
export function shortBillNo(invoiceNo: string): string {
  const value = String(invoiceNo ?? "").trim();
  const match = /^INV-\d{4}-(\d+)(?:-|$)/i.exec(value);
  if (match?.[1]) {
    const short = String(Number(match[1]));
    if (short !== "0") return short;
  }
  return value;
}

function topQty(items: ReceiptItem[]): number {
  return items.reduce((sum, item) => sum + toNumber(item.qty), 0);
}

// ── QZ Tray ───────────────────────────────────────────────────────────────────

async function setupQZSecurity() {
  qz.security.setCertificatePromise(async () => {
    const res = await fetch("/qz/digital-certificate.txt");
    if (!res.ok) throw new Error("QZ certificate not found");
    return await res.text();
  });

  qz.security.setSignatureAlgorithm("SHA512");

  qz.security.setSignaturePromise((toSign) => {
    return async (resolve, reject) => {
      try {
        const apiUrl = process.env.NEXT_PUBLIC_API_URL;
        if (!apiUrl) throw new Error("NEXT_PUBLIC_API_URL is not configured");

        const res = await fetch(`${apiUrl}/qz/sign`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ request: toSign }),
        });
        if (!res.ok) throw new Error("QZ signature failed");

        const data = await res.json();
        resolve(data.signature);
      } catch (err) {
        reject(err);
      }
    };
  });
}

// ── Browser printing fallback ─────────────────────────────────────────────────

/**
 * Fallback browser printing via a temporary hidden iframe.
 * Waits for web fonts (with a short fallback) instead of a fixed delay.
 */
export async function printHtmlViaBrowser(invoiceHtml: string) {
  const waitForFonts = async (doc: Document | null | undefined) => {
    if (!doc?.fonts?.ready) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      return;
    }
    await Promise.race([
      doc.fonts.ready.then(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 400)),
    ]);
  };

  try {
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "none";
    iframe.style.zIndex = "-9999";
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc) {
      const win = window.open("", "_blank", "width=420,height=600");
      if (win) {
        win.document.open();
        win.document.write(invoiceHtml);
        win.document.close();
        win.focus();
        await waitForFonts(win.document);
        win.print();
        win.close();
      }
      return;
    }

    doc.open();
    doc.write(invoiceHtml);
    doc.close();

    await waitForFonts(doc);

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
  } catch (err) {
    console.error("Browser print fallback failed:", err);
    window.print();
  }
}

export async function printHtmlWithQZ(
  invoiceHtml: string,
  fallbackToBrowser = true,
) {
  try {
    await setupQZSecurity();

    if (!qz.websocket.isActive()) {
      await qz.websocket.connect({ retries: 1, delay: 0.5 });
    }

    const printer =
      localStorage.getItem("pos_printer_name") || "Microsoft Print to PDF";

    const config = qz.configs.create(printer, {
      units: "mm",
      size: { width: THERMAL_STYLE.paperWidthMm },
      margins: 0,
      scaleContent: true,
      rasterize: true,
    });

    await qz.print(config, [
      {
        type: "pixel",
        format: "html",
        flavor: "plain",
        data: invoiceHtml,
      },
    ]);

    toast.success("Receipt sent to printer.");
  } catch (err: any) {
    console.warn("[QZ print error]", err?.message || err);

    if (fallbackToBrowser) {
      toast.info("QZ Tray not detected. Opening standard print window...");
      void printHtmlViaBrowser(invoiceHtml);
      return;
    }

    toast.error("QZ printing failed. Please ensure QZ Tray is running.");
    throw err;
  }
}

// ── Receipt HTML (single source of truth) ─────────────────────────────────────

export function buildThermalReceiptHtml(
  data: ReceiptData,
  branch: BranchInfo = DEFAULT_BRANCH,
): string {
  const S = THERMAL_STYLE;
  const info = resolveBranch(branch);

  const items = (data.items ?? []).map((item) => ({
    name: item.name ?? "",
    sku: item.sku ?? "",
    qty: toNumber(item.qty),
    unitPrice: toNumber(item.unitPrice),
    total: toNumber(item.total),
  }));

  const billNo = data.billNo?.trim() || shortBillNo(data.invoiceNo);
  const grandTotal = toNumber(data.grandTotal);
  const qtyTotal = topQty(items);

  const customer = (data.customerName ?? "").trim();
  const buyer =
    customer && customer !== "Select a Customer"
      ? customer
      : "Walk-in Customer";

  const rows = items
    .map(
      (item, index) => `
      <tr>
        <td>${index + 1}</td>
        <td class="desc">${esc(item.name)}${
          item.sku ? `<div class="sku">${esc(item.sku)}</div>` : ""
        }</td>
        <td class="ctr">${esc(item.qty)}</td>
        <td class="num">${esc(formatAmount(item.unitPrice))}</td>
        <td class="num">${esc(formatAmount(item.total))}</td>
      </tr>`,
    )
    .join("");

  const discountRows = [
    toNumber(data.itemDiscount) > 0
      ? `<div class="row"><span>Item Discounts:</span><span>-${esc(formatAmount(data.itemDiscount))}</span></div>`
      : "",
    toNumber(data.couponDiscount) > 0
      ? `<div class="row"><span>Coupon${data.couponCode ? ` (${esc(data.couponCode)})` : ""}:</span><span>-${esc(formatAmount(data.couponDiscount))}</span></div>`
      : "",
    toNumber(data.manualDiscount) > 0
      ? `<div class="row"><span>Discount:</span><span>-${esc(formatAmount(data.manualDiscount))}</span></div>`
      : "",
  ]
    .filter(Boolean)
    .join("");

  const safePayments = (data.payments ?? [])
    .map((p) => ({
      method: String(p?.method ?? "").trim(),
      amount: toNumber(p?.amount),
    }))
    .filter((p) => p.amount > 0);

  const change = toNumber(data.change);
  const paidTotal = safePayments.reduce((sum, p) => sum + p.amount, 0) - Math.max(0, change);

  const paymentRows = safePayments
    .map((p) => {
      const rows = [
        `<div class="row"><span>Cr/Dr ${esc(methodLabel(p.method))} :</span><span>${esc(formatAmount(p.amount))}</span></div>`,
      ];
      if (p.method.toLowerCase() === "card") {
        rows.push(
          `<div class="row"><span>Card No :</span><span>${esc(data.cardNo?.trim() || "XXXX XXXX XXXX")}</span></div>`,
        );
      }
      return rows.join("\n");
    })
    .join("\n");

  const changeRow =
    change > 0
      ? `<div class="row"><span>Change :</span><span>${esc(formatAmount(change))}</span></div>`
      : "";

  const totalPaid =
    safePayments.length > 0
      ? `<div class="row pay-total"><span>Total Paid</span><span>${esc(formatAmount(paidTotal))}</span></div>`
      : "";

  const salesman = (data.salesmanName ?? "").trim();

  const terms = THERMAL_TERMS.map((term) => `<li>${esc(term)}</li>`).join("");

  const title = `Receipt - ${billNo || data.invoiceNo}`;

  return `
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(title)}</title>
    <style>
      @page { size: ${S.paperWidthMm}mm auto; margin: 0; }
      * {
        box-sizing: border-box;
        margin: 0;
        padding: 0;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      html, body {
        margin: 0;
        padding: 0;
        width: ${S.printableWidthMm}mm;
        background: #ffffff;
      }
      .sheet {
        width: ${S.sheetWidthMm}mm;
        margin: 0 auto;
        padding: ${S.sheetPaddingTopMm}mm 0;
        font-family: ${S.fontFamily};
        font-size: ${S.fontSizePx}px;
        line-height: ${S.lineHeight};
        color: #000000;
        font-weight: 400;
      }
      .head { text-align: center; margin-bottom: 4px; }
      .store {
        font-size: ${S.headerFontSizePx}px;
        font-weight: 700;
        letter-spacing: 0.5px;
        text-transform: uppercase;
      }
      .meta { font-size: ${S.smallFontSizePx}px; margin-top: 1px; }
      .info { margin: 4px 0; }
      .buyer { margin-top: 2px; }
      .rule { border-top: 1px solid #000000; margin: 3px 0; }
      table.items {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
        font-size: ${S.fontSizePx}px;
        font-weight: 400;
        color: #000000;
      }
      table.items th {
        font-size: ${S.fontSizePx}px;
        font-weight: 400;
        padding: 2px 0 3px;
        vertical-align: bottom;
      }
      table.items thead tr { border-bottom: 1px solid #000000; }
      table.items td {
        font-size: ${S.fontSizePx}px;
        padding: ${S.cellPaddingYpx}px 0;
        vertical-align: top;
      }
      table.items th.num, table.items td.num {
        text-align: right;
        padding-right: ${S.numberPaddingRightPx}px;
      }
      table.items th.ctr, table.items td.ctr { text-align: center; }
      .desc {
        padding-right: 3px;
        white-space: normal;
        word-break: break-word;
        overflow-wrap: anywhere;
      }
      .sku { font-size: ${S.smallFontSizePx}px; }
      .totals {
        display: flex;
        align-items: baseline;
        border-top: 1px solid #000000;
        margin-top: 4px;
        padding-top: 4px;
        font-size: ${S.totalFontSizePx}px;
        font-weight: 700;
      }
      .totals .qty { margin-left: auto; margin-right: 10px; }
      .totals .amount { padding-right: ${S.numberPaddingRightPx}px; }
      .discounts { margin-top: 2px; font-size: ${S.fontSizePx}px; }
      .pay { margin-top: 3px; font-size: ${S.fontSizePx}px; }
      .row { display: flex; justify-content: space-between; gap: 8px; }
      .row > span:last-child { white-space: nowrap; }
      .pay-total { font-weight: 400; margin-top: 4px; }
      .salesman { text-align: center; font-size: ${S.termsFontSizePx}px; margin-top: 6px; }
      .terms {
        border-top: 1px solid #000000;
        margin-top: 8px;
        padding-top: 4px;
        font-size: ${S.termsFontSizePx}px;
      }
      .terms-title {
        text-align: center;
        font-weight: 400;
        margin-bottom: 3px;
        letter-spacing: 0.3px;
      }
      .terms ol { padding-left: 14px; }
      .terms li { margin-bottom: 1px; white-space: normal; word-break: break-word; }
      .footer {
        text-align: center;
        margin-top: 8px;
        font-weight: 400;
        font-size: ${S.fontSizePx}px;
        letter-spacing: 0.5px;
      }
      .footer div + div { margin-top: 1px; }
    </style>
  </head>
  <body>
    <div class="sheet">
      <div class="head">
        <div class="store">${esc(info.name)}</div>
        <div class="meta">GSTIN/UIN: ${esc(info.gstin)}</div>
        <div class="meta">State Name: ${esc(info.state)}, Code: ${esc(info.stateCode)}</div>
      </div>

      <div class="rule"></div>

      <div class="info">
        <div class="row">
          <span>Bill No.: ${esc(billNo)}</span>
          <span>Time: ${esc(data.time)} hrs</span>
        </div>
        <div class="row">
          <span>Date: ${esc(data.date)}</span>
        </div>
        <div class="buyer">Buyer (Bill to): ${esc(buyer)}</div>
      </div>

      <table class="items">
        <colgroup>
          <col style="width:${S.columns[0]}" />
          <col style="width:${S.columns[1]}" />
          <col style="width:${S.columns[2]}" />
          <col style="width:${S.columns[3]}" />
          <col style="width:${S.columns[4]}" />
        </colgroup>
        <thead>
          <tr>
            <th>SI</th>
            <th>Description</th>
            <th class="ctr">Qty</th>
            <th class="num">Rate</th>
            <th class="num">Amount</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>

      ${discountRows ? `<div class="discounts">${discountRows}</div>` : ""}

      <div class="totals">
        <span>Total</span>
        <span class="qty">${esc(qtyTotal)}</span>
        <span class="amount">&#8377; ${esc(formatAmount(grandTotal))}</span>
      </div>

      <div class="pay">
        ${paymentRows}
        ${changeRow}
        ${totalPaid}
      </div>

      ${salesman ? `<div class="salesman">Salesman: ${esc(salesman)}</div>` : ""}

      <div class="terms">
        <div class="terms-title">TERMS &amp; CONDITIONS</div>
        <ol>${terms}</ol>
      </div>

      <div class="footer">
        <div>THANK YOU FOR SHOPPING WITH US</div>
        <div>VISIT AGAIN</div>
      </div>
    </div>
  </body>
</html>`;
}

export async function printThermalDirect(
  data: ReceiptData,
  branch: BranchInfo = DEFAULT_BRANCH,
) {
  const html = buildThermalReceiptHtml(data, branch);
  await printHtmlWithQZ(html);
}
