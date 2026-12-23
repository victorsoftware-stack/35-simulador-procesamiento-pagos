/**
 * Transaction State Machine — Strict, deterministic transition guard.
 * Prevents duplicate captures, refunds on declined transactions, or invalid jumps.
 */

export type TransactionStatus =
  | "created"
  | "pending"
  | "requires_3ds"
  | "authorized"
  | "captured"
  | "succeeded"
  | "declined"
  | "failed"
  | "voided"
  | "refunded"
  | "partially_refunded"
  | "disputed";

export const ALLOWED_TRANSITIONS: Record<TransactionStatus, TransactionStatus[]> = {
  created: ["pending", "requires_3ds", "authorized", "captured", "succeeded", "declined", "failed"],
  pending: ["requires_3ds", "authorized", "captured", "succeeded", "declined", "failed"],
  requires_3ds: ["authorized", "captured", "succeeded", "declined", "failed"],
  authorized: ["captured", "succeeded", "voided", "failed"],
  captured: ["partially_refunded", "refunded", "disputed"],
  succeeded: ["partially_refunded", "refunded", "disputed"],
  partially_refunded: ["partially_refunded", "refunded", "disputed"],
  declined: [],
  failed: [],
  voided: [],
  refunded: [],
  disputed: ["refunded"],
};

export function canTransition(
  from: TransactionStatus,
  to: TransactionStatus
): boolean {
  const allowed = ALLOWED_TRANSITIONS[from];
  return Array.isArray(allowed) && allowed.includes(to);
}

export function assertTransition(
  from: TransactionStatus,
  to: TransactionStatus
): void {
  if (!canTransition(from, to)) {
    throw new Error(
      `Invalid transaction state transition: ${from} -> ${to}`
    );
  }
}

export function isRefundableStatus(status: TransactionStatus): boolean {
  return (
    status === "captured" ||
    status === "succeeded" ||
    status === "partially_refunded"
  );
}

export function isCapturableStatus(status: TransactionStatus): boolean {
  return status === "authorized";
}

export function isVoidableStatus(status: TransactionStatus): boolean {
  return status === "authorized";
}
