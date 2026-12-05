import { describe, expect, it } from "vitest";
import { display, hasQuotation, key, normalise, printableTheme } from "../../src/builder/normalise.ts";

describe("normalise", () => {
  it("folds case, punctuation, emoji, accents and filler", () => {
    expect(normalise("🐸 Moon Frog")).toBe("moon frog");
    expect(normalise("OP_CAT")).toBe("op cat");
    expect(normalise("Post-Quantum Cat")).toBe("post quantum cat");
    expect(normalise("Quantum Coin")).toBe("quantum");
    expect(normalise("OFFICIAL TRUMP TOKEN")).toBe("trump");
    expect(normalise("𝐆𝐋𝐎𝐕𝐀")).toBe("glova");
    expect(normalise("Schrödinger cat")).toBe("schrodinger cat");
    expect(normalise("🚀")).toBe("");
  });

  it("key drops spaces", () => {
    expect(key(normalise("$OP_CAT"))).toBe(key(normalise("op cat")));
  });

  it("display removes quotation marks but keeps apostrophes", () => {
    expect(display('"GLOVA"')).toBe("GLOVA");
    expect(display("It's Not Over")).toBe("It's Not Over");
    expect(display("'quoted'  name")).toBe("quoted name");
    expect(display("＂GLOVA＂")).toBe("GLOVA");
    expect(display("「GLOVA」")).toBe("GLOVA");
  });

  it("quotation marks split words for grouping", () => {
    expect(key(normalise("Moon“Coin”"))).toBe(key(normalise("Moon")));
    expect(normalise('as"sassination', true)).toBe("assassination");
  });

  it("has_quotation", () => {
    expect(hasQuotation('"GLOVA"')).toBe(true);
    expect(hasQuotation("「GLOVA」")).toBe(true);
    expect(hasQuotation("'GLOVA'")).toBe(true);
    expect(hasQuotation("❝GLOVA❞")).toBe(true);
    expect(hasQuotation("″GLOVA″")).toBe(true);
    expect(display("‶GLOVA‷")).toBe("GLOVA");
    expect(hasQuotation("It's GLOVA")).toBe(false);
    expect(display("❝GLOVA❞")).toBe("GLOVA");
  });

  it("printable_theme is one name", () => {
    expect(printableTheme("It's Not Over.")).toBe("It's Not Over");
    expect(printableTheme("U.S. Army Inu")).toBe("U.S. Army Inu");
    expect(printableTheme("Mr. Beast")).toBe("Mr. Beast");
    for (const prose of ["GLOVA. Prices will double. More GLOVA", "Pump it! Moon", "Re: GLOVA",
      "one two three four five six seven eight nine"]) {
      expect(printableTheme(prose), prose).toBeNull();
    }
  });

  it("prints no invisible or run-reversing characters, and refuses disguised or overlong names", () => {
    expect(printableTheme("Gl\u200bova\u202e Cat\u00ad")).toBe("Glova Cat");
    expect(printableTheme("Gl\u200bova\u202e Cat\u00ad")).toBe(display("Glova Cat"));
    expect(printableTheme("Z\u0301\u0302\u0303\u0304alg\u0301o")).toBe("Z\u0301\u0302alg\u0301o".normalize("NFKC"));
    expect(printableTheme("Tеther USDT")).toBeNull(); // a Cyrillic e among Latin letters
    expect(printableTheme("Ρepe")).toBeNull(); // a Greek capital rho
    expect(printableTheme("Привет Мир")).toBe("Привет Мир"); // one script is fine
    expect(printableTheme("Moo Deng 猫")).toBe("Moo Deng 猫");
    expect(printableTheme("a".repeat(61))).toBeNull();
    expect(printableTheme("\u200e")).toBeNull();
    // Grouping keys keep the old split, so a story keeps its id from day to day.
    expect(normalise("Glova\u200bCoin")).toBe("glova");
  });
});
