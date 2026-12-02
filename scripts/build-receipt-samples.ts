// scripts/build-receipt-samples.ts
//
// Regenerates the printable receipt samples in public/receipt-samples using the
// real builder, so the samples can never drift from the actual output.
//
//   bun scripts/build-receipt-samples.ts

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildThermalReceiptHtml,
  resolveBranch,
  type ReceiptData,
  type ReceiptItem,
} from "../src/lib/thermal-print";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(HERE, "..", "public", "receipt-samples");
const branch = resolveBranch("SHAASHOPY CHEMMAD");

const sum = (items: ReceiptItem[]) => items.reduce((s, i) => s + i.total, 0);
const totalQty = (items: ReceiptItem[]) => items.reduce((s, i) => s + i.qty, 0);

const singleItem: ReceiptItem[] = [
  { name: "NWAK 285", sku: "SKU-RDC609", qty: 1, unitPrice: 299, total: 299 },
];

const longNames: ReceiptItem[] = [
  { name: "Women's Premium Cotton Anarkali Kurti with Embroidered Yoke", sku: "SKU-ANR-1042", qty: 1, unitPrice: 1899, total: 1899 },
  { name: "Men's Slim Fit Formal Shirt - Navy Blue Checked", sku: "SKU-SHR-2210", qty: 2, unitPrice: 849, total: 1698 },
  { name: "Handwoven Kerala Kasavu Cotton Saree with Gold Border", sku: "SKU-SAR-7781", qty: 1, unitPrice: 2450, total: 2450 },
  { name: "Kids' Denim Dungaree with Striped T-Shirt Set (2-3 yrs)", sku: "SKU-KID-3390", qty: 1, unitPrice: 1099, total: 1099 },
  { name: "Pure Georgette Dupatta with Mirror Work and Scalloped Edge", sku: "SKU-DUP-5512", qty: 3, unitPrice: 399, total: 1197 },
  { name: "Men's Leather Formal Belt - Reversible Black/Brown", sku: "SKU-BEL-1104", qty: 1, unitPrice: 699, total: 699 },
  { name: "Cotton Palazzo Pants with Elastic Waist and Side Pockets", sku: "SKU-PAL-6603", qty: 2, unitPrice: 549, total: 1098 },
  { name: "Designer Fancy Party Wear Gown with Sequins and Net Sleeves", sku: "SKU-GWN-9901", qty: 1, unitPrice: 3299, total: 3299 },
  { name: "Men's Cotton Blend Track Pants (Regular Fit, Charcoal)", sku: "SKU-TRK-4420", qty: 1, unitPrice: 749, total: 749 },
  { name: "Bridal Lehenga Dupatta Set - Maroon with Zari Embroidery", sku: "SKU-LHG-8830", qty: 1, unitPrice: 4599, total: 4599 },
];

const splitItems: ReceiptItem[] = [
  { name: "Handloom Cotton Kurta Set", sku: "SKU-KRT-7712", qty: 1, unitPrice: 1349, total: 1349 },
  { name: "Silk Blend Stole with Tassels", sku: "SKU-STL-2201", qty: 2, unitPrice: 725, total: 1450 },
];

function makeData(overrides: Partial<ReceiptData> & Pick<ReceiptData, "items" | "grandTotal">): ReceiptData {
  return {
    invoiceNo: "INV-2026-0330-MWUH8P4C",
    date: "2-12-2026",
    time: "16:19",
    customerName: "Walk-in Customer",
    customerPhone: "",
    payments: [],
    ...overrides,
  };
}

const samples: { file: string; label: string; data: ReceiptData }[] = [
  {
    file: "01-single-item.html",
    label: "1 item — card payment",
    data: makeData({
      items: singleItem,
      grandTotal: sum(singleItem),
      salesmanName: "Anas",
      payments: [{ method: "card", amount: sum(singleItem) }],
      cardNo: "XXXX XXXX XXXX 4821",
    }),
  },
  {
    file: "02-ten-items-long-names.html",
    label: "10 items with long names — discounts + cash change",
    data: makeData({
      items: longNames,
      itemDiscount: 350,
      couponDiscount: 200,
      couponCode: "FEST200",
      manualDiscount: 150,
      grandTotal: sum(longNames) - 700,
      payments: [{ method: "cash", amount: sum(longNames) - 700 + 100 }],
      change: 100,
      customerName: "Fathima Rahman",
      customerPhone: "+91 98470 12345",
      salesmanName: "Shafeeq",
    }),
  },
  {
    file: "03-split-payment.html",
    label: "Split payment — card + UPI + cash, change",
    data: makeData({
      items: splitItems,
      grandTotal: sum(splitItems),
      customerName: "Rahul Menon",
      salesmanName: "Anas",
      payments: [
        { method: "card", amount: 1500 },
        { method: "upi", amount: 1000 },
        { method: "cash", amount: 500 },
      ],
      change: 201,
      cardNo: "XXXX XXXX XXXX 4821",
    }),
  },
];

mkdirSync(OUT_DIR, { recursive: true });

for (const sample of samples) {
  writeFileSync(join(OUT_DIR, sample.file), buildThermalReceiptHtml(sample.data, branch), "utf8");
}

// One combined page (three receipts side by side) for a quick overview.
const docs = samples.map((sample) => ({
  label: sample.label,
  html: buildThermalReceiptHtml(sample.data, branch),
}));
const css = /<style>([\s\S]*?)<\/style>/.exec(docs[0].html)?.[1] ?? "";
const bodies = docs
  .map((doc) => {
    const body = /<body>([\s\S]*?)<\/body>/.exec(doc.html)?.[1] ?? "";
    return `<div class="sample"><div class="sample-label">${doc.label}</div>${body}</div>`;
  })
  .join("\n");

writeFileSync(
  join(OUT_DIR, "all-samples.html"),
  `<html><head><meta charset="utf-8" /><title>Thermal receipt samples</title>
<style>${css}</style>
<style>
  html, body { width: auto !important; background: #d9d9d9 !important; }
  body { display: flex; flex-wrap: wrap; gap: 10mm; justify-content: center; align-items: flex-start; padding: 8mm; }
  .sample { display: flex; flex-direction: column; gap: 2mm; }
  .sample-label { font: 600 12px Arial, Helvetica, sans-serif; color: #333; text-align: center; }
  .sample .sheet { background: #fff; box-shadow: 0 2px 10px rgba(0,0,0,.25); }
</style>
</head><body>
${bodies}
</body></html>`,
  "utf8",
);

writeFileSync(
  join(OUT_DIR, "index.html"),
  `<!doctype html><html><head><meta charset="utf-8"><title>Receipt samples</title>
<style>
  body { font: 14px Arial, Helvetica, sans-serif; padding: 32px; }
  h1 { font-size: 18px; }
  li { margin: 6px 0; }
  p { color: #555; max-width: 640px; }
</style></head><body>
<h1>Thermal receipt samples</h1>
<p>Generated by <code>bun scripts/build-receipt-samples.ts</code> from the real builder.
Each file is a full receipt document (80mm page, 68mm content sheet).</p>
<ul>
  <li><a href="all-samples.html">All samples on one page</a></li>
  ${samples.map((s) => `<li><a href="${s.file}">${s.file}</a> — ${s.label}</li>`).join("\n  ")}
</ul>
</body></html>`,
  "utf8",
);

console.log(`Wrote ${samples.length + 2} files to ${OUT_DIR}`);
