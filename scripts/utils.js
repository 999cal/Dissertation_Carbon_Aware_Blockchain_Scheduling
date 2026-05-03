/**
 * utils.js
 * Shared helpers. Supports simulated-time mode where the entire carbon
 * trace is compressed into a short real-time window.
 */

const fs   = require("fs");
const path = require("path");

// ── Energy / emissions model ───────────────────────────────────────────────
const ENERGY_A = 1e-6;
const ENERGY_B = 2e-9;

function estimateEnergy(gasUsed) {
  return ENERGY_A + ENERGY_B * gasUsed;
}

function estimateEmissions(energyKWh, carbonIntensity) {
  return energyKWh * carbonIntensity;
}

// ── Carbon data ────────────────────────────────────────────────────────────

function loadCarbonData() {
  const filePath = path.join(__dirname, "../data/carbonData.json");
  if (!fs.existsSync(filePath)) {
    throw new Error("data/carbonData.json not found. Run: npm run fetch:carbon");
  }
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  return raw.entries.map(e => ({
    fromMs:    new Date(e.from).getTime(),
    toMs:      new Date(e.to).getTime(),
    intensity: e.intensity,
    index:     e.index ?? "unknown"
  })).sort((a, b) => a.fromMs - b.fromMs);
}

/**
 * Get carbon intensity for a given simulated trace position.
 * @param {Array}  carbonData
 * @param {number} simulatedMs  position within the trace (absolute ms timestamp)
 */
function getCarbonIntensityAtTime(carbonData, simulatedMs) {
  const entry = carbonData.find(e => simulatedMs >= e.fromMs && simulatedMs < e.toMs);
  if (entry) return entry.intensity;
  // clamp to last entry
  return carbonData[carbonData.length - 1].intensity;
}

/**
 * Convert a fraction [0,1) of the trace to an absolute trace timestamp (ms).
 */
function fractionToTraceMs(carbonData, fraction) {
  const start = carbonData[0].fromMs;
  const end   = carbonData[carbonData.length - 1].toMs;
  return start + fraction * (end - start);
}

// ── Workload / deployment loaders ──────────────────────────────────────────

function loadWorkload() {
  const filePath = path.join(__dirname, "../data/workload.json");
  if (!fs.existsSync(filePath)) {
    throw new Error("data/workload.json not found. Run: npm run generate:workload");
  }
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function loadDeployment() {
  const filePath = path.join(__dirname, "../data/deployment.json");
  if (!fs.existsSync(filePath)) {
    throw new Error("data/deployment.json not found. Run: npm run deploy");
  }
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

// ── Sleep ──────────────────────────────────────────────────────────────────

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ── Result saving ──────────────────────────────────────────────────────────

function saveResults(scheduler, results) {
  const dir = path.join(__dirname, "../results");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const baseName  = `${scheduler}-${timestamp}`;

  fs.writeFileSync(
    path.join(dir, `${baseName}.json`),
    JSON.stringify({ scheduler, runAt: new Date().toISOString(), results }, null, 2)
  );

  if (results.length > 0) {
    const headers = Object.keys(results[0]).join(",");
    const rows    = results.map(r =>
      Object.values(r).map(v => {
        const s = String(v ?? "");
        return s.includes(",") ? `"${s}"` : s;
      }).join(",")
    );
    fs.writeFileSync(
      path.join(dir, `${baseName}.csv`),
      [headers, ...rows].join("\n")
    );
  }

  fs.writeFileSync(
    path.join(dir, `${scheduler}-latest.json`),
    JSON.stringify({ scheduler, runAt: new Date().toISOString(), results }, null, 2)
  );

  console.log(`\nResults saved:`);
  console.log(`  ${path.join(dir, baseName + ".json")}`);
  console.log(`  ${path.join(dir, baseName + ".csv")}`);
}

// ── Contract interaction ───────────────────────────────────────────────────

async function submitTransaction(contract, tx) {
  const { workloadType, parameter, logicalTxId } = tx;
  let receipt;
  switch (workloadType) {
    case "simple": receipt = await (await contract.submitSimple(logicalTxId, parameter)).wait(); break;
    case "medium": receipt = await (await contract.submitMedium(logicalTxId, parameter)).wait(); break;
    case "heavy":  receipt = await (await contract.submitHeavy(logicalTxId, parameter)).wait();  break;
    default: throw new Error(`Unknown workload type: ${workloadType}`);
  }
  return receipt;
}

// ── Progress bar ───────────────────────────────────────────────────────────

function progressBar(current, total, width = 30) {
  const pct  = current / total;
  const fill = Math.round(pct * width);
  const bar  = "█".repeat(fill) + "░".repeat(width - fill);
  return `[${bar}] ${current}/${total} (${(pct * 100).toFixed(1)}%)`;
}

module.exports = {
  estimateEnergy,
  estimateEmissions,
  loadCarbonData,
  getCarbonIntensityAtTime,
  fractionToTraceMs,
  loadWorkload,
  loadDeployment,
  sleep,
  saveResults,
  submitTransaction,
  progressBar,
  ENERGY_A,
  ENERGY_B
};
