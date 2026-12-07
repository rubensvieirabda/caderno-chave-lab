// Gerador deterministico do banco: sql.js (mesma engine WASM do navegador), sem timestamp.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import initSqlJs from "sql.js";

const ROOT = process.cwd();
const catalogBytes = fs.readFileSync(path.join(ROOT, "content", "catalog.json"));
const { levels: LEVELS, questions: QUESTIONS_RAW, feedback_catalog: FEEDBACK_CATALOG } = JSON.parse(catalogBytes);
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const OUTPUT_DIR = path.join(ROOT, "public", "data");
const OUTPUT_DB = path.join(OUTPUT_DIR, "caderno_chave.db");

export { buildBrazilianChaveTree };
function countDecimals(numStr) {
  const parts = numStr.split(",");
  return parts.length === 2 ? parts[1].length : 0;
}

function scaleDecimalString(numStr, places) {
  const [intPart, fracPart = ""] = numStr.split(",");
  const padded = fracPart.padEnd(places, "0");
  return String(Number(`${intPart}${padded}`));
}

/**
 * Gera a arvore deterministica do Metodo da Chave brasileiro em aritmetica inteira exata.
 */
function buildBrazilianChaveTree(dividendDisplay, divisorDisplay, mode) {
  let workDividend = dividendDisplay;
  let workDivisor = divisorDisplay;
  let scaleFactor = 1;

  if (mode === "decimal_divisor") {
    const maxDec = Math.max(countDecimals(dividendDisplay), countDecimals(divisorDisplay));
    scaleFactor = 10 ** maxDec;
    workDividend = scaleDecimalString(dividendDisplay, maxDec);
    workDivisor = scaleDecimalString(divisorDisplay, maxDec);
  }

  const divisorInt = Number(workDivisor);
  const [intDigitsStr, fracDigitsStr = ""] = workDividend.split(",");
  const cascadeSteps = [];
  let quotientChars = [];
  let current = 0;
  let started = false;
  let stepIndex = 0;

  // 1. Parte inteira
  for (let i = 0; i < intDigitsStr.length; i++) {
    const digit = Number(intDigitsStr[i]);
    current = current * 10 + digit;

    if (!started) {
      if (current < divisorInt && i < intDigitsStr.length - 1) {
        continue;
      }
      started = true;
    }

    const qDigit = Math.floor(current / divisorInt);
    const product = qDigit * divisorInt;
    const rem = current - product;

    quotientChars.push(String(qDigit));
    cascadeSteps.push({
      stepIndex: stepIndex++,
      partialDividend: String(current),
      quotientDigit: String(qDigit),
      subtractedProduct: String(product),
      partialRemainder: String(rem),
      broughtDownDigit: i === 0 ? null : String(digit),
      isIntercalatedZero: qDigit === 0 && stepIndex > 1,
      crossedDecimal: false
    });
    current = rem;
  }

  // 2. Parte fracionaria do dividendo (Nivel 6)
  if (fracDigitsStr.length > 0) {
    quotientChars.push(",");
    for (let i = 0; i < fracDigitsStr.length; i++) {
      const digit = Number(fracDigitsStr[i]);
      current = current * 10 + digit;
      const qDigit = Math.floor(current / divisorInt);
      const product = qDigit * divisorInt;
      const rem = current - product;

      quotientChars.push(String(qDigit));
      cascadeSteps.push({
        stepIndex: stepIndex++,
        partialDividend: String(current),
        quotientDigit: String(qDigit),
        subtractedProduct: String(product),
        partialRemainder: String(rem),
        broughtDownDigit: String(digit),
        isIntercalatedZero: qDigit === 0,
        crossedDecimal: i === 0
      });
      current = rem;
    }
  }

  // 3. Continuacao decimal por acrescimo de zeros (Nivel 5)
  if (mode === "continue_decimal" && current > 0) {
    quotientChars.push(",");
    let guard = 0;
    while (current > 0 && guard < 4) {
      current = current * 10;
      const qDigit = Math.floor(current / divisorInt);
      const product = qDigit * divisorInt;
      const rem = current - product;

      quotientChars.push(String(qDigit));
      cascadeSteps.push({
        stepIndex: stepIndex++,
        partialDividend: String(current),
        quotientDigit: String(qDigit),
        subtractedProduct: String(product),
        partialRemainder: String(rem),
        broughtDownDigit: "0",
        isIntercalatedZero: qDigit === 0,
        crossedDecimal: guard === 0
      });
      current = rem;
      guard++;
    }
  }

  const expectedQuotient = quotientChars.join("");
  const expectedRemainder = String(current);

  // Esqueleto vetorial normalizado (0..1) da chave para overlay de calibragem
  const referenceVector = {
    chaveBracket: [
      [[0.52, 0.08], [0.52, 0.34]],
      [[0.52, 0.34], [0.92, 0.34]]
    ],
    sectors: {
      dividend: { x: 0.05, y: 0.08, w: 0.44, h: 0.24 },
      divisor: { x: 0.55, y: 0.08, w: 0.37, h: 0.24 },
      quotient: { x: 0.55, y: 0.38, w: 0.37, h: 0.24 },
      cascade: { x: 0.05, y: 0.36, w: 0.44, h: 0.58 }
    }
  };

  return {
    expectedQuotient,
    expectedRemainder,
    isExact: current === 0 ? 1 : 0,
    tree: {
      normalizedDividend: workDividend,
      normalizedDivisor: workDivisor,
      scaleFactor,
      steps: cascadeSteps
    },
    referenceVector
  };
}

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

