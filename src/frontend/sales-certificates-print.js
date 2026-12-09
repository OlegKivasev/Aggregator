// Monochrome A4 certificate generator with native ISO/IEC 18004 QR encoder (Byte mode, ECC-M, v1..v6).

const QR_VERSIONS_M = [
  null,
  { size: 21, dataBytes: 16, blocks: 1, ecPerBlock: 10, align: [] },
  { size: 25, dataBytes: 28, blocks: 1, ecPerBlock: 16, align: [6, 18] },
  { size: 29, dataBytes: 44, blocks: 1, ecPerBlock: 26, align: [6, 22] },
  { size: 33, dataBytes: 64, blocks: 2, ecPerBlock: 18, align: [6, 26] },
  { size: 37, dataBytes: 86, blocks: 2, ecPerBlock: 24, align: [6, 30] },
  { size: 41, dataBytes: 108, blocks: 4, ecPerBlock: 16, align: [6, 34] },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (const byte of data) {
    const factor = byte ^ rem[0];
    for (let i = 0; i < ecCount - 1; i += 1) rem[i] = rem[i + 1];
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let i = 0; i < ecCount; i += 1) rem[i] ^= gfMul(gen[i + 1], factor);
    }
  }
  return rem;
}

function formatBits(maskPattern) {
  // ECC level M = 00
  const data = (0b00 << 3) | (maskPattern & 0b111);
  let rem = data << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function maskBit(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function penaltyScore(grid) {
  const n = grid.length;
  let score = 0;
  // Rule 1: runs of 5+ same color in rows and columns
  for (let r = 0; r < n; r += 1) {
    let run = 1;
    for (let c = 1; c < n; c += 1) {
      if (grid[r][c] === grid[r][c - 1]) {
        run += 1;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  for (let c = 0; c < n; c += 1) {
    let run = 1;
    for (let r = 1; r < n; r += 1) {
      if (grid[r][c] === grid[r - 1][c]) {
        run += 1;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < n - 1; r += 1) {
    for (let c = 0; c < n - 1; c += 1) {
      const v = grid[r][c];
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) score += 3;
    }
  }
  // Rule 3: dark ratio balance
  let dark = 0;
  for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (grid[r][c]) dark += 1;
  const pct = (dark * 100) / (n * n);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

export function encodeQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text || ""));
  let version = 1;
  while (version < QR_VERSIONS_M.length && bytes.length + 2 > QR_VERSIONS_M[version].dataBytes) {
    version += 1;
  }
  if (version >= QR_VERSIONS_M.length) {
    throw new Error("Код сертификата слишком длинный для QR-кода.");
  }
  const spec = QR_VERSIONS_M[version];
  const n = spec.size;

  // Build data bitstream: Byte mode (0100) + 8-bit length + bytes + terminator + pad bytes
  const bits = [];
  const pushBits = (val, count) => {
    for (let i = count - 1; i >= 0; i -= 1) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = spec.dataBytes * 8;
  pushBits(0, Math.min(4, maxBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const dataCodewords = new Uint8Array(spec.dataBytes);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j += 1) b = (b << 1) | bits[i + j];
    dataCodewords[byteIdx++] = b;
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (byteIdx < spec.dataBytes) {
    dataCodewords[byteIdx++] = padBytes[padIdx];
    padIdx ^= 1;
  }

  // Split into RS blocks (all v1..v6 ECC-M have equal block sizes)
  const blockSize = spec.dataBytes / spec.blocks;
  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < spec.blocks; b += 1) {
    const slice = dataCodewords.subarray(b * blockSize, (b + 1) * blockSize);
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, spec.ecPerBlock));
  }
  const finalBytes = [];
  for (let i = 0; i < blockSize; i += 1) {
    for (let b = 0; b < spec.blocks; b += 1) finalBytes.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (let b = 0; b < spec.blocks; b += 1) finalBytes.push(ecBlocks[b][i]);
  }

  // Base matrix with function patterns
  const base = Array.from({ length: n }, () => new Uint8Array(n));
  const isFunc = Array.from({ length: n }, () => new Uint8Array(n));
  const setFunc = (r, c, val) => {
    if (r < 0 || r >= n || c < 0 || c >= n) return;
    base[r][c] = val ? 1 : 0;
    isFunc[r][c] = 1;
  };

  const placeFinder = (r0, c0) => {
    for (let r = -1; r <= 7; r += 1) {
      for (let c = -1; c <= 7; c += 1) {
        const val = r >= 0 && r <= 6 && c >= 0 && c <= 6 && (
          r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4)
        );
        setFunc(r0 + r, c0 + c, val);
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  // Alignment patterns
  for (const ar of spec.align) {
    for (const ac of spec.align) {
      if ((ar === 6 && ac === 6) || (ar === 6 && ac === n - 7) || (ar === n - 7 && ac === 6)) continue;
      for (let r = -2; r <= 2; r += 1) {
        for (let c = -2; c <= 2; c += 1) {
          setFunc(ar + r, ac + c, Math.abs(r) === 2 || Math.abs(c) === 2 || (r === 0 && c === 0));
        }
      }
    }
  }

  // Timing patterns & dark module
  for (let i = 8; i < n - 8; i += 1) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }
  setFunc(4 * version + 9, 8, 1);

  // Reserve format information areas
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      isFunc[8][i] = 1;
      isFunc[i][8] = 1;
    }
  }
  for (let i = n - 8; i < n; i += 1) {
    isFunc[8][i] = 1;
    isFunc[i][8] = 1;
  }

  // Place data bits in upward/downward zigzag
  let bitIndex = 0;
  const totalDataBits = finalBytes.length * 8;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < n; vert += 1) {
      const r = upward ? n - 1 - vert : vert;
      for (let j = 0; j < 2; j += 1) {
        const c = right - j;
        if (!isFunc[r][c]) {
          let bit = 0;
          if (bitIndex < totalDataBits) {
            bit = (finalBytes[bitIndex >> 3] >> (7 - (bitIndex & 7))) & 1;
            bitIndex += 1;
          }
          base[r][c] = bit;
        }
      }
    }
  }

  // Evaluate all 8 masks and pick lowest penalty
  let bestGrid = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask += 1) {
    const grid = base.map((row) => Uint8Array.from(row));
    for (let r = 0; r < n; r += 1) {
      for (let c = 0; c < n; c += 1) {
        if (!isFunc[r][c] && maskBit(mask, r, c)) grid[r][c] ^= 1;
      }
    }
    const fmt = formatBits(mask);
    // Horizontal & vertical format bits around top-left finder
    for (let i = 0; i <= 5; i += 1) grid[8][i] = (fmt >> (14 - i)) & 1;
    grid[8][7] = (fmt >> 8) & 1;
    grid[8][8] = (fmt >> 7) & 1;
    grid[7][8] = (fmt >> 6) & 1;
    for (let i = 9; i < 15; i += 1) grid[14 - i][8] = (fmt >> (14 - i)) & 1;
    // Mirror format bits on bottom-left and top-right
    for (let i = 0; i < 8; i += 1) grid[8][n - 1 - i] = (fmt >> i) & 1;
    for (let i = 0; i < 7; i += 1) grid[n - 7 + i][8] = (fmt >> (14 - i)) & 1;

    const score = penaltyScore(grid);
    if (score < bestScore) {
      bestScore = score;
      bestGrid = grid;
    }
  }
  return bestGrid;
}

