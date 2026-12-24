import { describe, it, expect } from "bun:test";
import { computeStreak, currentStreak } from "./streak";

describe("computeStreak", () => {
  it("keeps the streak when already active today", () => {
    expect(computeStreak("2024-01-15", "2024-01-15", 5)).toBe(5);
  });

  it("treats a same-day first activity as a streak of 1", () => {
    expect(computeStreak("2024-01-15", "2024-01-15", 0)).toBe(1);
  });

  it("increments the streak when the last activity was yesterday", () => {
    expect(computeStreak("2024-01-14", "2024-01-15", 5)).toBe(6);
  });

  it("handles month boundaries (incl. leap day) via UTC math", () => {
    expect(computeStreak("2024-02-29", "2024-03-01", 3)).toBe(4);
  });

  it("resets to 1 after a gap", () => {
    expect(computeStreak("2024-01-10", "2024-01-15", 9)).toBe(1);
  });

  it("resets to 1 when there is no prior activity", () => {
    expect(computeStreak(null, "2024-01-15", 4)).toBe(1);
  });
});

describe("currentStreak", () => {
  const today = "2026-12-24";

  it("shows the run when the learner practised today", () => {
    expect(currentStreak("2026-12-24", 6, today)).toBe(6);
  });

  it("shows the run when they practised yesterday, since today can still extend it", () => {
    expect(currentStreak("2026-12-23", 6, today)).toBe(6);
  });

  // The stored value only changes on an attempt, so it used to read 6 here.
  it("shows 0 once a day has been missed", () => {
    expect(currentStreak("2026-12-19", 6, today)).toBe(0);
  });

  it("shows 0 for someone who has never practised", () => {
    expect(currentStreak(null, 0, today)).toBe(0);
  });

  it("handles a month boundary", () => {
    expect(currentStreak("2026-11-30", 3, "2026-12-01")).toBe(3);
  });
});