async function runSeed() {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.exec(fs.readFileSync(path.join(ROOT, "scripts", "schema.sql"), "utf8"));
  const run = (sql, params) => db.run(sql, params);
  db.exec("BEGIN");
  for (const l of [...LEVELS].sort(byId))
    run("INSERT INTO levels (id, slug, title, description, pedagogical_focus, order_index) VALUES (?,?,?,?,?,?)",
      [l.id, l.slug, l.title, l.description, l.pedagogical_focus, l.order_index]);
  for (const f of [...FEEDBACK_CATALOG].sort((a, b) => (a.code < b.code ? -1 : 1)))
    run("INSERT INTO feedback_catalog (code, severity, title, guidance_template) VALUES (?,?,?,?)",
      [f.code, f.severity, f.title, f.guidance_template]);
  for (const q of [...QUESTIONS_RAW].sort(byId)) {
    const b = buildBrazilianChaveTree(q.dividend, q.divisor, q.mode);
    run(`INSERT INTO questions (id, level_id, mode, dividend_display, divisor_display, expected_quotient,
      expected_remainder, is_exact, expected_chave_tree_json, reference_vector_json, trap_tags_json)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [q.id, q.level_id, q.mode, q.dividend, q.divisor, b.expectedQuotient, b.expectedRemainder, b.isExact,
       JSON.stringify(b.tree), JSON.stringify(b.referenceVector), JSON.stringify(q.traps)]);
  }
  const meta = [
    ["schema_version", "1.0.0"],
    ["engine_version", pkg.version],
    ["content_sha256", crypto.createHash("sha256").update(catalogBytes).digest("hex")],
    ["question_count", String(QUESTIONS_RAW.length)]
  ];
  for (const m of meta) run("INSERT INTO db_metadata (key, value) VALUES (?, ?)", m);
  db.exec("COMMIT");
  db.exec("VACUUM");
  const bytes = Buffer.from(db.export());
  db.close();
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.writeFileSync(OUTPUT_DB, bytes);
  const sha = crypto.createHash("sha256").update(bytes).digest("hex");
  fs.writeFileSync(OUTPUT_DB + ".sha256", `${sha}  caderno_chave.db\n`);
  console.log(`[SEED OK] ${(bytes.length / 1024).toFixed(1)} KB | SHA-256: ${sha}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) await runSeed();