export function buildQrSvg(text, sizeMm = 40) {
  const grid = encodeQrMatrix(text);
  const n = grid.length;
  let rects = "";
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (grid[r][c]) rects += `<rect x="${c}" y="${r}" width="1" height="1"/>`;
    }
  }
  return `<svg viewBox="0 0 ${n} ${n}" width="${sizeMm}mm" height="${sizeMm}mm" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="QR-код сертификата"><rect width="${n}" height="${n}" fill="#ffffff"/><g fill="#000000">${rects}</g></svg>`;
}

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatAmountNumber(amount) {
  const n = Number(amount || 0);
  const hasKopecks = Math.abs(n - Math.round(n)) > 0.004;
  return n.toLocaleString("ru-RU", {
    minimumFractionDigits: hasKopecks ? 2 : 0,
    maximumFractionDigits: hasKopecks ? 2 : 0,
  });
}

function formatValidityText(cert) {
  if (cert.isPerpetual || !cert.expiresAt) return "Бессрочный";
  const parts = String(cert.expiresAt).split("-");
  if (parts.length === 3) return `до ${parts[2]}.${parts[1]}.${parts[0]}`;
  return `до ${cert.expiresAt}`;
}

function buildLeftChamberArcSvg() {
  const cx = 152;
  const cy = 62;
  let ticks = "";
  for (let deg = 95; deg <= 265; deg += 5) {
    const rad = (deg * Math.PI) / 180;
    const isMajor = deg % 25 === 0;
    const r1 = isMajor ? 53 : 55.5;
    const r2 = 59;
    const x1 = (cx + r1 * Math.cos(rad)).toFixed(2);
    const y1 = (cy + r1 * Math.sin(rad)).toFixed(2);
    const x2 = (cx + r2 * Math.cos(rad)).toFixed(2);
    const y2 = (cy + r2 * Math.sin(rad)).toFixed(2);
    ticks += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#000000" stroke-width="${isMajor ? "0.3" : "0.16"}" opacity="${isMajor ? "0.14" : "0.08"}"/>`;
  }
  return `<svg class="cert-chamber-arc" viewBox="0 0 162 128" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="${cx}" cy="${cy}" r="59" fill="none" stroke="#000000" stroke-width="0.2" opacity="0.1"/><circle cx="${cx}" cy="${cy}" r="50" fill="none" stroke="#000000" stroke-width="0.16" stroke-dasharray="1.2 2" opacity="0.09"/><circle cx="${cx}" cy="${cy}" r="39" fill="none" stroke="#000000" stroke-width="0.14" opacity="0.06"/>${ticks}</svg>`;
}

