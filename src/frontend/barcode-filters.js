const MAX_FILTER_SIDE = 960;
const MAX_UPSCALE_SIDE = 1360;

/**
 * Smooth bicubic upscaling (~1.5x) for small/dense thermal-printer barcodes.
 * Increases narrow bar width from ~2px to ~3.5-4.5px so ZXing's integer run-length
 * binarizer achieves much lower quantization error on small auto-parts stickers.
 */
export function upscaleForScan(sourceCanvas, targetCanvas, targetCtx, factor = 1.5) {
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;
  if (sw <= 1 || sh <= 1) return false;
  const maxSide = Math.max(sw, sh);
  const clampedFactor = maxSide * factor > MAX_UPSCALE_SIDE ? MAX_UPSCALE_SIDE / maxSide : factor;
  if (clampedFactor <= 1.05) return false;
  const w = Math.max(2, Math.round(sw * clampedFactor));
  const h = Math.max(2, Math.round(sh * clampedFactor));
  if (targetCanvas.width !== w) targetCanvas.width = w;
  if (targetCanvas.height !== h) targetCanvas.height = h;
  targetCtx.setTransform(1, 0, 0, 1, 0, 0);
  targetCtx.imageSmoothingEnabled = true;
  targetCtx.imageSmoothingQuality = "high";
  targetCtx.drawImage(sourceCanvas, 0, 0, sw, sh, 0, 0, w, h);
  return true;
}

const NATIVE_FORMATS = [
  "ean_13",
  "ean_8",
  "code_128",
  "code_39",
  "code_93",
  "upc_a",
  "upc_e",
  "itf",
  "qr_code",
  "data_matrix",
  "codabar",
];

let cachedNativeDetectorPromise = null;

export function getNativeBarcodeDetector() {
  if (cachedNativeDetectorPromise) return cachedNativeDetectorPromise;
  cachedNativeDetectorPromise = (async () => {
    try {
      const Detector = window.BarcodeDetector;
      if (typeof Detector !== "function") return null;
      let formats = NATIVE_FORMATS;
      if (typeof Detector.getSupportedFormats === "function") {
        const supported = await Detector.getSupportedFormats();
        if (Array.isArray(supported) && supported.length > 0) {
          const allowed = new Set(supported);
          formats = NATIVE_FORMATS.filter((f) => allowed.has(f));
        }
      }
      if (!formats.length) return null;
      return new Detector({ formats });
    } catch {
      return null;
    }
  })();
  return cachedNativeDetectorPromise;
}

function prepareTargetCanvas(sourceCanvas, targetCanvas, targetCtx) {
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;
  if (sw <= 1 || sh <= 1) return null;
  const maxSide = Math.max(sw, sh);
  const scale = maxSide > MAX_FILTER_SIDE ? MAX_FILTER_SIDE / maxSide : 1;
  const w = Math.max(2, Math.round(sw * scale));
  const h = Math.max(2, Math.round(sh * scale));
  if (targetCanvas.width !== w) targetCanvas.width = w;
  if (targetCanvas.height !== h) targetCanvas.height = h;
  targetCtx.setTransform(1, 0, 0, 1, 0, 0);
  targetCtx.drawImage(sourceCanvas, 0, 0, sw, sh, 0, 0, w, h);
  return { w, h, imageData: targetCtx.getImageData(0, 0, w, h) };
}

/**
 * Auto-levels contrast stretch (2nd–98th percentile) + 3x3 unsharp sharpening.
 * Dramatically improves faded thermal labels, low-contrast prints, and slight focus blur.
 */
