import { describe, expect, it } from "vitest";
import {
  canCancel,
  canClaim,
  cancelRedeemer,
  claimRedeemer,
  vestingDatum,
  windowFor,
  type VestingPosition,
} from "./vesting.js";

const alice = "a".repeat(56);
const bob = "b".repeat(56);
const unlockAt = 1_750_000_000_000;
const pos: VestingPosition = { beneficiary: alice, funder: bob, unlockAt };

describe("vestingDatum", () => {
  it("encodes Constr 0 [beneficiary, funder, unlock_at]", () => {
    const d = vestingDatum(pos) as { alternative: number; fields: unknown[] };
    expect(d.alternative).toBe(0);
    expect(d.fields).toEqual([alice, bob, unlockAt]);
  });

  it("rejects malformed key hashes and deadlines", () => {
    expect(() => vestingDatum({ ...pos, beneficiary: "zz" })).toThrow(/beneficiary/);
    expect(() => vestingDatum({ ...pos, funder: "ab" })).toThrow(/funder/);
    expect(() => vestingDatum({ ...pos, unlockAt: 0 })).toThrow(/unlockAt/);
    expect(() => vestingDatum({ ...pos, funder: alice })).toThrow(/differ/);
  });
});

describe("redeemers", () => {
  it("claim is Constr 0 and cancel is Constr 1", () => {
    expect((claimRedeemer() as { alternative: number }).alternative).toBe(0);
    expect((cancelRedeemer() as { alternative: number }).alternative).toBe(1);
  });
});

describe("timing rules mirror the validator", () => {
  it("claim needs the whole window at or after the deadline", () => {
    expect(canClaim(pos, { from: unlockAt, to: unlockAt + 1 })).toBe(true);
    expect(canClaim(pos, { from: unlockAt - 1, to: unlockAt + 1 })).toBe(false);
  });

  it("cancel needs the whole window strictly before the deadline", () => {
    expect(canCancel(pos, { from: 0, to: unlockAt - 1 })).toBe(true);
    expect(canCancel(pos, { from: 0, to: unlockAt })).toBe(false);
  });

  it("rejects inverted windows", () => {
    expect(canClaim(pos, { from: unlockAt + 5, to: unlockAt })).toBe(false);
    expect(canCancel(pos, { from: 10, to: 5 })).toBe(false);
  });
});

describe("windowFor", () => {
  it("gives a claim window only after the deadline", () => {
    expect(windowFor("claim", pos, unlockAt - 1)).toBeNull();
    const w = windowFor("claim", pos, unlockAt + 10, 1000)!;
    expect(w).toEqual({ from: unlockAt + 10, to: unlockAt + 1010 });
    expect(canClaim(pos, w)).toBe(true);
  });

  it("clamps a cancel window to end before the deadline", () => {
    const w = windowFor("cancel", pos, unlockAt - 100, 10_000)!;
    expect(w.to).toBe(unlockAt - 1);
    expect(canCancel(pos, w)).toBe(true);
    expect(windowFor("cancel", pos, unlockAt)).toBeNull();
  });
});
