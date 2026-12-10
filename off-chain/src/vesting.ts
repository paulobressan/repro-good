import { mConStr0, mConStr1 } from "@meshsdk/core";

// Off-chain helpers for the `vesting` validator (on-chain/validators/vesting.ak).
// Builds the datum and redeemers in the exact Constr layout the validator
// expects, and answers "can this party act now?" with the same rules, so a
// frontend can disable buttons instead of failing at submission.

/** A vesting position as stored in the datum. Key hashes are hex. */
export type VestingPosition = {
  /** Payment key hash of the beneficiary (28 bytes, hex). */
  beneficiary: string;
  /** Payment key hash of the funder (28 bytes, hex). */
  funder: string;
  /** POSIX time in milliseconds after which the beneficiary may claim. */
  unlockAt: number;
};

const KEY_HASH = /^[0-9a-f]{56}$/;

/** Throws if the position could never be spent as intended. */
export function validatePosition(p: VestingPosition): void {
  if (!KEY_HASH.test(p.beneficiary)) throw new Error("beneficiary must be a 28-byte hex key hash");
  if (!KEY_HASH.test(p.funder)) throw new Error("funder must be a 28-byte hex key hash");
  if (!Number.isSafeInteger(p.unlockAt) || p.unlockAt <= 0) {
    throw new Error("unlockAt must be a positive POSIX time in milliseconds");
  }
  if (p.beneficiary === p.funder) throw new Error("beneficiary and funder must differ");
}

/** Datum: Constr 0 [beneficiary, funder, unlock_at]. */
export function vestingDatum(p: VestingPosition) {
  validatePosition(p);
  return mConStr0([p.beneficiary, p.funder, p.unlockAt]);
}

/** Redeemer for the beneficiary's claim: Constr 0 []. */
export const claimRedeemer = () => mConStr0([]);

/** Redeemer for the funder's cancel: Constr 1 []. */
export const cancelRedeemer = () => mConStr1([]);

/** A transaction validity window in POSIX ms (both ends inclusive). */
export type Window = { from: number; to: number };

/**
 * Claim is valid when the whole window starts at or after the deadline.
 * Mirrors `starts_after` on-chain.
 */
export function canClaim(p: VestingPosition, w: Window): boolean {
  return w.from <= w.to && w.from >= p.unlockAt;
}

/**
 * Cancel is valid when the whole window ends strictly before the deadline.
 * Mirrors `ends_before` on-chain.
 */
export function canCancel(p: VestingPosition, w: Window): boolean {
  return w.from <= w.to && w.to < p.unlockAt;
}

/**
 * Picks a validity window for acting at `now`: claims start no earlier than
 * the deadline, cancels end before it. Returns null when the action is no
 * longer (or not yet) possible within `ttlMs`.
 */
export function windowFor(
  action: "claim" | "cancel",
  p: VestingPosition,
  now: number,
  ttlMs = 10 * 60 * 1000,
): Window | null {
  if (action === "claim") {
    if (now < p.unlockAt) return null;
    return { from: now, to: now + ttlMs };
  }
  if (now >= p.unlockAt) return null;
  return { from: now, to: Math.min(now + ttlMs, p.unlockAt - 1) };
}