export function enhanceContrastAndSharpen(sourceCanvas, targetCanvas, targetCtx) {
  const prepared = prepareTargetCanvas(sourceCanvas, targetCanvas, targetCtx);
  if (!prepared) return false;
  const { w, h, imageData } = prepared;
  const data = imageData.data;
  const total = w * h;
  const gray = new Uint8Array(total);
  const hist = new Uint32Array(256);

  for (let i = 0, p = 0; i < total; i++, p += 4) {
    const l = (77 * data[p] + 150 * data[p + 1] + 29 * data[p + 2]) >> 8;
    gray[i] = l;
    hist[l] += 1;
  }

  // Find 2% and 98% luminance percentiles to ignore stray glare/dust specks
  const loTarget = Math.floor(total * 0.02);
  const hiTarget = Math.ceil(total * 0.98);
  let acc = 0;
  let lo = 0;
  let hi = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= loTarget) { lo = v; break; }
  }
  acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= hiTarget) { hi = v; break; }
  }

  const span = Math.max(12, hi - lo);
  const stretched = new Uint8Array(total);
  const scale = 255 / span;
  for (let i = 0; i < total; i++) {
    const v = (gray[i] - lo) * scale;
    stretched[i] = v <= 0 ? 0 : v >= 255 ? 255 : v | 0;
  }

  // 3x3 unsharp mask: boost bar edges without amplifying flat noise too harshly
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const up = (y > 0 ? y - 1 : 0) * w;
    const dn = (y < h - 1 ? y + 1 : h - 1) * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      const lx = x > 0 ? x - 1 : 0;
      const rx = x < w - 1 ? x + 1 : w - 1;
      const center = stretched[idx];
      const neighbors = (stretched[row + lx] + stretched[row + rx] + stretched[up + x] + stretched[dn + x]) >> 2;
      // center + 0.85 * (center - neighbors)
      let sharp = center + (((center - neighbors) * 218) >> 8);
      if (sharp < 0) sharp = 0;
      else if (sharp > 255) sharp = 255;
      const p = idx << 2;
      data[p] = sharp;
      data[p + 1] = sharp;
      data[p + 2] = sharp;
      data[p + 3] = 255;
    }
  }

  targetCtx.putImageData(imageData, 0, 0);
  return true;
}

/**
 * Fast integral-image adaptive local thresholding (Bradley-Roth method).
 * Neutralizes flashlight glare, glossy bag reflections, and uneven shadows across the barcode.
 */
export function adaptiveLocalThreshold(sourceCanvas, targetCanvas, targetCtx) {
  const prepared = prepareTargetCanvas(sourceCanvas, targetCanvas, targetCtx);
  if (!prepared) return false;
  const { w, h, imageData } = prepared;
  const data = imageData.data;
  const total = w * h;
  const gray = new Uint8Array(total);
  const integral = new Int32Array((w + 1) * (h + 1));
  const stride = w + 1;

  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    const rowOffset = y * w;
    const iRow = (y + 1) * stride;
    const iPrev = y * stride;
    for (let x = 0; x < w; x++) {
      const idx = rowOffset + x;
      const p = idx << 2;
      const l = (77 * data[p] + 150 * data[p + 1] + 29 * data[p + 2]) >> 8;
      gray[idx] = l;
      rowSum += l;
      integral[iRow + x + 1] = integral[iPrev + x + 1] + rowSum;
    }
  }

  // Local window radius ~ 1/16 of smaller dimension (clamped 10..26 px)
  const radius = Math.max(10, Math.min(26, Math.round(Math.min(w, h) / 16)));
  // Threshold factor 0.90 (pixel is black if darker than 90% of local average)
  const factorNum = 90;
  const factorDen = 100;

  for (let y = 0; y < h; y++) {
    const y1 = Math.max(0, y - radius);
    const y2 = Math.min(h - 1, y + radius);
    const r1 = y1 * stride;
    const r2 = (y2 + 1) * stride;
    const rowOffset = y * w;
    for (let x = 0; x < w; x++) {
      const x1 = Math.max(0, x - radius);
      const x2 = Math.min(w - 1, x + radius);
      const count = (x2 - x1 + 1) * (y2 - y1 + 1);
      const sum = integral[r2 + x2 + 1] - integral[r1 + x2 + 1] - integral[r2 + x1] + integral[r1 + x1];
      const idx = rowOffset + x;
      const v = gray[idx] * count * factorDen < sum * factorNum ? 0 : 255;
      const p = idx << 2;
      data[p] = v;
      data[p + 1] = v;
      data[p + 2] = v;
      data[p + 3] = 255;
    }
  }

  targetCtx.putImageData(imageData, 0, 0);
  return true;
}
