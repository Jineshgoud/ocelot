import { afterEach, describe, expect, it, vi } from "vitest";
import { endRun, getRunDuration, getRunStart, peekRunStart } from "./run-clock";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("getRunStart", () => {
  it("returns the first-seen time and ignores a later seed once unseeded", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    const first = getRunStart("unseeded-then-seed");
    expect(first).toBe(1_000);

    vi.setSystemTime(5_000);
    const seeded = getRunStart("unseeded-then-seed", 2_000);
    expect(seeded).toBe(2_000);
  });

  it("keeps a seeded value and ignores a later different seed", () => {
    const seeded = getRunStart("seeded", 3_000);
    expect(seeded).toBe(3_000);
    expect(getRunStart("seeded", 9_000)).toBe(3_000);
  });

  it("creates an unseeded entry when no seed is given", () => {
    vi.useFakeTimers();
    vi.setSystemTime(7_000);
    expect(getRunStart("no-seed")).toBe(7_000);
    vi.setSystemTime(8_000);
    expect(getRunStart("no-seed")).toBe(7_000);
  });
});

describe("peekRunStart", () => {
  it("returns undefined without creating an entry", () => {
    expect(peekRunStart("never-seen")).toBeUndefined();

    vi.useFakeTimers();
    vi.setSystemTime(4_000);
    expect(getRunStart("never-seen", 2_500)).toBe(2_500);
    expect(peekRunStart("never-seen")).toBe(2_500);
  });
});

describe("endRun", () => {
  it("freezes the elapsed value and stays stable on a second call", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    getRunStart("ending");
    vi.setSystemTime(13_500);
    expect(endRun("ending")).toBe(3_500);
    vi.setSystemTime(20_000);
    expect(endRun("ending")).toBe(3_500);
    expect(getRunDuration("ending")).toBe(3_500);
  });
});

describe("cap", () => {
  it("holds at most 200 entries and evicts the oldest", () => {
    for (let i = 0; i < 201; i++) getRunStart(`cap-${i}`, 1_000 + i);
    expect(peekRunStart("cap-0")).toBeUndefined();
    expect(peekRunStart("cap-1")).toBe(1_001);
    expect(peekRunStart("cap-200")).toBe(1_200);
  });
});
