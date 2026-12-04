import { describe, expect, it } from "vitest";
import { formatWindow, windowMinutes, write } from "../../src/builder/headline.ts";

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

  it("template", () => {
    expect(write(1294, "GLOVA", 875)).toBe("1,294 tokens named for GLOVA launched in 14 hours 35 minutes.");
  });
});
