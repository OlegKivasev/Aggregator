import type { ArticleSearchVariant } from "./types.ts";

export function compactArticleKey(value: string): string {
  return String(value ?? "")
    .normalize("NFC")
    .toLocaleLowerCase("ru-RU")
    .replaceAll("ё", "е")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function parseVazArticle(article: string): { model: string; fifthDigit: string; detail: string; suffix: string } | null {
  const source = article.trim();
  if (!source || source.length > 128) return null;
  const match = /^((?:11|21)\d{2})(\d?)[\s.-]+(\d{7})(?:[\s.-]+(\d{2}))?$/.exec(source)
    ?? /^((?:11|21)\d{2})(\d?)(\d{7})(\d{2})?$/.exec(source);
  if (!match) return null;
  return { model: match[1], fifthDigit: match[2], detail: match[3], suffix: match[4] ?? "" };
}

export function additionalArticleVariants(
  article: string,
  { preserveArticleSuffix = false }: { preserveArticleSuffix?: boolean } = {},
): ArticleSearchVariant[] {
  const parsed = parseVazArticle(article);
  if (!parsed) return [];
  const { model, fifthDigit, detail, suffix } = parsed;
  const full = fifthDigit !== "";
  const originalBase = `${model}${fifthDigit}-${detail}`;
  const canToggleSuffix = !preserveArticleSuffix && (!suffix || suffix === "00");
  const alternateSuffix = suffix ? "" : "-00";
  if (full && fifthDigit !== "0") {
    return canToggleSuffix ? [{ article: `${originalBase}${alternateSuffix}`, form: "full" }] : [];
  }

  const alternateBase = `${model}${full ? "" : "0"}-${detail}`;
  const alternateForm = full ? "short" : "full";
  const variants: ArticleSearchVariant[] = [
    { article: `${alternateBase}${suffix ? `-${suffix}` : ""}`, form: alternateForm },
  ];
  if (canToggleSuffix) {
    variants.push(
      { article: `${originalBase}${alternateSuffix}`, form: full ? "full" : "short" },
      { article: `${alternateBase}${alternateSuffix}`, form: alternateForm },
    );
  }
  return variants;
}

function parseCompactVaz(compact: string): { model: string; fifthDigit: string; detail: string; suffix: string } | null {
  const match = /^((?:11|21)\d{2})(\d?)(\d{7})(\d{2})?$/.exec(compact);
  if (!match) return null;
  return { model: match[1], fifthDigit: match[2], detail: match[3], suffix: match[4] ?? "" };
}

export function canonicalArticleKey(article: string): string {
  const compact = compactArticleKey(article);
  if (!compact) return "";
  const parsed = parseCompactVaz(compact);
  if (!parsed) return compact;
  return `${parsed.model}${parsed.fifthDigit || "0"}${parsed.detail}${parsed.suffix || "00"}`;
}

export function allCompactArticleKeys(
  article: string,
  options?: { preserveArticleSuffix?: boolean },
): string[] {
  const compact = compactArticleKey(article);
  if (!compact) return [];
  const keys = new Set<string>([compact]);
  const parsed = parseCompactVaz(compact);
  if (parsed) {
    const { model, fifthDigit, detail, suffix } = parsed;
    const preserveSuffix = Boolean(options?.preserveArticleSuffix);
    const full = fifthDigit !== "";
    const canToggleSuffix = !preserveSuffix && (!suffix || suffix === "00");
    const altSuffix = suffix ? "" : "00";
    if (full && fifthDigit !== "0") {
      if (canToggleSuffix) keys.add(`${model}${fifthDigit}${detail}${altSuffix}`);
    } else {
      const altFifth = full ? "" : "0";
      keys.add(`${model}${altFifth}${detail}${suffix}`);
      if (canToggleSuffix) {
        keys.add(`${model}${fifthDigit}${detail}${altSuffix}`);
        keys.add(`${model}${altFifth}${detail}${altSuffix}`);
      }
    }
  }
  return [...keys];
}
