const OIL_STOP_WORDS = [
  "фильтр", "насос", "колпач", "промыв", "датчик", "поддон",
  "радиатор", "щуп", "крышк", "прокладк", "сальник", "шланг",
  "трубк", "кольц", "болт", "пробк",
];

const OIL_WORDS = new Set(["масло", "масла", "масел", "маслу", "маслом", "маслах", "маслами"]);

export const SAE_PRESETS = ["0W-20", "0W-30", "5W-30", "5W-40", "10W-40"];

const CYR_MAP = new Map([
  ["А", "A"], ["В", "B"], ["С", "C"], ["Е", "E"], ["Н", "H"], ["К", "K"],
  ["М", "M"], ["О", "O"], ["Р", "P"], ["Т", "T"], ["Х", "X"], ["У", "Y"],
]);

const KNOWN_PREFIXES = new Set([
  "SAE", "API", "ACEA", "ILSAC", "JASO", "VW", "VAG", "VOLKSWAGEN",
  "MB", "MERCEDES", "MERCEDES-BENZ", "MB-APPROVAL", "BMW", "RENAULT",
  "GM", "OPEL", "VAUXHALL", "OPEL-VAUXHALL", "FORD", "PSA", "PORSCHE", "FIAT", "IVECO", "VOLVO", "CHRYSLER",
  "MAN", "SCANIA", "CUMMINS", "MACK", "ALLISON", "DEXRON", "ATF",
  "LONGLIFE", "LL", "DEXOS", "RN",
]);

const HOT_GRADES = new Set(["8", "12", "16", "20", "30", "40", "50", "60"]);
const JASO_GRADES = new Set(["DH1", "DH2", "DL1", "MA", "MA1", "MA2", "MB", "FB", "FC", "FD"]);

export function emptyOilSpecs() {
  return {
    sae: "",
    api: "",
    acea: "",
    ilsac: "",
    jaso: "",
    oemApprovals: "",
    oemRecommendations: "",
  };
}

