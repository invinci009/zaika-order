/* Type declarations for ./rules.mjs (dependency-free ordering domain rules). */
export declare function normalizeIndianPhone(raw: unknown): string | null;
export declare function isValidIndianPhone(raw: unknown): boolean;
export declare function isGenericGuestName(raw: unknown): boolean;
export declare function isValidGuestName(raw: unknown): boolean;
export declare function maskPhone(phone10: string): string;
export declare function formatPaise(paise: number): string;
export declare function isValidPaise(n: unknown): boolean;
export declare function computeQuote(
  lines: Array<{ item: { pricePaise: number }; quantity: number; selections: Array<{ pricePaise: number }> }>,
  taxRateBps: number,
  chargePaise: number
): { subtotalPaise: number; taxPaise: number; chargePaise: number; totalPaise: number };
export interface CouponDefinition {
  code: string;
  badge: string;
  title: string;
  subtitle: string;
  type: 'percent' | 'flat';
  value: number;
  valuePaise?: number;
  maxDiscount: number;
  maxDiscountPaise: number;
  minOrder: number;
  minOrderPaise: number;
  dineInOnly: boolean;
}
export declare const ROYAL_POINTS_INSTANT_TICKET: {
  readonly rewardId: string;
  readonly rewardName: string;
  readonly pointsCost: number;
  readonly discountPaise: number;
  readonly discountRupees: number;
};
export declare const COUPON_CATALOG: readonly CouponDefinition[];
export declare function evaluateCoupon(
  rawCode: unknown,
  ctx: { subtotalPaise: number; orderType?: 'DINE_IN' | 'PARCEL' | string }
): {
  valid: boolean;
  code: 'OK' | 'INVALID_CODE' | 'MIN_ORDER' | 'DINE_IN_ONLY';
  message: string;
  discountPaise: number;
  coupon: CouponDefinition | null;
};
export declare function computeQuoteWithDiscounts(
  lines: Array<{ item: { pricePaise: number }; quantity: number; selections: Array<{ pricePaise: number }> }>,
  taxRateBps: number,
  chargePaise: number,
  discounts?: { couponDiscountPaise?: number; loyaltyDiscountPaise?: number }
): {
  subtotalPaise: number;
  couponDiscountPaise: number;
  loyaltyDiscountPaise: number;
  discountPaise: number;
  taxablePaise: number;
  taxPaise: number;
  chargePaise: number;
  totalPaise: number;
};
export declare const FULFILMENT_STATES: readonly string[];
export declare function isAllowedTransition(from: string, to: string): boolean;
export declare function isTerminalFulfilment(state: string): boolean;
export declare const PAYMENT_STATES: readonly string[];
export declare function derivePaymentStatus(
  totalPaise: number,
  paidPaise: number,
  refundedPaise: number
): string;
export declare function outstandingPaise(
  totalPaise: number,
  paidPaise: number
): number;
export declare function formatOrderNumber(seq: number): string;
export declare function isParcelLabel(label?: string | null): boolean;
export declare function formatTableDisplay(label?: string | null): string;
export declare function compareTableLabels(a?: string | null, b?: string | null): number;
