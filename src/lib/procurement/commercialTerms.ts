/**
 * OneSystemsERP — Section 62.18.5 V1.0 Centralized Procurement Commercial Terms Engine
 * Preserves approved scoring weights: Price 60% / Delivery 20% / Payment Terms 20%.
 * Prevents missing or unrecognized commercial terms from silently receiving a neutral score
 * and producing a misleading supplier recommendation.
 */

export type DeliveryTrigger = 'UPON_PO' | 'DAYS_AFTER_PO' | 'FIXED_DATE' | 'EXPLICIT_EXCEPTION';
export type PaymentTrigger =
  | 'ON_DELIVERY'
  | 'DAYS_AFTER_DELIVERY'
  | 'DAYS_AFTER_INVOICE'
  | 'INSTALLMENT_OR_MILESTONE'
  | 'ADVANCE'
  | 'EXPLICIT_EXCEPTION';

export interface ParsedDeliveryTerm {
  valid: boolean;
  raw: string;
  normalized: string | null;
  score: number | null;
  days: number | null;
  trigger: DeliveryTrigger | null;
  isExplicitException: boolean;
  reason?: string;
}

export interface ParsedPaymentTerm {
  valid: boolean;
  raw: string;
  normalized: string | null;
  score: number | null;
  paymentTermsDays: number | null;
  trigger: PaymentTrigger | null;
  isExplicitException: boolean;
  reason?: string;
}

const EXPLICIT_NA_RE = /^(?:n\/a|na|not\s+applicable|exempt)\s*(?:[-–—:]\s*|\()(.{4,})\)?$/i;

// Bare payment method names WITHOUT credit/timing commitment (must NOT be accepted as payment terms!)
const BARE_PAYMENT_METHOD_RE = /^(?:bank\s*transfer|wire\s*transfer|check|cheque|gcash|online\s*transfer|deposit|eft|fund\s*transfer)$/i;

export function parseDeliveryPeriod(input: unknown): ParsedDeliveryTerm {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw) {
    return {
      valid: false,
      raw: '',
      normalized: null,
      score: null,
      days: null,
      trigger: null,
      isExplicitException: false,
      reason: 'Missing delivery period (e.g., "On-hand", "7 Days", "14 Days after PO").',
    };
  }

  const naMatch = raw.match(EXPLICIT_NA_RE);
  if (naMatch) {
    return {
      valid: true,
      raw,
      normalized: `N/A — ${naMatch[1].trim()}`,
      score: 50,
      days: null,
      trigger: 'EXPLICIT_EXCEPTION',
      isExplicitException: true,
    };
  }

  if (/^(?:on[-\s]?hand|immediate(?:ly)?|same[-\s]?day|ex[-\s]?stock|in[-\s]?stock|ready\s*for\s*pick[-\s]?up|0\s*(?:calendar\s*|working\s*)?days?)$/i.test(raw)) {
    return {
      valid: true,
      raw,
      normalized: 'On-hand',
      score: 100,
      days: 0,
      trigger: 'UPON_PO',
      isExplicitException: false,
    };
  }

  // Match weeks (e.g., "1 week", "2-3 weeks", "2 weeks after PO")
  const weekMatch = raw.match(/^(\d+(?:\s*[-–to]+\s*(\d+))?)\s*(?:working\s*|calendar\s*)?weeks?(?:\s*(?:after|from)\s*(?:po|order|receipt\s*of\s*po|award|ntp))?$/i);
  if (weekMatch) {
    const hiWeeks = parseInt(weekMatch[2] || weekMatch[1], 10);
    const days = hiWeeks * 7;
    if (days >= 1 && days <= 180) {
      return scoreDeliveryDays(raw, days);
    }
  }

  // Match months (e.g., "1 month", "2 months after PO")
  const monthMatch = raw.match(/^(\d+)\s*months?(?:\s*(?:after|from)\s*(?:po|order|receipt\s*of\s*po))?$/i);
  if (monthMatch) {
    const days = parseInt(monthMatch[1], 10) * 30;
    if (days >= 1 && days <= 180) {
      return scoreDeliveryDays(raw, days);
    }
  }

  // Match days (e.g., "7 Days", "3-5 Days", "14 calendar days after PO", "30 working days ARO")
  const dayMatch = raw.match(/^(\d+)(?:\s*[-–to]+\s*(\d+))?\s*(?:working\s*|business\s*|calendar\s*)?days?(?:\s*(?:aro|after\s*(?:receipt\s*of\s*)?po|from\s*po|after\s*order|lead\s*time))?$/i);
  if (dayMatch) {
    const hiDays = parseInt(dayMatch[2] || dayMatch[1], 10);
    if (hiDays >= 1 && hiDays <= 180) {
      return scoreDeliveryDays(raw, hiDays);
    }
  }

  return {
    valid: false,
    raw,
    normalized: null,
    score: null,
    days: null,
    trigger: null,
    isExplicitException: false,
    reason: `Unrecognized delivery period "${raw}". Use e.g. "On-hand", "7 Days", "14 Days after PO", "30 Days", or documented "N/A — <reason>".`,
  };
}