export function isOilCategoryName(name) {
  const text = String(name ?? "").trim().toLocaleLowerCase("ru-RU").replace(/ё/g, "е");
  if (!text) return false;
  if (OIL_STOP_WORDS.some((word) => text.includes(word))) return false;
  const words = text.replace(/[/,.;:()[\]"'\-+]+/g, " ").split(/\s+/).filter(Boolean);
  return words.some((word) => OIL_WORDS.has(word));
}

export function hasAnyOilSpecs(specs) {
  if (!specs || typeof specs !== "object") return false;
  return Boolean(
    String(specs.sae ?? "").trim()
    || String(specs.api ?? "").trim()
    || String(specs.acea ?? "").trim()
    || String(specs.ilsac ?? "").trim()
    || String(specs.jaso ?? "").trim()
    || String(specs.oemApprovals ?? "").trim()
    || String(specs.oemRecommendations ?? "").trim(),
  );
}

function normalizeChars(raw) {
  const upper = String(raw ?? "").trim().toUpperCase().replace(/Ё/g, "Е");
  if (!upper) return "";
  const hasSpecCyr = /[БГДЖЗИЙЛПФЦЧШЩЪЫЬЭЮЯ]/.test(upper);
  const hasLatOrDigit = /[A-Z0-9]/.test(upper);
  if (hasSpecCyr && !hasLatOrDigit) return upper;
  let out = "";
  for (const ch of upper) out += CYR_MAP.get(ch) ?? ch;
  return out;
}

function compactKey(value) {
  let out = String(value ?? "").trim().toLowerCase().replace(/[^0-9a-zа-яё.+]/g, "");
  if (out.endsWith(".00") && out.length > 3) out = out.slice(0, -3);
  return out;
}

function isWinterGrade(token) {
  return /^\d{1,2}W$/.test(token);
}

function isSaeViscosity(token) {
  const c = compactKey(token);
  const match = /^(\d{1,2})w(\d{1,2})$/.exec(c);
  return Boolean(match && HOT_GRADES.has(match[2]));
}

function formatSae(token) {
  const c = compactKey(token);
  const match = /^(\d{1,2})w(\d{1,2})$/.exec(c);
  return match ? `${match[1]}W-${match[2]}` : token;
}

function isApiGrade(token) {
  const c = compactKey(token).toUpperCase();
  if (/^[SC][A-Z]$/.test(c)) return true;
  return ["SNPLUS", "SN+", "CH4", "CI4", "CI4+", "CJ4", "CK4", "FA4", "CF4", "CG4"].includes(c);
}

function isAceaGrade(token) {
  const upper = String(token ?? "").trim().toUpperCase();
  const c = compactKey(token).toUpperCase();
  if (/^[ABCE]\d$/.test(c)) return true;
  if (["E11", "E8", "E9", "E7", "E6", "E4"].includes(c)) return true;
  if (/^A\d\/B\d$/.test(upper) || /^A\dB\d$/.test(c)) return true;
  return false;
}

function isIlsacGrade(token) {
  const c = compactKey(token).toUpperCase();
  return /^GF\d[A-Z]?$/.test(c);
}

function isJasoGrade(token) {
  return JASO_GRADES.has(compactKey(token).toUpperCase());
}

function formatAcea(token) {
  const c = compactKey(token).toUpperCase();
  if (/^A\dB\d$/.test(c)) return `${c.slice(0, 2)}/${c.slice(2)}`;
  return c;
}

function formatApi(token) {
  const c = compactKey(token).toUpperCase();
  if (c === "SNPLUS" || c === "SN+") return "SN Plus";
  if (/^(C[FGHIJK]|FA)4(\+?)$/.test(c)) return `${c.slice(0, 2)}-${c.slice(2)}`;
  return c;
}

function formatIlsac(token) {
  const c = compactKey(token).toUpperCase();
  return c.startsWith("GF") ? `GF-${c.slice(2)}` : c;
}

function formatJaso(token) {
  const c = compactKey(token).toUpperCase();
  if (/^D[HL]\d$/.test(c)) return `${c.slice(0, 2)}-${c.slice(2)}`;
  return c;
}

/**
 * Mirrors 1C АС_ИндексДопусковМаслаСервер.РазобратьСпецификации so the live chip bar
 * and table-row highlights match the exact server search semantics.
 * Returns [{ key, keys, label, raw, kind }].
 */
export function parseOilQueryTokens(input) {
  const text = String(input ?? "")
    .replace(/\r\n|\r|\n|,/g, ";")
    .replace(/\t/g, " ")
    .replace(/\s*\/\s*/g, "/")
    .trim();
  if (!text) return [];

  const result = [];
  const seenKeys = new Set();

  const pushToken = (key, keys, label, raw, kind) => {
    if (!key || seenKeys.has(key)) return;
    seenKeys.add(key);
    result.push({ key, keys: [...new Set([key, ...keys].filter(Boolean))], label, raw, kind });
  };

  const pushClass = (kind, value, explicitPrefix, raw) => {
    let c = compactKey(value);
    if (!c) return;
    if (kind === "sae") {
      const label = formatSae(value);
      pushToken(explicitPrefix ? `sae:${c}` : c, [c, `sae:${c}`], explicitPrefix ? `SAE ${label}` : label, raw, "sae");
      return;
    }
    if (kind === "api") {
      if (c === "sn+") c = "snplus";
      const label = `API ${formatApi(value)}`;
      pushToken(explicitPrefix ? `api:${c}` : c, [c, `api:${c}`], label, raw, "api");
      return;
    }
    if (kind === "acea") {
      if (/^a\db\d$/.test(c)) {
        const slashed = `${c.slice(0, 2)}/${c.slice(2)}`;
        pushToken(
          explicitPrefix ? `acea:${slashed}` : slashed,
          [slashed, c, `acea:${slashed}`, `acea:${c}`, c.slice(0, 2), c.slice(2)],
          `ACEA ${slashed.toUpperCase()}`,
          raw,
          "acea",
        );
        return;
      }
      pushToken(explicitPrefix ? `acea:${c}` : c, [c, `acea:${c}`], `ACEA ${formatAcea(value)}`, raw, "acea");
      return;
    }
    if (kind === "ilsac") {
      pushToken(explicitPrefix ? `ilsac:${c}` : c, [c, `ilsac:${c}`], `ILSAC ${formatIlsac(value)}`, raw, "ilsac");
      return;
    }
    if (kind === "jaso") {
      pushToken(explicitPrefix ? `jaso:${c}` : c, [c, `jaso:${c}`], `JASO ${formatJaso(value)}`, raw, "jaso");
    }
  };

  const pushOem = (brand, codeStr, raw) => {
    const parts = String(codeStr).split("/").filter(Boolean);
    for (const part of parts) {
      let code = compactKey(part);
      if (!code) continue;
      if (brand === "vw") {
        if (code.startsWith("vw") && code.length > 2) code = code.slice(2);
        pushToken(`vw${code}`, [`vw${code}`, code], `VW ${part.toUpperCase()}`, raw, "oem");
      } else if (brand === "mb") {
        if (code.startsWith("mb") && code.length > 2) code = code.slice(2);
        pushToken(`mb${code}`, [`mb${code}`, code], `MB ${part.toUpperCase()}`, raw, "oem");
      } else if (brand === "bmw") {
        code = code.replace(/longlife/g, "ll");
        if (code.startsWith("bmw") && code.length > 3) code = code.slice(3);
        if (!code.startsWith("ll") && /^\d/.test(code)) code = `ll${code}`;
        const nice = code.startsWith("ll") ? `LL-${code.slice(2).toUpperCase()}` : part.toUpperCase();
        pushToken(`bmw${code}`, [`bmw${code}`, code], `BMW ${nice}`, raw, "oem");
      } else if (brand === "renault") {
        if (code.startsWith("renault") && code.length > 7) code = code.slice(7);
        if (!code.startsWith("rn") && /^\d/.test(code)) code = `rn${code}`;
        pushToken(code, [code, `renault${code}`], code.toUpperCase(), raw, "oem");
      } else if (brand === "gm") {
        if (code.startsWith("gm") && code.length > 2) code = code.slice(2);
        if (code.startsWith("dexos")) {
          const extra = code.startsWith("dexos1gen") ? ["dexos1", "gmdexos1"] : [];
          pushToken(code, [code, `gm${code}`, ...extra], `GM ${part}`, raw, "oem");
        } else {
          pushToken(`gm${code}`, [`gm${code}`, code], `GM ${part.toUpperCase()}`, raw, "oem");
        }
      } else if (brand === "ford") {
        if (code.startsWith("ford") && code.length > 4) code = code.slice(4);
        const extra = code.startsWith("wssm2c") && code.length > 6 ? [code.slice(3), code.slice(6)] : [];
        pushToken(code, [code, `ford${code}`, ...extra], `Ford ${part.toUpperCase()}`, raw, "oem");
      } else if (brand === "psa") {
        if (code.startsWith("psa") && code.length > 3) code = code.slice(3);
        pushToken(`psa${code}`, [`psa${code}`, code], `PSA ${part.toUpperCase()}`, raw, "oem");
      } else if (brand) {
        const prettyBrand = brand.length <= 3 ? brand.toUpperCase() : brand[0].toUpperCase() + brand.slice(1);
        pushToken(`${brand}${code}`, [`${brand}${code}`, code], `${prettyBrand} ${part.toUpperCase()}`, raw, "oem");
      } else {
        pushToken(code, [code], part.toUpperCase(), raw, "oem");
      }
    }
  };

  for (const segment of text.split(";")) {
    const rawTokens = segment.trim().split(/\s+/).filter(Boolean);
    const tokens = [];
    for (const rawTok of rawTokens) {
      let norm = normalizeChars(rawTok).replace(/^[()[\]":]+|[()[\]":.]+$/g, "");
      if (norm) tokens.push({ norm, orig: rawTok.replace(/^[()[\]":]+|[()[\]":.]+$/g, "") });
    }
    let i = 0;
    while (i < tokens.length) {
      const t = tokens[i].norm;
      const n1 = tokens[i + 1]?.norm ?? "";
      const n2 = tokens[i + 2]?.norm ?? "";
      const joinOrig = (count) => tokens.slice(i, i + count).map((item) => item.orig).join(" ");

      if (t === "SAE" && n1) {
        if (isSaeViscosity(n1)) { pushClass("sae", n1, true, joinOrig(2)); i += 2; continue; }
        if (isWinterGrade(n1) && HOT_GRADES.has(n2)) { pushClass("sae", `${n1}-${n2}`, true, joinOrig(3)); i += 3; continue; }
      }
      if (isWinterGrade(t) && HOT_GRADES.has(n1)) { pushClass("sae", `${t}-${n1}`, false, joinOrig(2)); i += 2; continue; }
      if (isSaeViscosity(t)) { pushClass("sae", t, false, joinOrig(1)); i += 1; continue; }

      if (t === "API" && n1) {
        if (n1 === "SN" && n2 === "PLUS") { pushClass("api", "SNPLUS", true, joinOrig(3)); i += 3; continue; }
        if (n1.includes("/") && n1.split("/").every((p) => p && isApiGrade(p))) {
          for (const p of n1.split("/")) pushClass("api", p, true, joinOrig(2));
          i += 2; continue;
        }
        if (isApiGrade(n1)) { pushClass("api", n1, true, joinOrig(2)); i += 2; continue; }
      }
      if (t === "SN" && n1 === "PLUS") { pushClass("api", "SNPLUS", false, joinOrig(2)); i += 2; continue; }
      if (t === "ACEA" && n1 && isAceaGrade(n1)) { pushClass("acea", n1, true, joinOrig(2)); i += 2; continue; }

      if (t === "ILSAC" && n1) {
        if (isIlsacGrade(n1)) { pushClass("ilsac", n1, true, joinOrig(2)); i += 2; continue; }
        if (n1 === "GF" && n2 && isIlsacGrade(`GF-${n2}`)) { pushClass("ilsac", `GF-${n2}`, true, joinOrig(3)); i += 3; continue; }
      }
      if (t === "GF" && n1 && isIlsacGrade(`GF-${n1}`)) { pushClass("ilsac", `GF-${n1}`, false, joinOrig(2)); i += 2; continue; }
      if (t === "JASO" && n1 && isJasoGrade(n1)) { pushClass("jaso", n1, true, joinOrig(2)); i += 2; continue; }

      if ((t === "VW" || t === "VAG" || t === "VOLKSWAGEN") && n1 && !KNOWN_PREFIXES.has(n1)) {
        if (n1 === "TL" && /\d/.test(n2)) { pushOem("vw", `TL${n2}`, joinOrig(3)); i += 3; continue; }
        if (/^\d{3}$/.test(n1) && /^\d{2}$/.test(n2)) { pushOem("vw", `${n1}.${n2}`, joinOrig(3)); i += 3; continue; }
        if (/\d/.test(n1)) { pushOem("vw", n1, joinOrig(2)); i += 2; continue; }
      }
      if ((t === "MB" || t === "MERCEDES" || t === "MERCEDES-BENZ" || t === "MB-APPROVAL") && n1) {
        if ((n1 === "APPROVAL" || n1 === "BENZ") && /\d/.test(n2)) { pushOem("mb", n2, joinOrig(3)); i += 3; continue; }
        if (/\d/.test(n1)) { pushOem("mb", n1, joinOrig(2)); i += 2; continue; }
      }
      if (t === "BMW" && n1) {
        if ((n1 === "LONGLIFE" || n1 === "LL") && /\d/.test(n2)) { pushOem("bmw", `LL${n2}`, joinOrig(3)); i += 3; continue; }
        if (/\d/.test(n1)) { pushOem("bmw", n1, joinOrig(2)); i += 2; continue; }
      }
      if ((t === "LONGLIFE" || t === "LL") && /\d/.test(n1)) {
        const key = `ll${compactKey(n1)}`;
        pushToken(key, [key, `bmw${key}`], `LL-${n1}`, joinOrig(2), "oem");
        i += 2; continue;
      }
      if ((t.startsWith("LONGLIFE") && /\d/.test(t)) || /^LL-?\d/.test(t)) {
        const key = compactKey(t).replace(/longlife/g, "ll");
        pushToken(key, [key, `bmw${key}`], `LL-${key.slice(2).toUpperCase()}`, joinOrig(1), "oem");
        i += 1; continue;
      }
      if (t === "RENAULT" && n1) {
        if (n1 === "RN" && /\d/.test(n2)) { pushOem("renault", `RN${n2}`, joinOrig(3)); i += 3; continue; }
        if (/\d/.test(n1)) { pushOem("renault", n1, joinOrig(2)); i += 2; continue; }
      }
      if (t === "RN" && /\d/.test(n1)) { pushOem("renault", `RN${n1}`, joinOrig(2)); i += 2; continue; }
      if (t.startsWith("RN") && /\d/.test(t)) { pushOem("renault", t, joinOrig(1)); i += 1; continue; }

      if ((t === "GM" || t === "OPEL" || t === "VAUXHALL" || t === "OPEL-VAUXHALL") && n1) {
        if (n1 === "DEXOS" && n2) {
          let code = `DEXOS${n2}`; let step = 3;
          const n3 = tokens[i + 3]?.norm ?? "";
          const n4 = tokens[i + 4]?.norm ?? "";
          if (n3 === "GEN2" || n3 === "GEN3") { code += n3; step = 4; }
          else if (n3 === "GEN" && /^\d+$/.test(n4)) { code += `GEN${n4}`; step = 5; }
          pushOem("gm", code, joinOrig(step)); i += step; continue;
        }
        if (n1.startsWith("DEXOS")) {
          let code = n1; let step = 2;
          const n3 = tokens[i + 3]?.norm ?? "";
          if (n2 === "GEN2" || n2 === "GEN3") { code += n2; step = 3; }
          else if (n2 === "GEN" && /^\d+$/.test(n3)) { code += `GEN${n3}`; step = 4; }
          pushOem("gm", code, joinOrig(step)); i += step; continue;
        }
        if (/\d/.test(n1)) { pushOem("gm", n1, joinOrig(2)); i += 2; continue; }
      }
      if (t === "DEXOS" && n1) {
        let code = `DEXOS${n1}`; let step = 2;
        const n3 = tokens[i + 3]?.norm ?? "";
        if (n2 === "GEN2" || n2 === "GEN3") { code += n2; step = 3; }
        else if (n2 === "GEN" && /^\d+$/.test(n3)) { code += `GEN${n3}`; step = 4; }
        pushOem("gm", code, joinOrig(step)); i += step; continue;
      }
      if (t.startsWith("DEXOS") && t.length >= 6) {
        let code = t; let step = 1;
        if (n1 === "GEN2" || n1 === "GEN3") { code += n1; step = 2; }
        else if (n1 === "GEN" && /^\d+$/.test(n2)) { code += `GEN${n2}`; step = 3; }
        pushOem("gm", code, joinOrig(step)); i += step; continue;
      }

      if (t === "FORD" && n1) {
        if (n1 === "WSS" && /\d/.test(n2)) { pushOem("ford", `WSS${n2}`, joinOrig(3)); i += 3; continue; }
        if (/\d/.test(n1)) { pushOem("ford", n1, joinOrig(2)); i += 2; continue; }
      }
      if (t.startsWith("WSS-M2C") || t.startsWith("WSSM2C")) { pushOem("ford", t, joinOrig(1)); i += 1; continue; }
      if (t === "PSA" && n1) {
        if (n1 === "B71" && /\d/.test(n2)) { pushOem("psa", `B71${n2}`, joinOrig(3)); i += 3; continue; }
        if (/\d/.test(n1)) { pushOem("psa", n1, joinOrig(2)); i += 2; continue; }
      }
      if (t === "B71" && /\d/.test(n1)) { pushOem("psa", `B71${n1}`, joinOrig(2)); i += 2; continue; }
      if (["PORSCHE", "FIAT", "IVECO", "VOLVO", "CHRYSLER", "MAN"].includes(t) && /\d/.test(n1)) {
        if (t === "VOLVO" && n1 === "VCC" && /\d/.test(n2)) { pushOem("volvo", `VCC${n2}`, joinOrig(3)); i += 3; continue; }
        if (t === "IVECO" && n2 && !KNOWN_PREFIXES.has(n2) && /^[A-Z0-9-]+$/.test(n2) && /\d/.test(n2)) {
          pushOem("iveco", `${n1}-${n2}`, joinOrig(3)); i += 3; continue;
        }
        pushOem(t.toLowerCase(), n1, joinOrig(2)); i += 2; continue;
      }
      if ((t === "DEXRON" || t === "ATF") && n1 && !KNOWN_PREFIXES.has(n1)) {
        pushOem(t.toLowerCase(), n1, joinOrig(2)); i += 2; continue;
      }

      if (isAceaGrade(t)) { pushClass("acea", t, false, joinOrig(1)); i += 1; continue; }
      if (isIlsacGrade(t)) { pushClass("ilsac", t, false, joinOrig(1)); i += 1; continue; }
      if (isJasoGrade(t)) { pushClass("jaso", t, false, joinOrig(1)); i += 1; continue; }
      if (t.includes("/") && t.split("/").every((p) => p && isApiGrade(p))) {
        for (const p of t.split("/")) pushClass("api", p, false, joinOrig(1));
        i += 1; continue;
      }
      if (isApiGrade(t)) { pushClass("api", t, false, joinOrig(1)); i += 1; continue; }

      pushOem("", t, joinOrig(1));
      i += 1;
    }
  }
  return result;
}

export function splitOilItems(raw) {
  return String(raw ?? "")
    .split(/[,;\n\r]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function tokenMatchesSet(rawValue, prefix, matchedKeys) {
  if (!matchedKeys || matchedKeys.size === 0) return false;
  const parsed = parseOilQueryTokens(prefix ? `${prefix} ${rawValue}` : rawValue);
  return parsed.some((item) => item.keys.some((k) => matchedKeys.has(k)));
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function checkIconSvg() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("width", "11");
  svg.setAttribute("height", "11");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.9");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "M2.2 6.3 4.8 8.9 9.8 3.3");
  svg.append(path);
  return svg;
}

function extractScaleCodes(raw, kind) {
  const tokens = parseOilQueryTokens(kind ? `${kind.toUpperCase()} ${raw}` : raw);
  const codes = new Set();
  for (const t of tokens) {
    if (t.kind === "api" || t.kind === "ilsac") {
      const bare = t.key.replace(/^(?:api|ilsac):/, "");
      if (bare) codes.add(bare);
    }
  }
  return [...codes];
}

const API_S_STAGES = [
  { code: "sa", label: "API SA", year: "", zone: "danger" },
  { code: "sb", label: "SB", year: "1930", zone: "danger" },
  { code: "sc", label: "SC", year: "1951", zone: "danger" },
  { code: "sd", label: "SD", year: "1967", zone: "danger" },
  { code: "se", label: "SE", year: "1971", zone: "danger" },
  { code: "sf", label: "SF", year: "1979", zone: "obsolete" },
  { code: "sg", label: "SG", year: "1988", zone: "obsolete" },
  { code: "sh", label: "SH", year: "1993", zone: "obsolete" },
  { code: "sj", label: "SJ", year: "1996", zone: "active" },
  { code: "sl", label: "SL", year: "2001", zone: "active" },
  { code: "sm", label: "SM", year: "2004", zone: "active" },
  { code: "sn", label: "SN", year: "2010", zone: "active" },
  { code: "snplus", lines: ["SN", "PLUS"], year: "2018", zone: "active" },
  { code: "sp", label: "SP", year: "2020", zone: "active" },
  { code: "sq", label: "SQ", year: "2025", zone: "active" },
];

const ILSAC_STAGES = [
  { codes: ["gf1"], label: "GF-1", zone: "obsolete", start: 8, span: 1 },
  { codes: ["gf2"], label: "GF-2", zone: "obsolete", start: 9, span: 1 },
  { codes: ["gf3"], label: "GF-3", zone: "obsolete", start: 10, span: 1 },
  { codes: ["gf4"], label: "GF-4", zone: "obsolete", start: 11, span: 1 },
  { codes: ["gf5"], label: "GF-5", zone: "active", start: 12, span: 2 },
  { codes: ["gf6a", "gf6b", "gf6"], lines: ["GF-6A", "GF-6B"], zone: "active", start: 14, span: 1 },
  { codes: ["gf7a", "gf7b", "gf7"], lines: ["GF-7A", "GF-7B"], zone: "active", start: 15, span: 1 },
];

const API_C_STAGES = [
  { code: "cf", label: "CF", zone: "obsolete" },
  { code: "cf4", label: "CF-4", zone: "obsolete" },
  { code: "cg4", label: "CG-4", zone: "obsolete" },
  { code: "ch4", label: "CH-4", zone: "active" },
  { code: "ci4", label: "CI-4", zone: "active" },
  { code: "cj4", label: "CJ-4", zone: "active" },
  { code: "ck4", label: "CK-4", zone: "active" },
  { code: "fa4", label: "FA-4", zone: "active" },
];

function appendStageLabel(cell, stage) {
  if (Array.isArray(stage.lines) && stage.lines.length) {
    for (const line of stage.lines) {
      cell.append(el("span", line, "oil-scale-cell__line"));
    }
  } else {
    cell.textContent = stage.label ?? "";
  }
}

let scaleTooltipInstalled = false;

export function installOilScaleTooltip() {
  if (scaleTooltipInstalled || typeof document === "undefined") return;
  scaleTooltipInstalled = true;

  let popover = null;
  let activeTrigger = null;
  let showTimer = null;
  let hideTimer = null;

  const ensurePopover = () => {
    if (popover && popover.isConnected) return popover;
    popover = el("div", undefined, "oil-scale-popover");
    popover.setAttribute("role", "tooltip");
    popover.hidden = true;

    const head = el("div", undefined, "oil-scale-popover__head");
    head.append(
      el("strong", "Шкала классов API и ILSAC", "oil-scale-popover__title"),
      el("span", "Классы правее перекрывают требования более ранних", "oil-scale-popover__note"),
    );

    const chartScroll = el("div", undefined, "oil-scale-chart-scroll");
    const chart = el("div", undefined, "oil-scale-chart");

    // Row 1: Year ticks aligned to the left boundary where each class was introduced
    const yearsRow = el("div", undefined, "oil-scale-years");
    for (let idx = 0; idx < API_S_STAGES.length; idx += 1) {
      const stage = API_S_STAGES[idx];
      const cell = el("span", undefined, "oil-scale-year");
      cell.style.gridColumn = String(idx + 1);
      if (stage.year) {
        cell.classList.add("has-tick");
        cell.append(el("span", stage.year, "oil-scale-year__text"));
      }
      yearsRow.append(cell);
    }

    // Row 2: API S classes (15 weighted columns)
    const apiRow = el("div", undefined, "oil-scale-bar");
    for (let idx = 0; idx < API_S_STAGES.length; idx += 1) {
      const stage = API_S_STAGES[idx];
      const cell = el("span", undefined, `oil-scale-cell oil-scale-cell--${stage.zone}`);
      if (idx === API_S_STAGES.length - 1) cell.classList.add("oil-scale-cell--arrow-top");
      appendStageLabel(cell, stage);
      cell.dataset.scaleCode = stage.code;
      cell.style.gridColumn = String(idx + 1);
      apiRow.append(cell);
    }

    // Row 3: Status strip directly beneath API S (5 danger + 3 obsolete + 7 active = 15)
    const statusRow = el("div", undefined, "oil-scale-statuses");
    const sDanger = el("span", "Устаревшие. Могут навредить новым двигателям", "oil-scale-status oil-scale-status--danger");
    sDanger.style.gridColumn = "1 / span 5";
    const sObs = el("span", "Устаревшие", "oil-scale-status oil-scale-status--obsolete");
    sObs.style.gridColumn = "6 / span 3";
    const sAct = el("span", "Действующие", "oil-scale-status oil-scale-status--active");
    sAct.style.gridColumn = "9 / span 7";
    statusRow.append(sDanger, sObs, sAct);

    // Row 4: Aligned ILSAC strip (GF-1..GF-7A/7B under SH..SQ)
    const ilsacRow = el("div", undefined, "oil-scale-ilsac");
    const ilsacLabel = el("span", "ILSAC", "oil-scale-ilsac__label");
    ilsacLabel.style.gridColumn = "1 / span 7";
    ilsacRow.append(ilsacLabel);
    for (let idx = 0; idx < ILSAC_STAGES.length; idx += 1) {
      const stage = ILSAC_STAGES[idx];
      const cell = el("span", undefined, `oil-scale-cell oil-scale-cell--${stage.zone} oil-scale-cell--ilsac`);
      if (idx === ILSAC_STAGES.length - 1) cell.classList.add("oil-scale-cell--arrow-bottom");
      appendStageLabel(cell, stage);
      cell.dataset.scaleCodes = stage.codes.join(",");
      cell.style.gridColumn = `${stage.start} / span ${stage.span}`;
      ilsacRow.append(cell);
    }

    chart.append(yearsRow, apiRow, statusRow, ilsacRow);
    chartScroll.append(chart);

    // Optional diesel API C row (shown when hovering diesel C-class)
    const dieselWrap = el("div", undefined, "oil-scale-diesel");
    dieselWrap.hidden = true;
    dieselWrap.append(el("span", "API C (дизель)", "oil-scale-diesel__label"));
    const dieselBar = el("div", undefined, "oil-scale-diesel__bar");
    for (const stage of API_C_STAGES) {
      const cell = el("span", stage.label, `oil-scale-cell oil-scale-cell--${stage.zone}`);
      cell.dataset.scaleCode = stage.code;
      dieselBar.append(cell);
    }
    dieselWrap.append(dieselBar);

    popover.append(head, chartScroll, dieselWrap);
    popover.addEventListener("pointerenter", () => clearTimeout(hideTimer));
    popover.addEventListener("pointerleave", () => scheduleHide());
    document.body.append(popover);
    return popover;
  };

  const positionPopover = (trigger) => {
    if (!popover || popover.hidden || !trigger?.isConnected) return;
    const rect = trigger.getBoundingClientRect();
    const pad = 10;
    const popRect = popover.getBoundingClientRect();
    let left = rect.left - 12;
    left = Math.max(pad, Math.min(left, window.innerWidth - popRect.width - pad));
    let top = rect.bottom + 8;
    if (top + popRect.height > window.innerHeight - pad && rect.top - popRect.height - 8 >= pad) {
      top = rect.top - popRect.height - 8;
    } else {
      top = Math.max(pad, Math.min(top, window.innerHeight - popRect.height - pad));
    }
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  };

  const showFor = (trigger) => {
    clearTimeout(hideTimer);
    const rawCodes = String(trigger.dataset.oilScale ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!rawCodes.length) return;
    const codeSet = new Set(rawCodes);
    const node = ensurePopover();
    activeTrigger = trigger;

    for (const cell of node.querySelectorAll("[data-scale-code]")) {
      cell.classList.toggle("is-current", codeSet.has(cell.dataset.scaleCode));
    }
    for (const cell of node.querySelectorAll("[data-scale-codes]")) {
      const list = cell.dataset.scaleCodes.split(",");
      cell.classList.toggle("is-current", list.some((c) => codeSet.has(c)));
    }
    const dieselWrap = node.querySelector(".oil-scale-diesel");
    const hasDiesel = API_C_STAGES.some((s) => codeSet.has(s.code));
    if (dieselWrap) dieselWrap.hidden = !hasDiesel;

    node.hidden = false;
    positionPopover(trigger);
  };

  const hideNow = () => {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    activeTrigger = null;
    if (popover) popover.hidden = true;
  };

  const scheduleHide = () => {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hideNow, 120);
  };

  document.addEventListener("pointerover", (event) => {
    const trigger = event.target?.closest?.("[data-oil-scale]");
    if (!trigger) return;
    clearTimeout(hideTimer);
    if (trigger === activeTrigger && popover && !popover.hidden) return;
    clearTimeout(showTimer);
    showTimer = setTimeout(() => showFor(trigger), 90);
  });

  document.addEventListener("pointerout", (event) => {
    const trigger = event.target?.closest?.("[data-oil-scale]");
    if (!trigger) return;
    if (event.relatedTarget && (trigger.contains(event.relatedTarget) || popover?.contains(event.relatedTarget))) return;
    scheduleHide();
  });

  document.addEventListener("focusin", (event) => {
    const trigger = event.target?.closest?.("[data-oil-scale]");
    if (trigger) showFor(trigger);
  });

  document.addEventListener("focusout", (event) => {
    const trigger = event.target?.closest?.("[data-oil-scale]");
    if (trigger) scheduleHide();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && popover && !popover.hidden) hideNow();
  });

  document.addEventListener("pointerdown", (event) => {
    if (popover && !popover.hidden && !popover.contains(event.target)) hideNow();
  });

  window.addEventListener("scroll", () => {
    if (popover && !popover.hidden && activeTrigger) positionPopover(activeTrigger);
  }, { passive: true });
}

if (typeof document !== "undefined") {
  installOilScaleTooltip();
}

/**
 * Compact inline badges shown below an oil product's name in the nomenclature list
 * during Oil Approvals search mode. Zero middle dots, instant visual hierarchy.
 */
export function buildOilSpecRowBadges(specs, matchedKeys = null) {
  if (!hasAnyOilSpecs(specs)) return null;
  const wrap = el("div", undefined, "oil-row-badges");

  if (specs.sae) {
    const badge = el("span", specs.sae, "oil-badge oil-badge--sae");
    if (tokenMatchesSet(specs.sae, "SAE", matchedKeys)) badge.classList.add("is-matched");
    wrap.append(badge);
  }
  for (const [label, value, kind] of [
    ["API", specs.api, "api"],
    ["ACEA", specs.acea, "acea"],
    ["ILSAC", specs.ilsac, "ilsac"],
    ["JASO", specs.jaso, "jaso"],
  ]) {
    if (!value) continue;
    const badge = el("span", `${label} ${value}`, "oil-badge oil-badge--std");
    if (tokenMatchesSet(value, label, matchedKeys)) badge.classList.add("is-matched");
    if (kind === "api" || kind === "ilsac") {
      const codes = extractScaleCodes(value, kind);
      if (codes.length) {
        badge.dataset.oilScale = codes.join(",");
        badge.classList.add("oil-badge--has-scale");
      }
    }
    wrap.append(badge);
  }

  const approved = splitOilItems(specs.oemApprovals);
  for (const item of approved) {
    const badge = el("span", undefined, "oil-badge oil-badge--approved");
    badge.title = "Официальный допуск автопроизводителя (Approved)";
    badge.append(checkIconSvg(), el("span", item));
    if (tokenMatchesSet(item, "", matchedKeys)) badge.classList.add("is-matched");
    wrap.append(badge);
  }

  const meets = splitOilItems(specs.oemRecommendations);
  for (const item of meets) {
    const badge = el("span", item, "oil-badge oil-badge--meets");
    badge.title = "Соответствие / рекомендация производителя масла (Meets / Recommended)";
    if (tokenMatchesSet(item, "", matchedKeys)) badge.classList.add("is-matched");
    wrap.append(badge);
  }

  return wrap;
}

/**
 * Structured oil specs read-only section inside Product Card.
 */
export function renderOilSpecsSection(card, { canEdit = false, onEdit = null } = {}) {
  const specs = card.oilSpecs ?? emptyOilSpecs();
  const filled = hasAnyOilSpecs(specs);
  const node = el("section", undefined, "product-card-section oil-card-section");

  const head = el("div", undefined, "oil-card-section__head");
  head.append(el("h3", "Классификации и допуски масла"));
  if (canEdit && typeof onEdit === "function") {
    const editBtn = el("button", filled ? "Изменить допуски" : "Заполнить допуски", "product-card-link oil-card-section__edit");
    editBtn.type = "button";
    editBtn.addEventListener("click", (event) => onEdit(event.currentTarget));
    head.append(editBtn);
  }
  node.append(head);

  if (!filled) {
    const empty = el("p", "Допуски ещё не указаны. Заполните вязкость SAE, классы API/ACEA и допуски OEM, чтобы масло находилось в поиске по допускам.", "product-card-muted oil-card-empty");
    node.append(empty);
    return node;
  }

  if (specs.sae) {
    const saeRow = el("div", undefined, "oil-card-sae");
    saeRow.append(
      el("span", "Вязкость SAE", "oil-card-sae__label"),
      el("span", specs.sae, "oil-badge oil-badge--sae oil-badge--lg"),
    );
    node.append(saeRow);
  }

  const standards = [
    ["API", specs.api, "api"],
    ["ACEA", specs.acea, "acea"],
    ["ILSAC", specs.ilsac, "ilsac"],
    ["JASO", specs.jaso, "jaso"],
  ].filter(([, val]) => Boolean(val));

  if (standards.length) {
    const grid = el("dl", undefined, "oil-card-standards");
    for (const [label, value, kind] of standards) {
      const item = el("div", undefined, "oil-card-standards__item");
      const dd = el("dd", value);
      if (kind === "api" || kind === "ilsac") {
        const codes = extractScaleCodes(value, kind);
        if (codes.length) {
          dd.dataset.oilScale = codes.join(",");
          dd.classList.add("oil-card-standards__has-scale");
        }
      }
      item.append(el("dt", label), dd);
      grid.append(item);
    }
    node.append(grid);
  }

  const approved = splitOilItems(specs.oemApprovals);
  if (approved.length) {
    const group = el("div", undefined, "oil-card-oem-group");
    group.append(el("p", "Официальные допуски OEM (Approved)", "oil-card-oem-group__title"));
    const list = el("div", undefined, "oil-card-oem-pills");
    for (const item of approved) {
      const pill = el("span", undefined, "oil-badge oil-badge--approved");
      pill.append(checkIconSvg(), el("span", item));
      list.append(pill);
    }
    group.append(list);
    node.append(group);
  }

  const meets = splitOilItems(specs.oemRecommendations);
  if (meets.length) {
    const group = el("div", undefined, "oil-card-oem-group");
    group.append(el("p", "Соответствия и рекомендации (Meets / Recommended)", "oil-card-oem-group__title"));
    const list = el("div", undefined, "oil-card-oem-pills");
    for (const item of meets) {
      list.append(el("span", item, "oil-badge oil-badge--meets"));
    }
    group.append(list);
    node.append(group);
  }

  return node;
}

/**
 * Reusable structured editor for oil specs (used in Product Card Edit & Create Product Dialog).
 */
export function createOilSpecsEditor(initialSpecs, { idPrefix = "oil-specs" } = {}) {
  const initial = { ...emptyOilSpecs(), ...(initialSpecs ?? {}) };
  const section = el("section", undefined, "oil-specs-editor");

  const header = el("div", undefined, "oil-specs-editor__head");
  header.append(
    el("h3", "Классификации и допуски масла", "oil-specs-editor__title"),
    el("p", "Указывайте допуски через запятую — поиск понимает пробелы, запятые и точку с запятой.", "product-card-muted oil-specs-editor__hint"),
  );

  // SAE field + 1-tap presets
  const saeField = el("div", undefined, "product-card-edit-field oil-specs-editor__sae");
  const saeLabel = el("label", "Вязкость SAE", "product-card-edit-label");
  saeLabel.htmlFor = `${idPrefix}-sae`;
  const saeRow = el("div", undefined, "oil-specs-sae-row");
  const saeInput = el("input");
  saeInput.id = `${idPrefix}-sae`;
  saeInput.type = "text";
  saeInput.maxLength = 50;
  saeInput.value = initial.sae;
  saeInput.placeholder = "Например: 5W-30";
  saeInput.autocomplete = "off";

  const presetWrap = el("div", undefined, "oil-specs-sae-presets");
  const presetButtons = [];
  const syncPresets = () => {
    const current = compactKey(saeInput.value);
    for (const btn of presetButtons) {
      btn.setAttribute("aria-pressed", String(compactKey(btn.dataset.sae) === current));
    }
  };
  for (const grade of SAE_PRESETS) {
    const presetBtn = el("button", grade, "oil-preset-chip");
    presetBtn.type = "button";
    presetBtn.dataset.sae = grade;
    presetBtn.addEventListener("click", () => {
      saeInput.value = grade;
      syncPresets();
      saeInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    presetButtons.push(presetBtn);
    presetWrap.append(presetBtn);
  }
  saeInput.addEventListener("input", syncPresets);
  syncPresets();
  saeRow.append(saeInput, presetWrap);
  saeField.append(saeLabel, saeRow);

  // 2x2 international standards grid
  const stdGrid = el("div", undefined, "oil-specs-grid");
  const makeInput = (key, labelText, maxLength, placeholder) => {
    const wrap = el("div", undefined, "product-card-edit-field");
    const lbl = el("label", labelText, "product-card-edit-label");
    lbl.htmlFor = `${idPrefix}-${key}`;
    const inp = el("input");
    inp.id = `${idPrefix}-${key}`;
    inp.type = "text";
    inp.maxLength = maxLength;
    inp.value = initial[key];
    inp.placeholder = placeholder;
    inp.autocomplete = "off";
    wrap.append(lbl, inp);
    return { wrap, inp };
  };

  const apiField = makeInput("api", "API", 200, "SP, SN Plus, CF");
  const aceaField = makeInput("acea", "ACEA", 200, "A3/B4, C3");
  const ilsacField = makeInput("ilsac", "ILSAC", 150, "GF-6A, GF-5");
  const jasoField = makeInput("jaso", "JASO", 150, "MA2, DL-1, DH-2");
  stdGrid.append(apiField.wrap, aceaField.wrap, ilsacField.wrap, jasoField.wrap);

  // OEM Approved & Meets/Recommended
  const makeTextarea = (fieldKey, idSuffix, labelText, placeholder) => {
    const wrap = el("div", undefined, "product-card-edit-field");
    const lbl = el("label", labelText, "product-card-edit-label");
    lbl.htmlFor = `${idPrefix}-${idSuffix}`;
    const area = el("textarea");
    area.id = `${idPrefix}-${idSuffix}`;
    area.rows = 2;
    area.maxLength = 1000;
    area.value = String(initial[fieldKey] ?? "");
    area.placeholder = placeholder;
    wrap.append(lbl, area);
    return { wrap, area };
  };

  const oemApprovedField = makeTextarea(
    "oemApprovals",
    "oem-approved",
    "Официальные допуски OEM (Approved)",
    "VW 504.00/507.00, MB 229.51, BMW Longlife-04",
  );
  const oemMeetsField = makeTextarea(
    "oemRecommendations",
    "oem-meets",
    "Соответствия и рекомендации OEM (Meets / Recommended)",
    "GM dexos2, Renault RN0700/RN0710",
  );

  section.append(header, saeField, stdGrid, oemApprovedField.wrap, oemMeetsField.wrap);

  const getValue = () => ({
    sae: saeInput.value.trim(),
    api: apiField.inp.value.trim(),
    acea: aceaField.inp.value.trim(),
    ilsac: ilsacField.inp.value.trim(),
    jaso: jasoField.inp.value.trim(),
    oemApprovals: oemApprovedField.area.value.replace(/\r\n|\r|\n/g, ", ").trim(),
    oemRecommendations: oemMeetsField.area.value.replace(/\r\n|\r|\n/g, ", ").trim(),
  });

  const isDirty = () => {
    const current = getValue();
    return Object.keys(initial).some((key) => current[key] !== String(initial[key] ?? "").trim());
  };

  return {
    element: section,
    getValue,
    isDirty,
    hasAny: () => hasAnyOilSpecs(getValue()),
    setVisible(visible) {
      section.hidden = !visible;
    },
    isVisible() {
      return !section.hidden;
    },
    focusSae() {
      saeInput.focus();
    },
  };
}
