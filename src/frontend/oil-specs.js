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
  if (/^GL[1-5]\+?$/.test(c)) return c === "GL4+" || !c.endsWith("+");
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

function isJasoGrade(token, allowFa = false) {
  const c = compactKey(token).toUpperCase();
  if (allowFa && c === "FA") return true;
  return JASO_GRADES.has(c);
}

function formatAcea(token) {
  const c = compactKey(token).toUpperCase();
  if (/^A\dB\d$/.test(c)) return `${c.slice(0, 2)}/${c.slice(2)}`;
  if (/^A\d\/B\d$/.test(String(token ?? "").trim().toUpperCase())) return String(token).trim().toUpperCase();
  return c;
}

function formatApi(token) {
  const c = compactKey(token).toUpperCase();
  if (c === "SNPLUS" || c === "SN+") return "SN Plus";
  if (/^(C[FGHIJK]|FA)4(\+?)$/.test(c)) return `${c.slice(0, 2)}-${c.slice(2)}`;
  if (/^GL[1-5]\+?$/.test(c)) return `GL-${c.slice(2)}`;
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

const API_S_CHAIN = ["sa", "sb", "sc", "sd", "se", "sf", "sg", "sh", "sj", "sl", "sm", "sn", "snplus", "sp", "sq"];
const API_C_CHAIN = ["ca", "cb", "cc", "cd", "ce", "cf", "cf4", "cg4", "ch4", "ci4", "ci4+", "cj4", "ck4"];
const API_GL_CHAIN = ["gl1", "gl2", "gl3", "gl4", "gl4+", "gl5"];
const ACEA_CHAINS = [
  ["a1/b1", "a5/b5", "a7/b7"],
  ["a3/b3", "a3/b4"],
  ["a1", "a5", "a7"],
  ["b1", "b5", "b7"],
  ["b3", "b4"],
  ["c5", "c6"],
  ["e6", "e8"],
  ["e9", "e11"],
];
const JASO_CHAINS = [
  ["fa", "fb", "fc", "fd"],
  ["ma1", "ma2"],
  ["dh1", "dh2"],
];
const OEM_CHAINS = [
  ["dexos1", "dexos1gen2", "dexos1gen3"],
  ["mb229.3", "mb229.5"],
  ["229.3", "229.5"],
  ["mb229.31", "mb229.51", "mb229.52"],
  ["229.31", "229.51", "229.52"],
];
const DEXRON_FULL_CHAIN = ["dexronii", "dexron2", "dexroniid", "dexroniie", "dexroniii", "dexron3", "dexroniiig", "dexroniiih", "dexronvi", "dexron6"];
const SCALE_POPOVER_CODES = new Set([
  ...API_S_CHAIN,
  "cf", "cf4", "cg4", "ch4", "ci4", "ci4+", "cj4", "ck4", "fa4",
  "gf1", "gf2", "gf3", "gf4", "gf5", "gf6", "gf6a", "gf6b", "gf7", "gf7a", "gf7b",
]);

function tailFrom(value, list) {
  const idx = list.indexOf(value);
  return idx >= 0 ? list.slice(idx) : null;
}

/**
 * Mirrors 1C АС_ИндексДопусковМаслаСервер.РасширитьКлассПоШкале.
 * Returns array of normalized class codes for "value and higher", or null if no upward scale exists.
 */
export function expandOilClassAtLeast(kind, compact) {
  if (kind === "api") {
    const s = tailFrom(compact, API_S_CHAIN);
    if (s) return s;
    const c = tailFrom(compact, API_C_CHAIN);
    if (c) return c;
    if (compact === "fa4") return ["fa4"];
    const gl = tailFrom(compact, API_GL_CHAIN);
    if (gl) return gl;
    return null;
  }
  if (kind === "ilsac") {
    const base = tailFrom(compact, ["gf1", "gf2", "gf3", "gf4", "gf5"]);
    if (base) return [...base, "gf6", "gf6a", "gf7", "gf7a"];
    if (compact === "gf6a") return ["gf6a", "gf6", "gf7a", "gf7"];
    if (compact === "gf7a") return ["gf7a", "gf7"];
    if (compact === "gf6b") return ["gf6b", "gf7b"];
    if (compact === "gf7b") return ["gf7b"];
    if (compact === "gf6") return ["gf6", "gf6a", "gf6b", "gf7", "gf7a", "gf7b"];
    if (compact === "gf7") return ["gf7", "gf7a", "gf7b"];
    return null;
  }
  if (kind === "acea") {
    for (const chain of ACEA_CHAINS) {
      const tail = tailFrom(compact, chain);
      if (tail) return tail;
    }
    return null;
  }
  if (kind === "jaso") {
    if (compact === "ma") return ["ma", "ma1", "ma2"];
    for (const chain of JASO_CHAINS) {
      const tail = tailFrom(compact, chain);
      if (tail) return tail;
    }
    return null;
  }
  if (kind === "oem") {
    for (const chain of OEM_CHAINS) {
      const tail = tailFrom(compact, chain);
      if (tail) return tail;
    }
    if (compact === "dexronii" || compact === "dexron2") return [...DEXRON_FULL_CHAIN];
    if (compact === "dexroniid" || compact === "dexroniie") return tailFrom(compact, DEXRON_FULL_CHAIN);
    if (compact === "dexroniii" || compact === "dexron3") return DEXRON_FULL_CHAIN.slice(4);
    if (compact === "dexroniiig" || compact === "dexroniiih") return tailFrom(compact, DEXRON_FULL_CHAIN);
    if (compact === "dexronvi" || compact === "dexron6") return ["dexronvi", "dexron6"];
  }
  return null;
}

function formatExpandedCode(kind, code) {
  if (kind === "api") return formatApi(code);
  if (kind === "ilsac") return formatIlsac(code);
  if (kind === "acea") return formatAcea(code);
  if (kind === "jaso") return formatJaso(code);
  if (kind === "oem") {
    if (code.startsWith("mb")) return `MB ${code.slice(2)}`;
    if (code === "dexos1") return "dexos1";
    if (code.startsWith("dexos1gen")) return `dexos1 Gen ${code.slice(9)}`;
    if (code === "dexronii" || code === "dexron2") return "DEXRON II";
    if (code === "dexroniid") return "DEXRON IID";
    if (code === "dexroniie") return "DEXRON IIE";
    if (code === "dexroniii" || code === "dexron3") return "DEXRON III";
    if (code === "dexroniiig") return "DEXRON IIIG";
    if (code === "dexroniiih") return "DEXRON IIIH";
    if (code === "dexronvi" || code === "dexron6") return "DEXRON VI";
  }
  return code.toUpperCase();
}

function buildExpandedLabels(kind, codes) {
  const labels = [];
  const seen = new Set();
  for (const code of codes) {
    if (kind === "ilsac" && ((code === "gf6" && codes.includes("gf6a")) || (code === "gf7" && codes.includes("gf7a")))) {
      continue;
    }
    const label = formatExpandedCode(kind, code);
    if (label && !seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  }
  return labels;
}

function parseSlashApiPart(part, sharedAtLeast) {
  let clean = part;
  let atLeast = sharedAtLeast;
  if (clean.endsWith("<=") || clean.endsWith(">=")) {
    clean = clean.slice(0, -2);
    atLeast = true;
  } else if (clean.endsWith("<")) {
    clean = clean.slice(0, -1);
    atLeast = true;
  }
  if (clean.startsWith(">=")) {
    clean = clean.slice(2);
    atLeast = true;
  } else if (clean.startsWith(">")) {
    clean = clean.slice(1);
    atLeast = true;
  }
  return { token: clean, atLeast };
}

/**
 * Mirrors 1C АС_ИндексДопусковМаслаСервер.РазобратьСпецификации so the live chip bar
 * and table-row highlights match the exact server search semantics (including "<" = and higher).
 * Returns [{ key, keys, searchKeys, label, raw, kind, atLeast, expandedLabels, scaleCodes }].
 */
export function parseOilQueryTokens(input) {
  const text = String(input ?? "")
    .replace(/\r\n|\r|\n|,/g, ";")
    .replace(/\t/g, " ")
    .replace(/\s*\/\s*/g, "/")
    .trim();
  if (!text) return [];

  const result = [];
  const seenSignatures = new Set();

  const pushToken = (key, keys, label, raw, kind, extra = {}) => {
    if (!key) return;
    const searchKeys = extra.searchKeys?.length ? [...new Set(extra.searchKeys.filter(Boolean))] : [key];
    const signature = searchKeys.join("|");
    if (!signature || seenSignatures.has(signature)) return;
    seenSignatures.add(signature);
    const scaleCodes = extra.scaleCodes?.length
      ? [...new Set(extra.scaleCodes.filter((c) => SCALE_POPOVER_CODES.has(c)))]
      : [];
    result.push({
      key,
      keys: [...new Set([key, ...keys, ...searchKeys].filter(Boolean))],
      searchKeys,
      label,
      raw,
      kind,
      atLeast: Boolean(extra.atLeast),
      expandedLabels: extra.expandedLabels ?? [],
      scaleCodes,
    });
  };

  const pushClass = (kind, value, explicitPrefix, raw, atLeast = false) => {
    let c = compactKey(value);
    if (!c) return;
    if (kind === "sae") {
      const label = formatSae(value);
      pushToken(explicitPrefix ? `sae:${c}` : c, [c, `sae:${c}`], explicitPrefix ? `SAE ${label}` : label, raw, "sae");
      return;
    }
    if (kind === "api") {
      if (c === "sn+") c = "snplus";
      const isGl = c.startsWith("gl");
      const prefix = explicitPrefix && !isGl ? "api:" : "";
      const baseLabel = `API ${formatApi(value)}`;
      const expanded = atLeast ? expandOilClassAtLeast("api", c) : null;
      if (expanded) {
        const searchKeys = expanded.map((code) => `${prefix}${code}`);
        const allKeys = expanded.flatMap((code) => [code, `api:${code}`]);
        pushToken(`${prefix}${c}`, allKeys, `${baseLabel} и выше`, raw, "api", {
          searchKeys,
          atLeast: true,
          expandedLabels: buildExpandedLabels("api", expanded),
          scaleCodes: expanded,
        });
        return;
      }
      pushToken(`${prefix}${c}`, [c, `api:${c}`], baseLabel, raw, "api", {
        scaleCodes: [c],
      });
      return;
    }
    if (kind === "acea") {
      if (/^a\db\d$/.test(c)) {
        const slashed = `${c.slice(0, 2)}/${c.slice(2)}`;
        const prefix = explicitPrefix ? "acea:" : "";
        const baseLabel = `ACEA ${slashed.toUpperCase()}`;
        const expanded = atLeast ? expandOilClassAtLeast("acea", slashed) : null;
        if (expanded) {
          const searchKeys = expanded.map((code) => `${prefix}${code}`);
          const allKeys = expanded.flatMap((code) => {
            const compactItem = compactKey(code);
            return [code, compactItem, `acea:${code}`, `acea:${compactItem}`, compactItem.slice(0, 2), compactItem.slice(2)];
          });
          pushToken(`${prefix}${slashed}`, allKeys, `${baseLabel} и выше`, raw, "acea", {
            searchKeys,
            atLeast: true,
            expandedLabels: buildExpandedLabels("acea", expanded),
          });
          return;
        }
        pushToken(
          `${prefix}${slashed}`,
          [slashed, c, `acea:${slashed}`, `acea:${c}`, c.slice(0, 2), c.slice(2)],
          baseLabel,
          raw,
          "acea",
        );
        return;
      }
      const singleAb = /^[ab]\d$/.test(c);
      const prefix = explicitPrefix && !(atLeast && singleAb) ? "acea:" : "";
      const baseLabel = `ACEA ${formatAcea(value)}`;
      const expanded = atLeast ? expandOilClassAtLeast("acea", c) : null;
      if (expanded) {
        const searchKeys = expanded.map((code) => `${prefix}${code}`);
        const allKeys = expanded.flatMap((code) => [code, `acea:${code}`]);
        pushToken(`${prefix}${c}`, allKeys, `${baseLabel} и выше`, raw, "acea", {
          searchKeys,
          atLeast: true,
          expandedLabels: buildExpandedLabels("acea", expanded),
        });
        return;
      }
      pushToken(`${prefix}${c}`, [c, `acea:${c}`], baseLabel, raw, "acea");
      return;
    }
    if (kind === "ilsac") {
      const prefix = explicitPrefix ? "ilsac:" : "";
      const baseLabel = `ILSAC ${formatIlsac(value)}`;
      const expanded = atLeast ? expandOilClassAtLeast("ilsac", c) : null;
      if (expanded) {
        const searchKeys = expanded.map((code) => `${prefix}${code}`);
        const allKeys = expanded.flatMap((code) => [code, `ilsac:${code}`]);
        pushToken(`${prefix}${c}`, allKeys, `${baseLabel} и выше`, raw, "ilsac", {
          searchKeys,
          atLeast: true,
          expandedLabels: buildExpandedLabels("ilsac", expanded),
          scaleCodes: expanded,
        });
        return;
      }
      pushToken(`${prefix}${c}`, [c, `ilsac:${c}`], baseLabel, raw, "ilsac", {
        scaleCodes: [c],
      });
      return;
    }
    if (kind === "jaso") {
      const prefix = explicitPrefix ? "jaso:" : "";
      const baseLabel = `JASO ${formatJaso(value)}`;
      const expanded = atLeast ? expandOilClassAtLeast("jaso", c) : null;
      if (expanded) {
        const searchKeys = expanded.map((code) => `${prefix}${code}`);
        const allKeys = expanded.flatMap((code) => [code, `jaso:${code}`]);
        pushToken(`${prefix}${c}`, allKeys, `${baseLabel} и выше`, raw, "jaso", {
          searchKeys,
          atLeast: true,
          expandedLabels: buildExpandedLabels("jaso", expanded),
        });
        return;
      }
      pushToken(`${prefix}${c}`, [c, `jaso:${c}`], baseLabel, raw, "jaso");
    }
  };

  const pushOem = (brand, codeStr, raw, atLeast = false) => {
    const parts = String(codeStr).split("/").filter(Boolean);
    for (const rawPart of parts) {
      const parsedPart = parseSlashApiPart(rawPart, atLeast);
      const part = parsedPart.token;
      const partAtLeast = parsedPart.atLeast;
      let code = compactKey(part);
      if (!code) continue;
      let canonical = "";
      let extraKeys = [];
      let baseLabel = "";
      if (brand === "vw") {
        if (code.startsWith("vw") && code.length > 2) code = code.slice(2);
        canonical = `vw${code}`;
        extraKeys = [canonical, code];
        baseLabel = `VW ${part.toUpperCase()}`;
      } else if (brand === "mb") {
        if (code.startsWith("mb") && code.length > 2) code = code.slice(2);
        canonical = `mb${code}`;
        extraKeys = [canonical, code];
        baseLabel = `MB ${part.toUpperCase()}`;
      } else if (brand === "bmw") {
        code = code.replace(/longlife/g, "ll");
        if (code.startsWith("bmw") && code.length > 3) code = code.slice(3);
        if (!code.startsWith("ll") && /^\d/.test(code)) code = `ll${code}`;
        const nice = code.startsWith("ll") ? `LL-${code.slice(2).toUpperCase()}` : part.toUpperCase();
        canonical = `bmw${code}`;
        extraKeys = [canonical, code];
        baseLabel = `BMW ${nice}`;
      } else if (brand === "renault") {
        if (code.startsWith("renault") && code.length > 7) code = code.slice(7);
        if (!code.startsWith("rn") && /^\d/.test(code)) code = `rn${code}`;
        canonical = code;
        extraKeys = [code, `renault${code}`];
        baseLabel = code.toUpperCase();
      } else if (brand === "gm") {
        if (code.startsWith("gm") && code.length > 2) code = code.slice(2);
        if (code.startsWith("dexos")) {
          const extra = code.startsWith("dexos1gen") ? ["dexos1", "gmdexos1"] : [];
          canonical = code;
          extraKeys = [code, `gm${code}`, ...extra];
          baseLabel = code.startsWith("dexos1gen") ? `GM dexos1 Gen ${code.slice(9)}` : `GM ${part}`;
        } else {
          canonical = `gm${code}`;
          extraKeys = [canonical, code];
          baseLabel = `GM ${part.toUpperCase()}`;
        }
      } else if (brand === "ford") {
        if (code.startsWith("ford") && code.length > 4) code = code.slice(4);
        const extra = code.startsWith("wssm2c") && code.length > 6 ? [code.slice(3), code.slice(6)] : [];
        canonical = code;
        extraKeys = [code, `ford${code}`, ...extra];
        baseLabel = `Ford ${part.toUpperCase()}`;
      } else if (brand === "psa") {
        if (code.startsWith("psa") && code.length > 3) code = code.slice(3);
        canonical = `psa${code}`;
        extraKeys = [canonical, code];
        baseLabel = `PSA ${part.toUpperCase()}`;
      } else if (brand) {
        const prettyBrand = brand.length <= 3 ? brand.toUpperCase() : brand[0].toUpperCase() + brand.slice(1);
        canonical = `${brand}${code}`;
        extraKeys = [canonical, code];
        baseLabel = `${prettyBrand} ${part.toUpperCase()}`;
      } else {
        canonical = code;
        extraKeys = [code];
        baseLabel = part.toUpperCase();
      }

      const expanded = partAtLeast ? expandOilClassAtLeast("oem", canonical) : null;
      if (expanded) {
        const allKeys = [...extraKeys];
        for (const itemCode of expanded) {
          allKeys.push(itemCode);
          if (itemCode.startsWith("mb")) allKeys.push(itemCode.slice(2));
          else if (/^229\./.test(itemCode)) allKeys.push(`mb${itemCode}`);
          else if (itemCode.startsWith("dexos")) allKeys.push(`gm${itemCode}`);
        }
        pushToken(canonical, allKeys, `${baseLabel} и выше`, raw, "oem", {
          searchKeys: expanded,
          atLeast: true,
          expandedLabels: buildExpandedLabels("oem", expanded),
        });
      } else {
        pushToken(canonical, extraKeys, baseLabel, raw, "oem");
      }
    }
  };

  for (const segment of text.split(";")) {
    const rawTokens = segment.trim().split(/\s+/).filter(Boolean);
    const cleanedRaw = [];
    for (const rawTok of rawTokens) {
      const norm = normalizeChars(rawTok).replace(/^[()[\]":]+|[()[\]":.]+$/g, "");
      const orig = rawTok.replace(/^[()[\]":]+|[()[\]":.]+$/g, "");
      if (norm) cleanedRaw.push({ norm, orig });
    }

    const tokens = [];
    let pendingAtLeast = false;
    let pendingPrefixOrig = "";
    for (let idx = 0; idx < cleanedRaw.length; idx += 1) {
      let { norm, orig } = cleanedRaw[idx];
      if (norm === "<" || norm === "<=") {
        if (tokens.length > 0) {
          tokens[tokens.length - 1].atLeast = true;
          tokens[tokens.length - 1].orig = `${tokens[tokens.length - 1].orig} ${orig}`;
        }
        continue;
      }
      if (norm === ">=" || norm === ">") {
        if (idx + 1 < cleanedRaw.length) {
          pendingAtLeast = true;
          pendingPrefixOrig = orig;
        } else if (tokens.length > 0) {
          tokens[tokens.length - 1].atLeast = true;
          tokens[tokens.length - 1].orig = `${tokens[tokens.length - 1].orig} ${orig}`;
        }
        continue;
      }

      let atLeast = pendingAtLeast;
      if (pendingPrefixOrig) {
        orig = `${pendingPrefixOrig} ${orig}`;
        pendingPrefixOrig = "";
      }
      pendingAtLeast = false;

      const hasSlash = norm.includes("/");
      if (norm.startsWith(">=")) {
        norm = norm.slice(2);
        atLeast = true;
      } else if (norm.startsWith(">")) {
        norm = norm.slice(1);
        atLeast = true;
      }

      if (norm.endsWith("<=") || norm.endsWith(">=")) {
        const stripped = norm.slice(0, -2);
        if (!hasSlash || isAceaGrade(stripped)) {
          norm = stripped;
          atLeast = true;
        }
      } else if (norm.endsWith("<")) {
        const stripped = norm.slice(0, -1);
        if (!hasSlash || isAceaGrade(stripped)) {
          norm = stripped;
          atLeast = true;
        }
      }

      norm = norm.replace(/[()[\]":.]+$/, "");
      if (norm) tokens.push({ norm, orig, atLeast });
    }

    let i = 0;
    const hasAtLeast = (count) => tokens.slice(i, i + count).some((item) => item.atLeast);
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
        if (n1 === "SN" && n2 === "PLUS") { pushClass("api", "SNPLUS", true, joinOrig(3), hasAtLeast(3)); i += 3; continue; }
        if (n1.includes("/")) {
          const parsedParts = n1.split("/").map((p) => parseSlashApiPart(p, hasAtLeast(2)));
          if (parsedParts.length >= 2 && parsedParts.every((p) => p.token && isApiGrade(p.token))) {
            for (const p of parsedParts) pushClass("api", p.token, true, joinOrig(2), p.atLeast);
            i += 2; continue;
          }
        }
        if (isApiGrade(n1)) { pushClass("api", n1, true, joinOrig(2), hasAtLeast(2)); i += 2; continue; }
      }
      if (t === "SN" && n1 === "PLUS") { pushClass("api", "SNPLUS", false, joinOrig(2), hasAtLeast(2)); i += 2; continue; }
      if (t === "ACEA" && n1 && isAceaGrade(n1)) { pushClass("acea", n1, true, joinOrig(2), hasAtLeast(2)); i += 2; continue; }

      if (t === "ILSAC" && n1) {
        if (isIlsacGrade(n1)) { pushClass("ilsac", n1, true, joinOrig(2), hasAtLeast(2)); i += 2; continue; }
        if (n1 === "GF" && n2 && isIlsacGrade(`GF-${n2}`)) { pushClass("ilsac", `GF-${n2}`, true, joinOrig(3), hasAtLeast(3)); i += 3; continue; }
      }
      if (t === "GF" && n1 && isIlsacGrade(`GF-${n1}`)) { pushClass("ilsac", `GF-${n1}`, false, joinOrig(2), hasAtLeast(2)); i += 2; continue; }
      if (t === "JASO" && n1 && isJasoGrade(n1, true)) { pushClass("jaso", n1, true, joinOrig(2), hasAtLeast(2)); i += 2; continue; }

      if ((t === "VW" || t === "VAG" || t === "VOLKSWAGEN") && n1 && !KNOWN_PREFIXES.has(n1)) {
        if (n1 === "TL" && /\d/.test(n2)) { pushOem("vw", `TL${n2}`, joinOrig(3), hasAtLeast(3)); i += 3; continue; }
        if (/^\d{3}$/.test(n1) && /^\d{2}$/.test(n2)) { pushOem("vw", `${n1}.${n2}`, joinOrig(3), hasAtLeast(3)); i += 3; continue; }
        if (/\d/.test(n1)) { pushOem("vw", n1, joinOrig(2), hasAtLeast(2)); i += 2; continue; }
      }
      if ((t === "MB" || t === "MERCEDES" || t === "MERCEDES-BENZ" || t === "MB-APPROVAL") && n1) {
        if ((n1 === "APPROVAL" || n1 === "BENZ") && /\d/.test(n2)) { pushOem("mb", n2, joinOrig(3), hasAtLeast(3)); i += 3; continue; }
        if (/\d/.test(n1)) { pushOem("mb", n1, joinOrig(2), hasAtLeast(2)); i += 2; continue; }
      }
      if (t === "BMW" && n1) {
        if ((n1 === "LONGLIFE" || n1 === "LL") && /\d/.test(n2)) { pushOem("bmw", `LL${n2}`, joinOrig(3), hasAtLeast(3)); i += 3; continue; }
        if (/\d/.test(n1)) { pushOem("bmw", n1, joinOrig(2), hasAtLeast(2)); i += 2; continue; }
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
        if (n1 === "RN" && /\d/.test(n2)) { pushOem("renault", `RN${n2}`, joinOrig(3), hasAtLeast(3)); i += 3; continue; }
        if (/\d/.test(n1)) { pushOem("renault", n1, joinOrig(2), hasAtLeast(2)); i += 2; continue; }
      }
      if (t === "RN" && /\d/.test(n1)) { pushOem("renault", `RN${n1}`, joinOrig(2), hasAtLeast(2)); i += 2; continue; }
      if (t.startsWith("RN") && /\d/.test(t)) { pushOem("renault", t, joinOrig(1), hasAtLeast(1)); i += 1; continue; }

      if ((t === "GM" || t === "OPEL" || t === "VAUXHALL" || t === "OPEL-VAUXHALL") && n1) {
        if (n1 === "DEXOS" && n2) {
          let code = `DEXOS${n2}`; let step = 3;
          const n3 = tokens[i + 3]?.norm ?? "";
          const n4 = tokens[i + 4]?.norm ?? "";
          if (n3 === "GEN2" || n3 === "GEN3") { code += n3; step = 4; }
          else if (n3 === "GEN" && /^\d+$/.test(n4)) { code += `GEN${n4}`; step = 5; }
          pushOem("gm", code, joinOrig(step), hasAtLeast(step)); i += step; continue;
        }
        if (n1.startsWith("DEXOS")) {
          let code = n1; let step = 2;
          const n3 = tokens[i + 3]?.norm ?? "";
          if (n2 === "GEN2" || n2 === "GEN3") { code += n2; step = 3; }
          else if (n2 === "GEN" && /^\d+$/.test(n3)) { code += `GEN${n3}`; step = 4; }
          pushOem("gm", code, joinOrig(step), hasAtLeast(step)); i += step; continue;
        }
        if (/\d/.test(n1)) { pushOem("gm", n1, joinOrig(2), hasAtLeast(2)); i += 2; continue; }
      }
      if (t === "DEXOS" && n1) {
        let code = `DEXOS${n1}`; let step = 2;
        const n3 = tokens[i + 3]?.norm ?? "";
        if (n2 === "GEN2" || n2 === "GEN3") { code += n2; step = 3; }
        else if (n2 === "GEN" && /^\d+$/.test(n3)) { code += `GEN${n3}`; step = 4; }
        pushOem("gm", code, joinOrig(step), hasAtLeast(step)); i += step; continue;
      }
      if (t.startsWith("DEXOS") && t.length >= 6) {
        let code = t; let step = 1;
        if (n1 === "GEN2" || n1 === "GEN3") { code += n1; step = 2; }
        else if (n1 === "GEN" && /^\d+$/.test(n2)) { code += `GEN${n2}`; step = 3; }
        pushOem("gm", code, joinOrig(step), hasAtLeast(step)); i += step; continue;
      }

      if (t === "FORD" && n1) {
        if (n1 === "WSS" && /\d/.test(n2)) { pushOem("ford", `WSS${n2}`, joinOrig(3), hasAtLeast(3)); i += 3; continue; }
        if (/\d/.test(n1)) { pushOem("ford", n1, joinOrig(2), hasAtLeast(2)); i += 2; continue; }
      }
      if (t.startsWith("WSS-M2C") || t.startsWith("WSSM2C")) { pushOem("ford", t, joinOrig(1), hasAtLeast(1)); i += 1; continue; }
      if (t === "PSA" && n1) {
        if (n1 === "B71" && /\d/.test(n2)) { pushOem("psa", `B71${n2}`, joinOrig(3), hasAtLeast(3)); i += 3; continue; }
        if (/\d/.test(n1)) { pushOem("psa", n1, joinOrig(2), hasAtLeast(2)); i += 2; continue; }
      }
      if (t === "B71" && /\d/.test(n1)) { pushOem("psa", `B71${n1}`, joinOrig(2), hasAtLeast(2)); i += 2; continue; }
      if (["PORSCHE", "FIAT", "IVECO", "VOLVO", "CHRYSLER", "MAN"].includes(t) && /\d/.test(n1)) {
        if (t === "VOLVO" && n1 === "VCC" && /\d/.test(n2)) { pushOem("volvo", `VCC${n2}`, joinOrig(3), hasAtLeast(3)); i += 3; continue; }
        if (t === "IVECO" && n2 && !KNOWN_PREFIXES.has(n2) && /^[A-Z0-9-]+$/.test(n2) && /\d/.test(n2)) {
          pushOem("iveco", `${n1}-${n2}`, joinOrig(3), hasAtLeast(3)); i += 3; continue;
        }
        pushOem(t.toLowerCase(), n1, joinOrig(2), hasAtLeast(2)); i += 2; continue;
      }
      if ((t === "DEXRON" || t === "ATF") && n1 && !KNOWN_PREFIXES.has(n1)) {
        pushOem(t.toLowerCase(), n1, joinOrig(2), hasAtLeast(2)); i += 2; continue;
      }

      if (isAceaGrade(t)) { pushClass("acea", t, false, joinOrig(1), hasAtLeast(1)); i += 1; continue; }
      if (isIlsacGrade(t)) { pushClass("ilsac", t, false, joinOrig(1), hasAtLeast(1)); i += 1; continue; }
      if (isJasoGrade(t)) { pushClass("jaso", t, false, joinOrig(1), hasAtLeast(1)); i += 1; continue; }
      if (t.includes("/")) {
        const parsedParts = t.split("/").map((p) => parseSlashApiPart(p, hasAtLeast(1)));
        if (parsedParts.length >= 2 && parsedParts.every((p) => p.token && isApiGrade(p.token))) {
          for (const p of parsedParts) pushClass("api", p.token, false, joinOrig(1), p.atLeast);
          i += 1; continue;
        }
      }
      if (isApiGrade(t)) { pushClass("api", t, false, joinOrig(1), hasAtLeast(1)); i += 1; continue; }

      pushOem("", t, joinOrig(1), hasAtLeast(1));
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
  if (parsed.some((item) => item.keys.some((k) => matchedKeys.has(k)))) return true;
  if (prefix === "API") {
    const withoutRc = String(rawValue ?? "").trim().replace(/(?:[-\s]+RC)$/i, "").trim();
    if (withoutRc && withoutRc !== String(rawValue ?? "").trim()) {
      const parsedBase = parseOilQueryTokens(`API ${withoutRc}`);
      if (parsedBase.some((item) => item.keys.some((k) => matchedKeys.has(k)))) return true;
    }
  }
  return false;
}

function splitStandardBadgeParts(value, kind) {
  const chunks = String(value ?? "").split(/(\s*[,;]\s*)/);
  const parts = [];
  for (let idx = 0; idx < chunks.length; idx += 1) {
    const chunk = chunks[idx];
    if (!chunk) continue;
    if (idx % 2 === 1) {
      parts.push({ text: chunk, isSep: true });
      continue;
    }
    if (kind === "api" && chunk.includes("/")) {
      const subChunks = chunk.split(/(\s*\/\s*)/);
      const itemSubs = subChunks.filter((_, subIdx) => subIdx % 2 === 0 && subChunks[subIdx].trim());
      if (itemSubs.length >= 2 && itemSubs.every((sub) => isApiGrade(sub.trim()))) {
        for (let subIdx = 0; subIdx < subChunks.length; subIdx += 1) {
          const sub = subChunks[subIdx];
          if (!sub) continue;
          parts.push({ text: sub, isSep: subIdx % 2 === 1 });
        }
        continue;
      }
    }
    parts.push({ text: chunk, isSep: false });
  }
  return parts;
}

function appendStandardBadgeContent(badge, label, value, kind, matchedKeys) {
  if (!matchedKeys || matchedKeys.size === 0) {
    badge.textContent = `${label} ${value}`;
    return;
  }
  const parts = splitStandardBadgeParts(value, kind);
  let matchedCount = 0;
  let unmatchedCount = 0;
  const evaluated = parts.map((part) => {
    if (part.isSep) return { ...part, matched: false };
    const matched = tokenMatchesSet(part.text.trim(), label, matchedKeys);
    if (matched) matchedCount += 1;
    else unmatchedCount += 1;
    return { ...part, matched };
  });

  if (matchedCount === 0) {
    if (tokenMatchesSet(value, label, matchedKeys)) {
      badge.classList.add("is-matched");
    }
    badge.textContent = `${label} ${value}`;
    return;
  }

  badge.classList.add("is-matched");
  if (unmatchedCount === 0) {
    badge.textContent = `${label} ${value}`;
    return;
  }

  badge.classList.add("oil-badge--partial");
  const textWrap = el("span", undefined, "oil-badge__text");
  textWrap.append(el("span", label, "oil-badge__match"), document.createTextNode(" "));
  for (const part of evaluated) {
    if (part.isSep) {
      textWrap.append(document.createTextNode(part.text));
    } else if (part.matched) {
      textWrap.append(el("span", part.text, "oil-badge__match"));
    } else {
      textWrap.append(el("span", part.text, "oil-badge__unmatched"));
    }
  }
  badge.append(textWrap);
}

function appendOemBadgeText(container, item, matchedKeys) {
  if (!matchedKeys || matchedKeys.size === 0 || !item.includes("/")) {
    const matched = tokenMatchesSet(item, "", matchedKeys);
    container.append(el("span", item));
    return { matched, partial: false };
  }
  const slashMatch = /^((?:[A-Za-zА-Яа-яЁё-]+\s+)*)(.+)$/.exec(item.trim());
  const prefixText = slashMatch?.[1] ?? "";
  const body = slashMatch?.[2] ?? item;
  const subChunks = body.split(/(\s*\/\s*)/);
  let matchedCount = 0;
  let unmatchedCount = 0;
  const evaluated = subChunks.map((sub, idx) => {
    if (idx % 2 === 1 || !sub) return { text: sub, isSep: true, matched: false };
    const candidate = prefixText ? `${prefixText}${sub.trim()}` : sub.trim();
    const matched = tokenMatchesSet(candidate, "", matchedKeys);
    if (matched) matchedCount += 1;
    else unmatchedCount += 1;
    return { text: sub, isSep: false, matched };
  });

  if (matchedCount === 0) {
    const matched = tokenMatchesSet(item, "", matchedKeys);
    container.append(el("span", item));
    return { matched, partial: false };
  }
  if (unmatchedCount === 0) {
    container.append(el("span", item));
    return { matched: true, partial: false };
  }

  const textWrap = el("span", undefined, "oil-badge__text");
  if (prefixText) {
    const trimmedPrefix = prefixText.trimEnd();
    const trailingSpace = prefixText.slice(trimmedPrefix.length);
    textWrap.append(el("span", trimmedPrefix, "oil-badge__match"), document.createTextNode(trailingSpace));
  }
  for (const part of evaluated) {
    if (!part.text) continue;
    if (part.isSep) textWrap.append(document.createTextNode(part.text));
    else if (part.matched) textWrap.append(el("span", part.text, "oil-badge__match"));
    else textWrap.append(el("span", part.text, "oil-badge__unmatched"));
  }
  container.append(textWrap);
  return { matched: true, partial: true };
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
    if (t.scaleCodes?.length) {
      for (const code of t.scaleCodes) codes.add(code);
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
  { codes: ["ci4", "ci4+"], label: "CI-4", zone: "active" },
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
      if (stage.codes) cell.dataset.scaleCodes = stage.codes.join(",");
      else cell.dataset.scaleCode = stage.code;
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
    const hasDiesel = API_C_STAGES.some((s) => (s.codes ? s.codes.some((c) => codeSet.has(c)) : codeSet.has(s.code)));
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
    if (event.key === "Escape" && popover && !popover.hidden) {
      event.preventDefault();
      hideNow();
    }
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
    const badge = el("span", undefined, "oil-badge oil-badge--std");
    appendStandardBadgeContent(badge, label, value, kind, matchedKeys);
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
    badge.append(checkIconSvg());
    const state = appendOemBadgeText(badge, item, matchedKeys);
    if (state.matched) badge.classList.add("is-matched");
    if (state.partial) badge.classList.add("oil-badge--partial");
    wrap.append(badge);
  }

  const meets = splitOilItems(specs.oemRecommendations);
  for (const item of meets) {
    const badge = el("span", undefined, "oil-badge oil-badge--meets");
    badge.title = "Соответствие / рекомендация производителя масла (Meets / Recommended)";
    const state = appendOemBadgeText(badge, item, matchedKeys);
    if (state.matched) badge.classList.add("is-matched");
    if (state.partial) badge.classList.add("oil-badge--partial");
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