function buildCertificateSheetMarkup(cert) {
  const code = String(cert.code || "").trim();
  const amountStr = formatAmountNumber(cert.totalAmount);
  const validityStr = formatValidityText(cert);
  const recipient = String(cert.contactName || "").trim();
  const qrSvg = buildQrSvg(code, 40);

  return `<div class="cert-sheet">
  <div class="cert-frame-outer">
    <span class="cert-corner-sq cert-corner-sq--tl"></span>
    <span class="cert-corner-sq cert-corner-sq--tr"></span>
    <span class="cert-corner-sq cert-corner-sq--bl"></span>
    <span class="cert-corner-sq cert-corner-sq--br"></span>
    <div class="cert-frame-inner">
      <header class="cert-header">
        <div class="cert-brand">
          <div class="cert-brand-mark">АС</div>
          <div>
            <div class="cert-brand-title">Магазин Автозапчастей</div>
            <div class="cert-brand-sub">Автозапчасти · Расходные материалы · Товары для автомобиля</div>
          </div>
        </div>
      </header>
      <main class="cert-body">
        <section class="cert-left-col">
          ${buildLeftChamberArcSvg()}
          <div>
            <div class="cert-title-block">
              <h1 class="cert-title">Подарочный<br>сертификат</h1>
            </div>
            <div class="cert-title-rule">
              <span class="cert-title-rule__line"></span>
              <span class="cert-title-rule__diamond"></span>
              <span class="cert-title-rule__thin"></span>
            </div>
            <p class="cert-lead">
              Действует на оплату любых автозапчастей и товаров в магазине.
              <strong>На услуги не распространяется.</strong>
              Списанию подлежит до <strong>100% от суммы</strong> покупки — целиком или частями за несколько визитов.
            </p>
          </div>
          <div class="cert-amount-block">
            <div>
              <div class="cert-field-label">Номинал сертификата</div>
              <div class="cert-amount-value"><span>${escapeHtml(amountStr)}</span><span class="cert-amount-currency">₽</span></div>
            </div>
            <div class="cert-amount-note">
              <div>Оплата до 100% суммы</div>
              <div>Только на товары</div>
              <div>и автозапчасти</div>
            </div>
          </div>
          <div class="cert-bottom-zone">
            <div class="cert-meta-stack">
              <div>
                <div class="cert-field-label">Срок действия</div>
                <div class="cert-meta-value">${escapeHtml(validityStr)}</div>
              </div>
              <div>
                <div class="cert-field-label">Получатель</div>
                <div class="cert-meta-value${recipient ? "" : " cert-meta-value--empty"}">${recipient ? escapeHtml(recipient) : "&nbsp;"}</div>
              </div>
            </div>
            <div class="cert-stamp-box">
              <div class="cert-stamp-space" aria-hidden="true"></div>
              <div class="cert-stamp-caption">Без оригинальной печати<br>недействителен</div>
            </div>
          </div>
        </section>
        <aside class="cert-right-col">
          <div class="cert-verify-label">Код сертификата</div>
          <div class="cert-qr-chamber">
            <span class="cert-qr-corner cert-qr-corner--tl"></span>
            <span class="cert-qr-corner cert-qr-corner--tr"></span>
            <span class="cert-qr-corner cert-qr-corner--bl"></span>
            <span class="cert-qr-corner cert-qr-corner--br"></span>
            ${qrSvg}
          </div>
          <div class="cert-code-block">
            <div class="cert-code-box">${escapeHtml(code)}</div>
          </div>
          <div class="cert-usage-note">
            Предъявите сертификат при покупке товаров и запчастей на кассе магазина.
          </div>
          <div class="cert-loss-warning">
            Внимание: при утере сертификат аннулируется и восстановлению не подлежит
          </div>
        </aside>
      </main>
      <footer class="cert-footer">
        <div class="cert-footer-terms">
          <div>Действителен только с оригинальной печатью магазина</div>
          <div>Списание до 100% суммы · Остаток переносится · На услуги не действует</div>
        </div>
        <div class="cert-footer-contacts">
          <div class="cert-footer-shop">Магазин автозапчастей</div>
          <div>Самарская область, г. Нефтегорск, ул. Промышленности, 6</div>
        </div>
      </footer>
    </div>
  </div>
</div>`;
}

