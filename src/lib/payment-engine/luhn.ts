/**
 * Pure Card Validation & Brand Detection Module (Luhn Algorithm + BIN rules).
 * PCI-DSS style rule: PAN is NEVER persisted or logged — only validated in memory
 * and immediately reduced to brand + last4.
 */

export type CardBrand = "visa" | "mastercard" | "amex" | "discover" | "unknown";

export function sanitizePan(pan: string): string {
  return pan.replace(/\D/g, "");
}

export function isValidLuhn(rawPan: string): boolean {
  const digits = sanitizePan(rawPan);
  if (digits.length < 13 || digits.length > 19) return false;

  let sum = 0;
  let shouldDouble = false;

  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = Number.parseInt(digits[i], 10);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }

  return sum % 10 === 0;
}

export function detectCardBrand(rawPan: string): CardBrand {
  const digits = sanitizePan(rawPan);
  if (/^4\d{12}(\d{3})?(\d{3})?$/.test(digits) || digits.startsWith("4")) {
    return "visa";
  }
  if (
    /^5[1-5]/.test(digits) ||
    /^2(2[2-9][1-9]|2[3-9]\d|[3-6]\d{2}|7[0-1]\d|720)/.test(digits)
  ) {
    return "mastercard";
  }
  if (/^3[47]/.test(digits)) {
    return "amex";
  }
  if (/^6(?:011|5)/.test(digits)) {
    return "discover";
  }
  return "unknown";
}

export function isCardExpired(
  expMonth: number,
  expYear: number,
  now: Date = new Date()
): boolean {
  if (expMonth < 1 || expMonth > 12) return true;
  const fullYear = expYear < 100 ? 2000 + expYear : expYear;
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1;
  if (fullYear < currentYear) return true;
  if (fullYear === currentYear && expMonth < currentMonth) return true;
  return false;
}

export function extractLast4(rawPan: string): string {
  const digits = sanitizePan(rawPan);
  return digits.slice(-4);
}
