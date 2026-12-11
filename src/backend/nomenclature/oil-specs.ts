import { NomenclatureError, objectFields } from "./contract.ts";

export interface OilSpecs {
  sae: string;
  api: string;
  acea: string;
  ilsac: string;
  jaso: string;
  oemApprovals: string;
  oemRecommendations: string;
}

const OIL_SPEC_LIMITS: ReadonlyArray<readonly [keyof OilSpecs, number, string]> = [
  ["sae", 50, "Вязкость SAE"],
  ["api", 200, "API"],
  ["acea", 200, "ACEA"],
  ["ilsac", 150, "ILSAC"],
  ["jaso", 150, "JASO"],
  ["oemApprovals", 1000, "Допуски OEM (Approved)"],
  ["oemRecommendations", 1000, "Соответствия OEM (Meets / Recommended)"],
];

const OIL_SPEC_KEYS = OIL_SPEC_LIMITS.map(([key]) => key);

function normalizeField(value: unknown, max: number, label: string, errorCode: string, allowNewlines: boolean): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") {
    throw new NomenclatureError(400, errorCode, `Поле «${label}» должно быть строкой.`);
  }
  const normalized = allowNewlines
    ? value.replace(/\r\n|\r|\n/g, ", ").replace(/\t/g, " ")
    : value;
  if (/[\u0000-\u001f\u007f-\u009f]/.test(normalized)) {
    throw new NomenclatureError(400, errorCode, `Поле «${label}» содержит недопустимые управляющие символы.`);
  }
  const trimmed = normalized.normalize("NFC").trim();
  if (trimmed.length > max) {
    throw new NomenclatureError(400, errorCode, `Поле «${label}» должно содержать не более ${max} символов.`);
  }
  return trimmed;
}

export function parseOilSpecsInput(value: unknown): OilSpecs {
  const fields = objectFields(value, OIL_SPEC_KEYS);
  const result = {} as OilSpecs;
  for (const [key, max, label] of OIL_SPEC_LIMITS) {
    const allowNewlines = key === "oemApprovals" || key === "oemRecommendations";
    result[key] = normalizeField(fields[key], max, label, "invalid_product_edit", allowNewlines);
  }
  return result;
}

export function parseOilSpecsResult(value: unknown, onInvalid: () => never): OilSpecs {
  let fields: Record<string, unknown>;
  try {
    fields = objectFields(value, OIL_SPEC_KEYS);
  } catch {
    return onInvalid();
  }
  const result = {} as OilSpecs;
  for (const [key, max] of OIL_SPEC_LIMITS) {
    const raw = fields[key];
    if (raw === undefined || raw === null) {
      result[key] = "";
      continue;
    }
    if (typeof raw !== "string" || raw.length > max || /[\u0000-\u001f\u007f-\u009f]/.test(raw)) {
      return onInvalid();
    }
    result[key] = raw.trim();
  }
  return result;
}