function buildSheetStyles(fontBaseUrl = "/fonts") {
  const base = fontBaseUrl.replace(/\/$/, "");
  const fontFaces = base ? `
@font-face { font-family: "CertLora"; src: url("${base}/Lora-Regular.ttf") format("truetype"); font-weight: 400; font-style: normal; font-display: swap; }
@font-face { font-family: "CertLora"; src: url("${base}/Lora-Bold.ttf") format("truetype"); font-weight: 700; font-style: normal; font-display: swap; }
@font-face { font-family: "CertLora"; src: url("${base}/Lora-Italic.ttf") format("truetype"); font-weight: 400; font-style: italic; font-display: swap; }
@font-face { font-family: "CertPlexSerif"; src: url("${base}/IBMPlexSerif-Bold.ttf") format("truetype"); font-weight: 700; font-style: normal; font-display: swap; }
@font-face { font-family: "CertPlexMono"; src: url("${base}/IBMPlexMono-Regular.ttf") format("truetype"); font-weight: 400; font-style: normal; font-display: swap; }
@font-face { font-family: "CertPlexMono"; src: url("${base}/IBMPlexMono-Bold.ttf") format("truetype"); font-weight: 700; font-style: normal; font-display: swap; }
@font-face { font-family: "CertJura"; src: url("${base}/Jura-Medium.ttf") format("truetype"); font-weight: 500; font-style: normal; font-display: swap; }
` : "";

  return `${fontFaces}
.cert-sheet, .cert-sheet *, .cert-sheet *::before, .cert-sheet *::after { box-sizing: border-box; }
.cert-sheet {
  position: relative;
  width: 297mm;
  height: 210mm;
  padding: 13mm;
  background: #ffffff;
  color: #000000;
  overflow: hidden;
  font-family: "CertLora", Georgia, "Times New Roman", serif;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
  text-align: left;
  break-inside: avoid;
  page-break-inside: avoid;
}
.cert-frame-outer {
  position: relative;
  width: 100%;
  height: 100%;
  border: 0.65mm solid #000000;
  padding: 3mm;
}
.cert-corner-sq {
  position: absolute;
  width: 3mm;
  height: 3mm;
  background: #ffffff;
  border: 0.35mm solid #000000;
  z-index: 3;
}
.cert-corner-sq--tl { top: -0.35mm; left: -0.35mm; }
.cert-corner-sq--tr { top: -0.35mm; right: -0.35mm; }
.cert-corner-sq--bl { bottom: -0.35mm; left: -0.35mm; }
.cert-corner-sq--br { bottom: -0.35mm; right: -0.35mm; }
.cert-corner-sq::after {
  content: "";
  position: absolute;
  inset: 0.75mm;
  background: #000000;
}
.cert-frame-inner {
  width: 100%;
  height: 100%;
  border: 0.22mm solid #000000;
  display: grid;
  grid-template-rows: auto 1fr auto;
  padding: 7.5mm 10.5mm 6mm;
  background: #ffffff;
}
.cert-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 5mm;
  border-bottom: 0.3mm solid #000000;
}
.cert-brand {
  display: flex;
  align-items: center;
  gap: 4.2mm;
}
.cert-brand-mark {
  width: 11mm;
  height: 11mm;
  border: 0.55mm solid #000000;
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: "CertPlexMono", Consolas, monospace;
  font-weight: 700;
  font-size: 11pt;
  letter-spacing: 0.04em;
  position: relative;
}
.cert-brand-mark::after {
  content: "";
  position: absolute;
  inset: 1.15mm;
  border: 0.2mm solid #000000;
}
.cert-brand-title {
  font-family: "CertJura", "Segoe UI", Arial, sans-serif;
  font-size: 12pt;
  font-weight: 500;
  letter-spacing: 0.17em;
  text-transform: uppercase;
  line-height: 1.18;
}
.cert-brand-sub {
  font-family: "CertPlexMono", Consolas, monospace;
  font-size: 6.7pt;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: #333333;
  margin-top: 1mm;
}
.cert-header-meta {
  text-align: right;
  font-family: "CertPlexMono", Consolas, monospace;
  font-size: 6.9pt;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  line-height: 1.6;
  color: #222222;
}
.cert-body {
  display: grid;
  grid-template-columns: 1.64fr 1fr;
  align-items: stretch;
  padding: 5.5mm 0 4.5mm;
  min-height: 0;
}
.cert-left-col {
  position: relative;
  padding-right: 11mm;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  overflow: hidden;
}
.cert-chamber-arc {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 0;
}
.cert-left-col > *:not(.cert-chamber-arc) {
  position: relative;
  z-index: 1;
}
.cert-eyebrow {
  font-family: "CertPlexMono", Consolas, monospace;
  font-size: 7pt;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: #333333;
}
.cert-title-block {
  margin-top: 2.2mm;
}
.cert-title {
  margin: 0;
  font-family: "CertLora", Georgia, serif;
  font-weight: 700;
  font-size: 32pt;
  line-height: 1.04;
  letter-spacing: -0.015em;
  color: #000000;
}
.cert-title-rule {
  display: flex;
  align-items: center;
  gap: 3mm;
  margin: 3.8mm 0 3.5mm;
}
.cert-title-rule__line {
  height: 0.4mm;
  background: #000000;
  width: 36mm;
}
.cert-title-rule__diamond {
  width: 2.3mm;
  height: 2.3mm;
  border: 0.35mm solid #000000;
  transform: rotate(45deg);
  flex: 0 0 auto;
}
.cert-title-rule__thin {
  height: 0.18mm;
  background: #000000;
  flex: 1 1 auto;
  opacity: 0.32;
}
.cert-lead {
  margin: 0;
  font-family: "CertLora", Georgia, serif;
  font-style: italic;
  font-size: 10.6pt;
  line-height: 1.48;
  color: #1c1c1c;
  max-width: 130mm;
}
.cert-lead strong {
  font-style: normal;
  font-weight: 700;
  color: #000000;
}
.cert-amount-block {
  margin: 3.2mm 0 2.8mm;
  padding: 3.2mm 0 3.6mm;
  border-top: 0.25mm solid #000000;
  border-bottom: 0.25mm solid #000000;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6mm;
}
.cert-field-label {
  font-family: "CertPlexMono", Consolas, monospace;
  font-size: 6.7pt;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: #3d3d3d;
}
.cert-amount-value {
  margin-top: 1.2mm;
  font-family: "CertLora", Georgia, serif;
  font-weight: 700;
  font-size: 38pt;
  line-height: 1;
  letter-spacing: -0.02em;
  display: inline-flex;
  align-items: baseline;
  gap: 2.5mm;
}
.cert-amount-currency {
  font-family: "CertPlexSerif", Georgia, serif;
  font-weight: 700;
  font-size: 29pt;
}
.cert-amount-note {
  text-align: right;
  font-family: "CertPlexMono", Consolas, monospace;
  font-size: 6.5pt;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  line-height: 1.65;
  color: #333333;
}
.cert-bottom-zone {
  display: grid;
  grid-template-columns: 1fr 44mm;
  gap: 8mm;
  align-items: end;
}
.cert-meta-stack {
  display: flex;
  flex-direction: column;
  gap: 3.4mm;
}
.cert-meta-value {
  margin-top: 1.2mm;
  font-family: "CertLora", Georgia, serif;
  font-size: 11.5pt;
  font-weight: 700;
  padding-bottom: 1mm;
  border-bottom: 0.25mm solid #000000;
}
.cert-meta-value--empty {
  min-height: 5.5mm;
}
.cert-stamp-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  text-align: center;
}
.cert-stamp-space {
  width: 34mm;
  height: 31mm;
  background: #ffffff;
}
.cert-stamp-caption {
  margin-top: 1.4mm;
  font-family: "CertPlexMono", Consolas, monospace;
  font-size: 5.5pt;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #333333;
  line-height: 1.35;
}
.cert-right-col {
  position: relative;
  padding-left: 10.5mm;
  border-left: 0.3mm dashed #000000;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  text-align: center;
}
.cert-right-col::before,
.cert-right-col::after {
  content: "";
  position: absolute;
  left: -1.6mm;
  width: 3mm;
  height: 0.38mm;
  background: #000000;
}
.cert-right-col::before { top: 0; }
.cert-right-col::after { bottom: 0; }
.cert-verify-label {
  font-family: "CertPlexMono", Consolas, monospace;
  font-size: 7pt;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: #222222;
}
.cert-qr-chamber {
  position: relative;
  width: 52mm;
  height: 52mm;
  padding: 6mm;
  margin: 0 auto;
  background: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
}
.cert-qr-corner {
  position: absolute;
  width: 5.5mm;
  height: 5.5mm;
}
.cert-qr-corner--tl { top: 0; left: 0; border-top: 0.75mm solid #000; border-left: 0.75mm solid #000; }
.cert-qr-corner--tr { top: 0; right: 0; border-top: 0.75mm solid #000; border-right: 0.75mm solid #000; }
.cert-qr-corner--bl { bottom: 0; left: 0; border-bottom: 0.75mm solid #000; border-left: 0.75mm solid #000; }
.cert-qr-corner--br { bottom: 0; right: 0; border-bottom: 0.75mm solid #000; border-right: 0.75mm solid #000; }
.cert-code-block {
  width: 100%;
}
.cert-code-box {
  margin-top: 1.8mm;
  padding: 3.2mm 4mm;
  border: 0.55mm solid #000000;
  background: #ffffff;
  font-family: "CertPlexMono", Consolas, monospace;
  font-weight: 700;
  font-size: 14.5pt;
  letter-spacing: 0.14em;
  color: #000000;
}
.cert-usage-note {
  font-family: "CertLora", Georgia, serif;
  font-size: 8.5pt;
  line-height: 1.45;
  color: #222222;
  max-width: 72mm;
}
.cert-loss-warning {
  width: 100%;
  padding: 2.2mm 3mm;
  border: 0.28mm solid #000000;
  font-family: "CertPlexMono", Consolas, monospace;
  font-size: 6.4pt;
  font-weight: 700;
  letter-spacing: 0.04em;
  line-height: 1.45;
  text-transform: uppercase;
  color: #000000;
}
.cert-footer {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 8mm;
  padding-top: 4mm;
  border-top: 0.3mm solid #000000;
  font-family: "CertPlexMono", Consolas, monospace;
  font-size: 6.4pt;
  letter-spacing: 0.04em;
  line-height: 1.5;
  color: #2b2b2b;
}
.cert-footer-contacts {
  text-align: right;
  white-space: nowrap;
  color: #000000;
  letter-spacing: 0.05em;
}
.cert-footer-shop {
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.1em;
}`;
}