function scoreDeliveryDays(raw: string, days: number): ParsedDeliveryTerm {
  let score = 25;
  if (days <= 0) score = 100;
  else if (days <= 7) score = 90;
  else if (days <= 14) score = 80;
  else if (days <= 30) score = 60;
  else if (days <= 45) score = 40;
  else score = 25;

  return {
    valid: true,
    raw,
    normalized: `${days} Days after PO`,
    score,
    days,
    trigger: 'DAYS_AFTER_PO',
    isExplicitException: false,
  };
}

export function parsePaymentTerms(input: unknown): ParsedPaymentTerm {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw) {
    return {
      valid: false,
      raw: '',
      normalized: null,
      score: null,
      paymentTermsDays: null,
      trigger: null,
      isExplicitException: false,
      reason: 'Missing payment terms (e.g., "COD", "30 Days after Delivery", "50% Down / 50% Delivery").',
    };
  }

  const naMatch = raw.match(EXPLICIT_NA_RE);
  if (naMatch) {
    return {
      valid: true,
      raw,
      normalized: `N/A — ${naMatch[1].trim()}`,
      score: 50,
      paymentTermsDays: 0,
      trigger: 'EXPLICIT_EXCEPTION',
      isExplicitException: true,
    };
  }

  if (BARE_PAYMENT_METHOD_RE.test(raw)) {
    return {
      valid: false,
      raw,
      normalized: null,
      score: null,
      paymentTermsDays: null,
      trigger: null,
      isExplicitException: false,
      reason: `"${raw}" specifies a payment method rather than payment terms. Specify timing (e.g., "COD", "Bank Transfer on Delivery", "30 Days after Delivery", or "50% Down / 50% Delivery").`,
    };
  }

  // Advance / Prepaid
  if (/^(?:100%\s*)?(?:advance(?:\s*payment)?|prepaid|cash\s*in\s*advance|cia|full\s*payment\s*before\s*delivery)$/i.test(raw)) {
    return {
      valid: true,
      raw,
      normalized: '100% Advance',
      score: 35,
      paymentTermsDays: 0,
      trigger: 'ADVANCE',
      isExplicitException: false,
    };
  }

  // COD / Cash / On Delivery
  if (/^(?:cod|c\.o\.d\.?|cash|cash\s*(?:on|upon)\s*delivery|(?:bank\s*transfer|check|cheque)\s*(?:on|upon)\s*delivery|payable\s*(?:on|upon)\s*delivery|0\s*days?)$/i.test(raw)) {
    return {
      valid: true,
      raw,
      normalized: 'COD',
      score: 50,
      paymentTermsDays: 0,
      trigger: 'ON_DELIVERY',
      isExplicitException: false,
    };
  }

  // Installment / Downpayment / Progress Billing (e.g., "50% Down / 50% Delivery", "30% Down / 70% Net 15", "Progress Billing")
  if (/(?:%|down\s*payment|downpayment|\bdown\b|installment|milestone|progress\s*billing)/i.test(raw)) {
    const trailingDaysMatch = raw.match(/(?:net|pdc)?\s*(\d+)\s*days?/i);
    const trailingDays = trailingDaysMatch ? parseInt(trailingDaysMatch[1], 10) : 0;
    return {
      valid: true,
      raw,
      normalized: raw,
      score: 70,
      paymentTermsDays: trailingDays,
      trigger: 'INSTALLMENT_OR_MILESTONE',
      isExplicitException: false,
    };
  }

  // Credit days: "60 Days", "Net 30", "PDC 30", "30 Days after Delivery", "15 Days after Invoice", "Net 45 Days"
  const creditMatch = raw.match(/^(?:(?:net|pdc|credit|terms?)\s*)?(\d+)\s*(?:calendar\s*|working\s*)?(?:days?)?(?:\s*(?:credit|pdc|net))?(?:\s*(?:after|from)\s*(delivery|receipt|invoice(?:\s*acceptance)?|billing|po))?$/i);
  if (creditMatch) {
    const days = parseInt(creditMatch[1], 10);
    const hasCreditKeyword = /\b(?:days?|net|pdc|credit)\b/i.test(raw);
    if (hasCreditKeyword && days >= 1 && days <= 180) {
      const triggerText = (creditMatch[2] || '').toLowerCase();
      const trigger: PaymentTrigger = triggerText.includes('invoice') || triggerText.includes('billing')
        ? 'DAYS_AFTER_INVOICE'
        : 'DAYS_AFTER_DELIVERY';
      let score = 75;
      if (days >= 60) score = 100;
      else if (days >= 45) score = 95;
      else if (days >= 30) score = 90;
      else if (days >= 15) score = 80;
      else score = 75;
      const labelSuffix = trigger === 'DAYS_AFTER_INVOICE' ? 'after Invoice' : 'after Delivery';
      return {
        valid: true,
        raw,
        normalized: `${days} Days ${labelSuffix}`,
        score,
        paymentTermsDays: days,
        trigger,
        isExplicitException: false,
      };
    }
  }

  return {
    valid: false,
    raw,
    normalized: null,
    score: null,
    paymentTermsDays: null,
    trigger: null,
    isExplicitException: false,
    reason: `Unrecognized payment terms "${raw}". Use e.g. "COD", "15 Days", "30 Days after Delivery", "60 Days", "50% Down / 50% Delivery", "100% Advance", or documented "N/A — <reason>".`,
  };
}

