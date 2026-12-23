/**
 * Deterministic Sandbox Test Cards & Scenario Triggers.
 * All numbers pass the Luhn check and map deterministically to payment outcomes.
 */

export type TestScenario =
  | "approve"
  | "insufficient_funds"
  | "expired_card"
  | "invalid_cvc"
  | "fraud_suspected"
  | "requires_3ds"
  | "issuer_timeout"
  | "do_not_honor";

export interface SandboxTestCard {
  id: string;
  pan: string;
  brand: "visa" | "mastercard" | "amex";
  expMonth: number;
  expYear: number;
  cvc: string;
  scenario: TestScenario;
  labelEs: string;
  labelEn: string;
  descriptionEs: string;
  descriptionEn: string;
}

export const SANDBOX_TEST_CARDS: SandboxTestCard[] = [
  {
    id: "visa_ok",
    pan: "4242424242424242",
    brand: "visa",
    expMonth: 12,
    expYear: 2029,
    cvc: "424",
    scenario: "approve",
    labelEs: "Aprobación Exitosa (Visa)",
    labelEn: "Instant Approval (Visa)",
    descriptionEs: "Pago aprobado sin fricción ni reto 3DS.",
    descriptionEn: "Frictionless approval without 3DS challenge.",
  },
  {
    id: "mc_ok",
    pan: "5555555555554444",
    brand: "mastercard",
    expMonth: 10,
    expYear: 2029,
    cvc: "555",
    scenario: "approve",
    labelEs: "Aprobación Exitosa (Mastercard)",
    labelEn: "Instant Approval (Mastercard)",
    descriptionEs: "Aprobación inmediata por red Mastercard.",
    descriptionEn: "Instant approval via Mastercard network.",
  },
  {
    id: "visa_3ds",
    pan: "4000002500003155",
    brand: "visa",
    expMonth: 11,
    expYear: 2029,
    cvc: "315",
    scenario: "requires_3ds",
    labelEs: "Reto 3D Secure / OTP",
    labelEn: "3D Secure / OTP Challenge",
    descriptionEs: "Dispara modal 3DS. OTP válido: 123456 | Fallo: 000000.",
    descriptionEn: "Triggers 3DS modal. Valid OTP: 123456 | Fail: 000000.",
  },
  {
    id: "visa_nsf",
    pan: "4000000000009995",
    brand: "visa",
    expMonth: 8,
    expYear: 2029,
    cvc: "995",
    scenario: "insufficient_funds",
    labelEs: "Fondos Insuficientes",
    labelEn: "Insufficient Funds",
    descriptionEs: "El banco emisor rechaza con código ISO 51.",
    descriptionEn: "Issuing bank declines with ISO code 51.",
  },
  {
    id: "visa_expired",
    pan: "4000000000000069",
    brand: "visa",
    expMonth: 1,
    expYear: 2029,
    cvc: "069",
    scenario: "expired_card",
    labelEs: "Tarjeta Expirada (Emisor)",
    labelEn: "Expired Card (Issuer)",
    descriptionEs: "Rechazada por el emisor con código ISO 54.",
    descriptionEn: "Declined by issuer with ISO code 54.",
  },
  {
    id: "visa_cvc",
    pan: "4000000000000127",
    brand: "visa",
    expMonth: 9,
    expYear: 2029,
    cvc: "127",
    scenario: "invalid_cvc",
    labelEs: "CVC / CVV Inválido",
    labelEn: "Invalid CVC / CVV",
    descriptionEs: "Fallo en verificación criptográfica de código de seguridad.",
    descriptionEn: "Cryptographic security code verification failure.",
  },
  {
    id: "mc_fraud",
    pan: "5105105105105100",
    brand: "mastercard",
    expMonth: 7,
    expYear: 2029,
    cvc: "911",
    scenario: "fraud_suspected",
    labelEs: "Bloqueo Antifraude (Alto Riesgo)",
    labelEn: "Antifraud Block (High Risk)",
    descriptionEs: "Motor de riesgo asigna score > 85 y bloquea preventivamente.",
    descriptionEn: "Risk engine assigns score > 85 and blocks transaction.",
  },
  {
    id: "amex_timeout",
    pan: "378282246310005",
    brand: "amex",
    expMonth: 6,
    expYear: 2029,
    cvc: "1005",
    scenario: "issuer_timeout",
    labelEs: "Timeout del Banco Emisor",
    labelEn: "Issuer Bank Timeout",
    descriptionEs: "Simula latencia alta y timeout de red (estado failed).",
    descriptionEn: "Simulates high latency and network timeout (failed).",
  },
];

export const SANDBOX_3DS_VALID_OTP = "123456";

export function resolveScenarioFromInput(params: {
  pan?: string;
  amountMinor: number;
  explicitScenario?: TestScenario;
  methodType: "card" | "pse" | "qr_wallet";
}): TestScenario {
  if (params.explicitScenario) return params.explicitScenario;

  if (params.methodType === "card" && params.pan) {
    const clean = params.pan.replace(/\D/g, "");
    const match = SANDBOX_TEST_CARDS.find((c) => c.pan === clean);
    if (match) return match.scenario;
  }

  // Optional amount-based deterministic triggers (ending in .99 -> timeout, .51 -> insufficient funds)
  const mod100 = params.amountMinor % 100;
  if (mod100 === 99) return "issuer_timeout";
  if (mod100 === 51) return "insufficient_funds";

  return "approve";
}