let previewStylesInjected = false;
function ensurePreviewStyles() {
  if (previewStylesInjected || typeof document === "undefined") return;
  const style = document.createElement("style");
  style.id = "sales-cert-sheet-styles";
  style.textContent = buildSheetStyles("/fonts");
  document.head.append(style);
  previewStylesInjected = true;
}

export function renderCertificatePreview(container, cert) {
  ensurePreviewStyles();
  const stage = document.createElement("div");
  stage.className = "sales-print-stage";
  const scaler = document.createElement("div");
  scaler.className = "sales-print-scaler";
  scaler.innerHTML = buildCertificateSheetMarkup(cert);
  stage.append(scaler);
  container.replaceChildren(stage);

  const fit = () => {
    const sheetEl = scaler.firstElementChild;
    if (!sheetEl) return;
    const sheetW = sheetEl.offsetWidth || 1123;
    const sheetH = sheetEl.offsetHeight || 794;
    const availW = Math.max(260, stage.clientWidth - 16);
    const scale = Math.min(1, availW / sheetW);
    scaler.style.transform = `scale(${scale.toFixed(4)})`;
    scaler.style.width = `${sheetW}px`;
    scaler.style.height = `${sheetH}px`;
    stage.style.height = `${Math.ceil(sheetH * scale) + 16}px`;
  };
  requestAnimationFrame(fit);
  return fit;
}

