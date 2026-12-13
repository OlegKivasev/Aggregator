// Чистый модуль финансовых расчётов РМК (1-в-1 с ФормаРМК, АС_РежимОплатыКлиентСервер, АС_ПодарочныеСертификатыКлиентСервер).

export function round2(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function round3(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

// Округление наличного итога: шаг 10 ₽ до 200 ₽, 50 ₽ свыше 200 ₽, половина вверх (Окр15как20), минимум 10 ₽.
export function roundCashTotal(amount) {
  const sum = round2(amount);
  if (sum <= 0) return 0;
  const step = sum <= 200 ? 10 : 50;
  const rounded = step * Math.floor(sum / step + 0.5 + 1e-12);
  return Math.max(10, round2(rounded));
}

export function formatCertificatesButtonLabel(certificates) {
  const active = (certificates || []).filter((c) => Number(c.amount) > 0);
  if (!active.length) return "Сертификаты";
  const total = round2(active.reduce((acc, c) => acc + Number(c.amount), 0));
  const formatted = total.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (active.length === 1) return `Сертификат: −${formatted} ₽`;
  return `Сертификаты (${active.length}): −${formatted} ₽`;
}

function resolveLineBasePrice(item, cashMode) {
  if (item.manualPrice !== null && item.manualPrice !== undefined && Number.isFinite(Number(item.manualPrice))) {
    return Math.max(0, round2(Number(item.manualPrice)));
  }
  if (item.noMarkup) {
    return Math.max(0, round2(Number(item.cashPrice || item.cardPrice || 0)));
  }
  return Math.max(0, round2(Number(cashMode ? item.cashPrice : item.cardPrice) || 0));
}

function computeLineRaw(item, cashMode, maxPct, overrideDiscount) {
  const qty = Math.max(0.001, round3(Number(item.qty) || 1));
  const price = resolveLineBasePrice(item, cashMode);
  const gross = round2(price * qty);
  const maxDiscountRub = round2((gross * maxPct) / 100);

  let discountPct = 0;
  let discountAmount = 0;

  if (overrideDiscount) {
    discountAmount = Math.min(maxDiscountRub, Math.max(0, round2(overrideDiscount.amount)));
    discountPct = gross > 0 ? round2((discountAmount / gross) * 100) : 0;
    if (overrideDiscount.pct !== undefined) {
      discountPct = Math.min(maxPct, Math.max(0, round2(overrideDiscount.pct)));
    }
  } else if (item.discountMode === "rub") {
    discountAmount = Math.min(maxDiscountRub, Math.max(0, round2(Number(item.discountValue) || 0)));
    discountPct = gross > 0 ? round2((discountAmount / gross) * 100) : 0;
  } else {
    discountPct = Math.min(maxPct, Math.max(0, round2(Number(item.discountValue) || 0)));
    discountAmount = round2((gross * discountPct) / 100);
  }

  const sum = Math.max(0, round2(gross - discountAmount));
  return {
    qty,
    price,
    gross,
    discountPct,
    discountAmount,
    sum,
  };
}

function buildDiscountOverrides(items, cashMode, maxPct, checkDiscount) {
  if (!checkDiscount || !(Number(checkDiscount.value) > 0)) return null;
  const val = Number(checkDiscount.value);
  if (checkDiscount.mode === "pct") {
    const pct = Math.min(maxPct, Math.max(0, round2(val)));
    return items.map((item) => {
      const qty = Math.max(0.001, round3(Number(item.qty) || 1));
      const price = resolveLineBasePrice(item, cashMode);
      const gross = round2(price * qty);
      return { pct, amount: round2((gross * pct) / 100) };
    });
  }

  // Скидка на чек в рублях — пропорциональное распределение с остатком на самой крупной строке.
  const bases = items.map((item) => {
    const qty = Math.max(0.001, round3(Number(item.qty) || 1));
    const price = resolveLineBasePrice(item, cashMode);
    const gross = round2(price * qty);
    const maxRub = round2((gross * maxPct) / 100);
    return { gross, maxRub };
  });
  const totalBase = round2(bases.reduce((acc, b) => acc + b.gross, 0));
  const totalMax = round2(bases.reduce((acc, b) => acc + b.maxRub, 0));
  const targetRub = Math.min(totalMax, Math.max(0, round2(val)));
  if (totalBase <= 0 || targetRub <= 0) return items.map(() => ({ amount: 0, pct: 0 }));

  const shares = bases.map((b) => Math.min(b.maxRub, round2((targetRub * b.gross) / totalBase)));
  let diff = round2(targetRub - shares.reduce((acc, s) => acc + s, 0));
  if (Math.abs(diff) >= 0.01) {
    let bestIdx = -1;
    let bestRoom = -1;
    for (let i = 0; i < bases.length; i += 1) {
      const room = diff > 0 ? round2(bases[i].maxRub - shares[i]) : shares[i];
      if (room > bestRoom) {
        bestRoom = room;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      const delta = diff > 0 ? Math.min(diff, bestRoom) : -Math.min(-diff, bestRoom);
      shares[bestIdx] = round2(shares[bestIdx] + delta);
    }
  }
  return shares.map((amount, i) => ({
    amount,
    pct: bases[i].gross > 0 ? round2((amount / bases[i].gross) * 100) : 0,
  }));
}

function tryRoundLineForTarget(line, rawTotal, targetTotal, allowSumAdjust) {
  const origPrice = line.price;
  const origDiscount = line.discountAmount;
  const origDiscountPct = line.discountPct;
  const origSum = line.sum;
  const qty = line.qty;

  let candidatePrice = round2(origPrice + (targetTotal - rawTotal) / qty);
  const tried = new Set();

  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (candidatePrice <= 0 || round2(candidatePrice * qty) <= 0) break;
    if (candidatePrice === origPrice && !allowSumAdjust) break;
    if (tried.has(candidatePrice)) break;
    tried.add(candidatePrice);

    const newGross = round2(candidatePrice * qty);
    const keepDiscountRub = origDiscountPct === 0 || (origPrice * qty > 0 && round2((origDiscount / (origPrice * qty)) * 100) === origDiscountPct);
    const newDiscount = keepDiscountRub ? origDiscount : round2((newGross * origDiscountPct) / 100);
    const newSum = round2(newGross - newDiscount);
    const actualTotal = round2(rawTotal - origSum + newSum);

    if (newSum >= 0 && actualTotal === targetTotal) {
      return {
        price: candidatePrice,
        discountAmount: newDiscount,
        discountPct: newGross > 0 ? round2((newDiscount / newGross) * 100) : 0,
        sum: newSum,
        priceBeforeRounding: origPrice,
        priceAfterRounding: candidatePrice,
        discountBeforeRounding: origDiscount,
        discountAfterRounding: newDiscount,
        discountPctBeforeRounding: origDiscountPct,
        discountPctAfterRounding: newGross > 0 ? round2((newDiscount / newGross) * 100) : 0,
        sumBeforeRounding: origSum,
        sumAfterRounding: newSum,
        qtyAtRounding: qty,
      };
    }

    if (allowSumAdjust) {
      const targetLineSum = round2(origSum + (targetTotal - rawTotal));
      if (targetLineSum > 0) {
        const adjDiscount = Math.max(0, round2(newGross - targetLineSum));
        if (adjDiscount <= origDiscount + 0.01 || origDiscount === 0) {
          return {
            price: candidatePrice,
            discountAmount: adjDiscount,
            discountPct: newGross > 0 ? round2((adjDiscount / newGross) * 100) : 0,
            sum: targetLineSum,
            priceBeforeRounding: origPrice,
            priceAfterRounding: candidatePrice,
            discountBeforeRounding: origDiscount,
            discountAfterRounding: adjDiscount,
            discountPctBeforeRounding: origDiscountPct,
            discountPctAfterRounding: newGross > 0 ? round2((adjDiscount / newGross) * 100) : 0,
            sumBeforeRounding: origSum,
            sumAfterRounding: targetLineSum,
            qtyAtRounding: qty,
          };
        }
      }
    }

    candidatePrice = round2(candidatePrice + (targetTotal - actualTotal) / qty);
  }
  return null;
}

export function recalculateRmkCheck({
  items = [],
  cashMode = false,
  mode = "sale",
  isAdmin = false,
  maxCashDiscountPct = 20,
  maxCardDiscountPct = 23,
  checkDiscount = null,
  certificates = [],
}) {
  const effectiveMaxPct = isAdmin ? 100 : (cashMode ? maxCashDiscountPct : maxCardDiscountPct);
  const overrides = mode === "sale" ? buildDiscountOverrides(items, cashMode, effectiveMaxPct, checkDiscount) : null;

  const lines = items.map((item, idx) => {
    const raw = computeLineRaw(item, cashMode, effectiveMaxPct, overrides ? overrides[idx] : null);
    return {
      uid: item.uid,
      productId: item.productId,
      code: item.code || "",
      article: item.article || "",
      name: item.name || "",
      unitName: item.unitName || "шт",
      noMarkup: Boolean(item.noMarkup),
      qty: raw.qty,
      price: raw.price,
      gross: raw.gross,
      discountPct: raw.discountPct,
      discountAmount: raw.discountAmount,
      sum: raw.sum,
      certAmount: 0,
      priceBeforeRounding: 0,
      priceAfterRounding: 0,
      discountBeforeRounding: 0,
      discountAfterRounding: 0,
      discountPctBeforeRounding: 0,
      discountPctAfterRounding: 0,
      sumBeforeRounding: 0,
      sumAfterRounding: 0,
      qtyAtRounding: 0,
    };
  });

  const rawTotal = round2(lines.reduce((acc, l) => acc + l.sum, 0));
  let roundingWarning = "";

  // Округление итога для продажи (1-в-1 с АС_ОкруглитьИтогИзменениемЦены)
  if (mode === "sale" && rawTotal > 0) {
    let targetTotal = rawTotal;
    if (cashMode) {
      targetTotal = roundCashTotal(rawTotal);
    } else {
      // Итог картой не может быть ниже округлённого итога наличными (АС_СогласоватьИтогКартой)
      const cashMaxPct = isAdmin ? 100 : maxCashDiscountPct;
      const cashOverrides = buildDiscountOverrides(items, true, cashMaxPct, checkDiscount);
      const projectedCashRaw = round2(
        items.reduce((acc, item, idx) => acc + computeLineRaw(item, true, cashMaxPct, cashOverrides ? cashOverrides[idx] : null).sum, 0),
      );
      const projectedCashRounded = roundCashTotal(projectedCashRaw);
      targetTotal = Math.max(rawTotal, projectedCashRounded);
    }

    if (targetTotal !== rawTotal) {
      let applied = false;
      for (const allowSum of [false, true]) {
        if (applied) break;
        for (const singleQtyOnly of [true, false]) {
          if (applied) break;
          for (const line of lines) {
            if (line.noMarkup || line.qty <= 0 || line.price <= 0) continue;
            if (singleQtyOnly && line.qty !== 1) continue;
            if (!singleQtyOnly && line.qty === 1) continue;
            const rounded = tryRoundLineForTarget(line, rawTotal, targetTotal, allowSum);
            if (rounded) {
              Object.assign(line, rounded);
              applied = true;
              break;
            }
          }
        }
      }
      if (!applied) {
        roundingWarning = "Итог чека не округлён: нет подходящей позиции (возможно, все товары без доп. наценки).";
      }
    }
  }

  const totalBeforeCerts = round2(lines.reduce((acc, l) => acc + l.sum, 0));
  const roundingDiff = round2(totalBeforeCerts - rawTotal);

  // Распределение подарочных сертификатов по строкам (1-в-1 с АС_ПодарочныеСертификатыКлиентСервер)
  const adjustedCertificates = (certificates || []).map((c) => ({ ...c, amount: Math.max(0, round2(Number(c.amount) || 0)) }));
  let totalCertsApplied = 0;

  if (mode === "sale" && totalBeforeCerts > 0 && adjustedCertificates.length > 0) {
    const requestedCerts = round2(adjustedCertificates.reduce((acc, c) => acc + c.amount, 0));
    const appliedCerts = Math.min(requestedCerts, totalBeforeCerts);
    totalCertsApplied = appliedCerts;

    if (appliedCerts < requestedCerts) {
      let remaining = appliedCerts;
      for (const c of adjustedCertificates) {
        const take = Math.min(c.amount, remaining);
        c.amount = round2(take);
        remaining = round2(remaining - take);
      }
    }

    if (appliedCerts > 0) {
      const candidates = lines.filter((l) => l.sum > 0);
      const totalBase = round2(candidates.reduce((acc, l) => acc + l.sum, 0));
      let distributed = 0;
      let maxIdx = -1;
      let maxSum = -1;
      candidates.forEach((line, i) => {
        const share = Math.min(line.sum, round2((appliedCerts * line.sum) / totalBase));
        line.certAmount = share;
        distributed = round2(distributed + share);
        if (line.sum > maxSum) {
          maxSum = line.sum;
          maxIdx = i;
        }
      });
      const certDiff = round2(appliedCerts - distributed);
      if (Math.abs(certDiff) >= 0.01 && maxIdx >= 0) {
        const target = candidates[maxIdx];
        const nextShare = Math.max(0, Math.min(target.sum, round2(target.certAmount + certDiff)));
        target.certAmount = nextShare;
      }
      for (const line of candidates) {
        line.sum = Math.max(0, round2(line.sum - line.certAmount));
      }
    }
  }

  const finalTotal = round2(lines.reduce((acc, l) => acc + l.sum, 0));
  const totalDiscount = round2(lines.reduce((acc, l) => acc + l.discountAmount, 0));

  return {
    lines,
    rawTotal,
    totalBeforeCerts,
    totalDiscount,
    totalCertsApplied,
    finalTotal,
    roundingDiff,
    roundingWarning,
    adjustedCertificates: adjustedCertificates.filter((c) => c.amount > 0),
    maxDiscountPct: effectiveMaxPct,
  };
}
