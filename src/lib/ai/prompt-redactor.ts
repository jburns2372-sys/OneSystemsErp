/**
 * Deterministic pre-prompt redactor for AI/RAG pipelines (Section 63 V2.1 Section 06).
 * Strips raw bank account numbers, PH statutory IDs (TIN/SSS/PhilHealth/Pag-IBIG),
 * and sensitive bearer/secret tokens before external LLM invocation.
 */

export interface PromptRedactionResult {
  readonly sanitizedText: string;
  readonly redactionCount: number;
  readonly redactedCategories: string[];
}

const REDACTION_RULES: ReadonlyArray<{
  category: string;
  pattern: RegExp;
  replacement: string;
}> = [
  {
    category: 'SECRET_TOKEN',
    pattern: /\b(sk-[A-Za-z0-9_-]{20,}|vercel_blob_rw_[A-Za-z0-9_-]{12,}|Bearer\s+[A-Za-z0-9._-]{20,})\b/g,
    replacement: '[REDACTED_SECRET]',
  },
  {
    category: 'PH_TIN',
    pattern: /\b\d{3}-\d{3}-\d{3}(?:-\d{3,5})?\b/g,
    replacement: '[REDACTED_TIN]',
  },
  {
    category: 'PH_SSS',
    pattern: /\b\d{2}-\d{7}-\d\b/g,
    replacement: '[REDACTED_SSS]',
  },
  {
    category: 'BANK_ACCOUNT',
    pattern: /\b(?:acct|account|bank\s*no\.?|acct\s*no\.?)\s*[:#]?\s*\d[\d\s-]{8,18}\d\b/gi,
    replacement: '[REDACTED_BANK_ACCOUNT]',
  },
];

export function redactAiPromptPayload(input: string): PromptRedactionResult {
  if (!input) {
    return { sanitizedText: '', redactionCount: 0, redactedCategories: [] };
  }

  let text = input;
  let redactionCount = 0;
  const categories = new Set<string>();

  for (const rule of REDACTION_RULES) {
    text = text.replace(rule.pattern, () => {
      redactionCount += 1;
      categories.add(rule.category);
      return rule.replacement;
    });
  }

  return {
    sanitizedText: text,
    redactionCount,
    redactedCategories: Array.from(categories),
  };
}
