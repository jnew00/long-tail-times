import { describe, expect, it } from "vitest";
import { formatWindow, halfWindow, windowMinutes, write } from "../../src/builder/headline.ts";

describe("headline", () => {
  it("window rounds up to the minute", () => {
    const a = new Date("2026-12-03T00:00:00Z");
    expect(windowMinutes(a, a)).toBe(1);
    expect(windowMinutes(a, new Date("2026-12-03T00:02:01Z"))).toBe(3);
  });

  it("window format", () => {
    expect(formatWindow(1)).toBe("1 minute");
    expect(formatWindow(60)).toBe("1 hour");
    expect(formatWindow(61)).toBe("1 hour 1 minute");
    expect(formatWindow(1416)).toBe("23 hours 36 minutes");
  });

  it("half window is the shortest span holding half the launches, the earliest on a tie", () => {
    const at = (hm: string) => new Date(`2026-12-03T${hm}:00Z`);
    // Five launches, so three make half: 10:00 to 10:05 beats 01:00 to 10:01.
    const w = halfWindow(["01:00", "10:00", "10:01", "10:05", "23:00"].map(at));
    expect([w.start, w.end, w.minutes]).toEqual([at("10:00"), at("10:05"), 5]);
    expect(halfWindow(["01:00", "01:10", "02:00", "02:10"].map(at)).start).toEqual(at("01:00"));
    expect(halfWindow([at("01:00")]).minutes).toBe(1);
  });

  it("template", () => {
    expect(write(1294, "GLOVA", 875)).toBe("1,294 tokens named for GLOVA launched, half within 14 hours 35 minutes.");
  });
});
