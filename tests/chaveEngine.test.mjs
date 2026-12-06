import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
import { buildBrazilianChaveTree } from "../scripts/seed-db.mjs";
const { questions } = JSON.parse(fs.readFileSync("content/catalog.json", "utf8"));
const toFrac = (s) => { const [i, f = ""] = s.split(","); return [BigInt(i + f), 10n ** BigInt(f.length)]; };
test("catalogo tem 28 questoes unicas", () => assert.equal(new Set(questions.map((q) => q.id)).size, 28));
for (const q of questions) test(`${q.id}: ${q.dividend} ÷ ${q.divisor}`, () => {
  const r = buildBrazilianChaveTree(q.dividend, q.divisor, q.mode);
  const [an, ad] = toFrac(q.dividend), [bn, bd] = toFrac(q.divisor);
  if (q.mode === "euclidean") {
    assert.equal(r.expectedQuotient, String(an / bn)); assert.equal(r.expectedRemainder, String(an % bn));
  } else if (r.isExact) {
    const [qn, qd] = toFrac(r.expectedQuotient.replace(/,$/, ""));
    assert.equal(qn * ad * bn, an * bd * qd); // quociente * divisor == dividendo
  }
  for (const s of r.tree.steps) assert.equal(Number(s.partialDividend) - Number(s.subtractedProduct), Number(s.partialRemainder));
});
