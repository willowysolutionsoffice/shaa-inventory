import JsBarcode from "jsbarcode";

const DOTS_PER_MODULE = 2;
const QUIET_ZONE_MODULES = 10;
// Eight numeric digits use four Code 128 data symbols. Including the start,
// checksum, stop, and quiet zones, the full image is 99 modules wide.
export const PRODUCT_BARCODE_WIDTH_MM = (99 * DOTS_PER_MODULE) / 8;

export function isProductBarcode(barcode: unknown): barcode is number {
  return typeof barcode === "number" && Number.isInteger(barcode)
    && barcode >= 80000000 && barcode <= 89999999;
}

export function renderProductBarcode(svg: SVGSVGElement, barcode: number) {
  JsBarcode(svg, String(barcode), {
    format: "CODE128C",
    width: DOTS_PER_MODULE,
    height: 50,
    displayValue: false,
    margin: 0,
    marginLeft: QUIET_ZONE_MODULES * DOTS_PER_MODULE,
    marginRight: QUIET_ZONE_MODULES * DOTS_PER_MODULE,
    background: "#ffffff",
    lineColor: "#000000",
  });
  svg.setAttribute("preserveAspectRatio", "none");
}