export interface WeightedQuoteInput {
  quotationId: string;
  supplierId: string;
  supplierName: string;
  totalAmount: number;
  deliveryPeriod: string | null | undefined;
  paymentTerms: string | null | undefined;
}

export interface ScoredQuoteResult {
  quotationId: string;
  supplierId: string;
  supplierName: string;
  totalAmount: number;
  delivery: ParsedDeliveryTerm;
  payment: ParsedPaymentTerm;
  priceScore: number;
  deliveryScore: number;
  paymentScore: number;
  totalScore: number;
  rank: number;
  isRecommended: boolean;
  rationale: string;
}

export function evaluateWeightedQuotations(quotes: WeightedQuoteInput[]): {
  valid: boolean;
  incomplete: Array<{ supplierId: string; supplierName: string; issues: string[] }>;
  tied: boolean;
  recommendedSupplierId: string | null;
  ranked: ScoredQuoteResult[];
} {
  const incomplete: Array<{ supplierId: string; supplierName: string; issues: string[] }> = [];
  const parsed = quotes.map((q) => {
    const delivery = parseDeliveryPeriod(q.deliveryPeriod);
    const payment = parsePaymentTerms(q.paymentTerms);
    const issues: string[] = [];
    if (!Number.isFinite(q.totalAmount) || q.totalAmount <= 0) issues.push('Invalid total quoted amount.');
    if (!delivery.valid) issues.push(delivery.reason || 'Invalid delivery period.');
    if (!payment.valid) issues.push(payment.reason || 'Invalid payment terms.');
    if (issues.length) {
      incomplete.push({ supplierId: q.supplierId, supplierName: q.supplierName, issues });
    }
    return { ...q, delivery, payment };
  });

  if (incomplete.length > 0 || parsed.length === 0) {
    return { valid: false, incomplete, tied: false, recommendedSupplierId: null, ranked: [] };
  }

  const minPrice = Math.min(...parsed.map((q) => q.totalAmount));
  const scored = parsed.map((q) => {
    const priceScore = (minPrice / q.totalAmount) * 100;
    const deliveryScore = q.delivery.score as number;
    const paymentScore = q.payment.score as number;
    const totalScore = Number((priceScore * 0.6 + deliveryScore * 0.2 + paymentScore * 0.2).toFixed(4));
    return { ...q, priceScore, deliveryScore, paymentScore, totalScore };
  });

  scored.sort((a, b) => b.totalScore - a.totalScore);
  const topScore = scored[0].totalScore;
  const tied = scored.filter((q) => Math.abs(q.totalScore - topScore) < 0.0001).length > 1;

  const ranked: ScoredQuoteResult[] = scored.map((q) => {
    const rank = 1 + scored.filter((other) => other.totalScore > q.totalScore + 0.0001).length;
    const isRecommended = !tied && rank === 1;
    const rationale = `Price ${q.priceScore.toFixed(2)}/100 (60%) · Delivery ${q.deliveryScore}/100 (20%) · Payment ${q.paymentScore}/100 (20%)`;
    return {
      quotationId: q.quotationId,
      supplierId: q.supplierId,
      supplierName: q.supplierName,
      totalAmount: q.totalAmount,
      delivery: q.delivery,
      payment: q.payment,
      priceScore: q.priceScore,
      deliveryScore: q.deliveryScore,
      paymentScore: q.paymentScore,
      totalScore: q.totalScore,
      rank,
      isRecommended,
      rationale,
    };
  });

  return {
    valid: true,
    incomplete: [],
    tied,
    recommendedSupplierId: tied ? null : ranked[0].supplierId,
    ranked,
  };
}
