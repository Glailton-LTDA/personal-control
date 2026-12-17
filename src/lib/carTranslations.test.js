import { it, expect } from "vitest";
import pt from "../locales/car-care-pt.json";
import en from "../locales/car-care-en.json";
import es from "../locales/car-care-es.json";
it("provides the same car interface strings and interpolation placeholders in all supported languages", () => {
  const tokens = (value) =>
    [...value.matchAll(/{{([^}]+)}}/g)].map((match) => match[1]).sort();
  for (const other of [en, es]) {
    expect(Object.keys(other).sort()).toEqual(Object.keys(pt).sort());
    for (const scope of Object.keys(pt)) {
      expect(Object.keys(other[scope]).sort()).toEqual(
        Object.keys(pt[scope]).sort(),
      );
      for (const key of Object.keys(pt[scope])) {
        expect(other[scope][key].trim()).not.toBe("");
        expect(tokens(other[scope][key])).toEqual(tokens(pt[scope][key]));
      }
    }
  }
});
