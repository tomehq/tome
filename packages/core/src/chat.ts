export interface ChatSection {
  title: string;
  heading: string;
  url: string;
  text: string;
  version?: string;
  locale?: string;
}

export interface ChatIndex {
  currentVersion?: string;
  defaultLocale?: string;
  sections: ChatSection[];
}

export interface ChatSearchOptions {
  /** A site path or URL, including the base path. */
  currentPage?: string;
  /** Defaults to the current version and default locale recorded at build time. */
  version?: string;
  locale?: string;
  /** Total characters in returned titles, headings, URLs and text. */
  maxChars?: number;
}

export const defaultChatBudget = 8_000;

export function chatSectionSize({ title, heading, url, text }: ChatSection) {
  return title.length + heading.length + url.length + text.length;
}

const stopWords = new Set((
  "a an and are as at be by can could do does for from get how i if in is it me my of on or our " +
  "should that the their there this to use we what when where which who why will with would you your"
).split(" "));

const segmenter = typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter("en", { granularity: "word" })
  : undefined;

function* terms(text: string): Generator<string> {
  for (const word of text.toLowerCase().match(/(?:--)?[\p{L}\p{N}\p{M}]+(?:[._-][\p{L}\p{N}\p{M}]+)*/gu) ?? []) {
    if (stopWords.has(word)) continue;
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u.test(word)) {
      if (segmenter) {
        for (const part of segmenter.segment(word)) if (part.isWordLike) yield part.segment;
      } else {
        yield* word;
      }
      continue;
    }
    // Keep exact filenames and flags as well as their individual words.
    if (/[._-]/.test(word)) yield word;
    for (const part of word.split(/[._-]/)) {
      if (!part || stopWords.has(part)) continue;
      if (part.length > 4 && part.endsWith("ies")) yield part.slice(0, -3) + "y";
      else if (part.length > 3 && !/(ss|us|is)$/.test(part)) yield part.replace(/s$/, "");
      else yield part;
    }
  }
}

function path(url: string) {
  return url.replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0].replace(/\/$/, "");
}

/** Rank whole sections with BM25. An omitted scope never acts as a wildcard. */
export function searchChatIndex(index: ChatIndex, question: string, options: ChatSearchOptions = {}): ChatSection[] {
  const query = new Set(terms(question));
  if (!query.size) return [];
  const version = options.version ?? index.currentVersion;
  const locale = options.locale ?? index.defaultLocale;
  const sections = index.sections.filter(s => s.version === version && s.locale === locale);
  const documentFrequency = new Map<string, number>();
  const matches = [];
  let totalLength = 0;

  for (const section of sections) {
    const counts = new Map<string, number>();
    let length = 0;
    function count(text: string, weight: number) {
      for (const term of terms(text)) {
        length++;
        if (query.has(term)) counts.set(term, (counts.get(term) ?? 0) + weight);
      }
    }
    count(section.heading, 5);
    count(section.title, 3);
    count(section.text, 1);
    totalLength += length;
    if (!counts.size) continue;
    for (const term of counts.keys()) {
      documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
    }
    matches.push({ section, counts, length, score: 0 });
  }

  if (!matches.length) return [];
  const average = totalLength / sections.length;
  for (const match of matches) {
    const normalization = 1.2 * (0.25 + 0.75 * match.length / average);
    for (const [term, count] of match.counts) {
      const frequency = documentFrequency.get(term)!;
      const rarity = Math.log((sections.length + 1) / (frequency + 0.5));
      match.score += rarity * count / (count + normalization);
    }
    if (options.currentPage && path(match.section.url) === path(options.currentPage)) match.score *= 1.1;
  }

  let remaining = options.maxChars ?? defaultChatBudget;
  const result: ChatSection[] = [];
  for (const { section } of matches.sort((a, b) => b.score - a.score)) {
    const size = chatSectionSize(section);
    if (size > remaining) continue;
    result.push(section);
    remaining -= size;
  }
  return result;
}
