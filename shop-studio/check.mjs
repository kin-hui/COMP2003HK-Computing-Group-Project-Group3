import assert from "node:assert/strict";
import { THEMES, BUILTIN_PAGES, suggestTheme, slugifyShop, centsFromPrice, stockQty, sumCents } from "./studio.js";

assert.deepEqual([...THEMES], ["field", "bloom"]);
assert.deepEqual(BUILTIN_PAGES, ["storefront", "stock", "checkout", "payment"]);
assert.equal(suggestTheme("bold banner and product grid"), "field");
assert.equal(suggestTheme("vintage clothing showroom rack"), "field");
assert.equal(suggestTheme("organic food and local delivery basket"), "bloom");
assert.equal(suggestTheme("savor sauce pantry"), "bloom");
assert.equal(suggestTheme("hello"), "");
assert.equal(slugifyShop("Clothy Sell"), "clothysell");
assert.equal(slugifyShop("  Harbour & Pantry! "), "harbourpantry");
assert.equal(slugifyShop(""), "myshop");
assert.equal(centsFromPrice("80"), 8000);
assert.equal(centsFromPrice("80.5"), 8050);
assert.equal(centsFromPrice("HK$80.50"), 8050);
assert.equal(centsFromPrice("-1"), null);
assert.equal(centsFromPrice("abc"), null);
assert.equal(centsFromPrice("10000"), null);
assert.equal(centsFromPrice("9999.99"), 999999);
assert.equal(stockQty("12"), 12);
assert.equal(stockQty("-1"), null);
assert.equal(stockQty("10000"), null);
assert.equal(sumCents([{ qty: 2, cents: 8000 }]), 16000);

console.log("shop-studio checks passed");
