import { describe, expect, it } from "vitest";
import { UserError } from "../src/errors.js";
import { parseAddShop, parseAddress, parseId, parseName, parsePhone, parsePrice, parseQty } from "../src/validate.js";

describe("input checks (FR16)", () => {
  it("rejects a quantity of zero, negatives and more than 99", () => {
    expect(() => parseQty(0)).toThrow(UserError);
    expect(() => parseQty(-1)).toThrow(UserError);
    expect(() => parseQty(100)).toThrow(UserError);
    expect(() => parseQty(1.5)).toThrow(UserError);
    expect(parseQty(3)).toBe(3);
  });

  it("parses prices into cents", () => {
    expect(parsePrice("150")).toBe(15000);
    expect(parsePrice("150.5")).toBe(15050);
    expect(parsePrice("1,200.75")).toBe(120075);
    expect(parsePrice("80 birr")).toBe(8000);
    for (const bad of ["0", "0.00", "-5", "abc", "1.234", ""]) expect(() => parsePrice(bad)).toThrow(UserError);
  });

  it("checks names", () => {
    expect(parseName("  Shai   Bunna ")).toBe("Shai Bunna");
    expect(() => parseName("   ")).toThrow(UserError);
    expect(() => parseName("x".repeat(65))).toThrow(UserError);
  });

  it("checks phone numbers and addresses", () => {
    expect(parsePhone("+251 91 122 3344")).toBe("+251911223344");
    expect(parsePhone("0911-223-344")).toBe("0911223344");
    expect(() => parsePhone("12345")).toThrow(UserError);
    expect(() => parsePhone("call me")).toThrow(UserError);
    expect(parseAddress("Bole,  near Edna Mall")).toBe("Bole, near Edna Mall");
    expect(() => parseAddress("abc")).toThrow(UserError);
  });

  it("checks ids", () => {
    expect(parseId("42")).toBe(42);
    expect(() => parseId("0")).toThrow(UserError);
    expect(() => parseId("x")).toThrow(UserError);
  });

  it("parses /addshop arguments", () => {
    expect(parseAddShop("Abebe Shop | 123456789")).toEqual({ name: "Abebe Shop", ownerId: 123456789 });
    expect(() => parseAddShop("Abebe Shop")).toThrow(UserError);
    expect(() => parseAddShop("Abebe Shop | abc")).toThrow(UserError);
    expect(() => parseAddShop(" | 123")).toThrow(UserError);
  });
});