export function buildStandaloneCertificateHtml(cert, { fontBaseUrl = "", includePrintBar = false } = {}) {
  const code = String(cert.code || "").trim();
  const barMarkup = includePrintBar ? `
  <div class="standalone-bar">
    <span>Подарочный сертификат ${escapeHtml(code)} · А4 альбомный, ч/б печать</span>
    <button type="button" onclick="window.print()">Распечатать (А4)</button>
  </div>` : "";

  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<title>Сертификат ${escapeHtml(code)}</title>
<style>
  @page { size: 297mm 210mm; margin: 0; }
  *, *::before, *::after { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #eef1f5; }
  .standalone-bar {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    max-width: 297mm; margin: 12px auto 0; padding: 10px 16px;
    background: #17202a; color: #ffffff; border-radius: 10px;
    font: 600 14px/1.3 "Segoe UI", Arial, sans-serif;
  }
  .standalone-bar button {
    border: 0; border-radius: 7px; padding: 8px 16px; background: #ffffff; color: #17202a;
    font: 700 13px/1 "Segoe UI", Arial, sans-serif; cursor: pointer;
  }
  .standalone-wrap { display: flex; justify-content: center; padding: 14px; }
  .standalone-wrap .cert-sheet { box-shadow: 0 12px 32px rgba(0,0,0,0.16); }
  @media print {
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      background: #ffffff !important;
      width: 297mm !important;
      height: 209.5mm !important;
      max-height: 209.5mm !important;
      overflow: hidden !important;
    }
    .standalone-bar { display: none !important; }
    .standalone-wrap {
      display: block !important;
      width: 297mm !important;
      height: 209.5mm !important;
      padding: 0 !important;
      margin: 0 !important;
      overflow: hidden !important;
    }
    .standalone-wrap .cert-sheet {
      width: 297mm !important;
      height: 209.5mm !important;
      box-shadow: none !important;
      break-inside: avoid;
      page-break-inside: avoid;
      break-after: avoid;
      page-break-after: avoid;
    }
  }
  ${buildSheetStyles(fontBaseUrl)}
</style>
</head>
<body>${barMarkup}
  <div class="standalone-wrap">${buildCertificateSheetMarkup(cert)}</div>
</body>
</html>`;
}

export function printCertificateSheet(cert) {
  const origin = window.location.origin;
  const docHtml = buildStandaloneCertificateHtml(cert, { fontBaseUrl: `${origin}/fonts`, includePrintBar: false });
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  document.body.append(iframe);

  const cleanup = () => {
    setTimeout(() => iframe.remove(), 1500);
  };

  iframe.onload = async () => {
    try {
      const win = iframe.contentWindow;
      if (!win) { cleanup(); return; }
      if (win.document.fonts?.ready) await win.document.fonts.ready;
      win.focus();
      win.print();
    } finally {
      cleanup();
    }
  };
  iframe.srcdoc = docHtml;
}

export function downloadCertificateSheet(cert) {
  const code = String(cert.code || "certificate").replace(/[^A-Za-zА-Яа-яЁё0-9_-]/g, "_");
  const html = buildStandaloneCertificateHtml(cert, { fontBaseUrl: "", includePrintBar: true });
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `Сертификат_${code}.html`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
