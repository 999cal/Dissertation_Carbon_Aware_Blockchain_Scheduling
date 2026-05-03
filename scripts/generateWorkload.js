/**
 * generateWorkload.js
 * Creates a transaction workload with four priority tiers mapped to workload types:
 *
 *   critical   → heavy    (submit instantly, financial/urgent contract calls)
 *   urgent     → medium   (submit instantly, user-triggered actions)
 *   standard   → simple   (delay moderately, routine updates)
 *   background → simple   (delay aggressively, batch/analytics)
 *
 * Simple transactions are split 50/50 between standard and background.
 */

const fs   = require("fs");
const path = require("path");

const DEFAULTS = {
  txCount: 500,
  seed:    42
};

// Priority tier definitions
// deadlineFraction: max wait as a fraction of total trace duration
// delayable: whether the carbon-aware scheduler may hold this transaction
const PRIORITY_TIERS = {
  critical:   { delayable: false, deadlineFraction: 0,    color: "🔴" },
  urgent:     { delayable: false, deadlineFraction: 0,    color: "🟠" },
  standard:   { delayable: true,  deadlineFraction: 0.03, color: "🟡" },
  background: { delayable: true,  deadlineFraction: 0.08, color: "🟢" }
};

// Workload type → priority mapping
// simple is split 50/50 between standard and background
const WORKLOAD_TYPES = [
  { type: "heavy",  priority: "critical",   weight: 0.20, paramMin: 20,  paramMax: 100  },
  { type: "medium", priority: "urgent",     weight: 0.30, paramMin: 50,  paramMax: 200  },
  { type: "simple", priority: "standard",   weight: 0.25, paramMin: 10,  paramMax: 1000 },
  { type: "simple", priority: "background", weight: 0.25, paramMin: 10,  paramMax: 1000 }
];

function makePRNG(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return {
    next() { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; },
    int(min, max) { return Math.floor(this.next() * (max - min + 1)) + min; }
  };
}

function main() {
  const args    = process.argv.slice(2);
  const getArg  = (flag, def) => { const i = args.indexOf(flag); return i !== -1 && args[i+1] ? Number(args[i+1]) : def; };
  const txCount = getArg("--txCount", DEFAULTS.txCount);
  const seed    = getArg("--seed",    DEFAULTS.seed);

  // Load carbon data to get trace duration
  const carbonPath = path.join(__dirname, "../data/carbonData.json");
  if (!fs.existsSync(carbonPath)) {
    console.error("data/carbonData.json not found. Run: npm run fetch:carbon");
    process.exit(1);
  }
  const carbonData     = JSON.parse(fs.readFileSync(carbonPath, "utf8"));
  const entries        = carbonData.entries;
  const traceStart     = new Date(entries[0].from).getTime();
  const traceEnd       = new Date(entries[entries.length - 1].to).getTime();
  const traceDurationMs = traceEnd - traceStart;

  console.log(`Generating workload`);
  console.log(`  Transactions  : ${txCount}`);
  console.log(`  Seed          : ${seed}`);
  console.log(`  Trace duration: ${(traceDurationMs / 3600000).toFixed(1)} hours\n`);

  const rng = makePRNG(seed);

  // Build cumulative weight table
  let cumulative = 0;
  const cumulativeWeights = WORKLOAD_TYPES.map(w => {
    cumulative += w.weight;
    return { ...w, cumulative };
  });

  const transactions = [];
  for (let i = 0; i < txCount; i++) {
    const arrivalFraction = rng.next();
    const roll  = rng.next();
    const wtype = cumulativeWeights.find(w => roll <= w.cumulative) ?? cumulativeWeights[0];
    const parameter = rng.int(wtype.paramMin, wtype.paramMax);
    const tier  = PRIORITY_TIERS[wtype.priority];

    transactions.push({
      logicalTxId:       i + 1,
      arrivalFraction,
      workloadType:      wtype.type,
      priority:          wtype.priority,
      delayable:         tier.delayable,
      deadlineFraction:  tier.deadlineFraction,
      parameter
    });
  }

  transactions.sort((a, b) => a.arrivalFraction - b.arrivalFraction);

  const dataDir = path.join(__dirname, "../data");
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

  fs.writeFileSync(
    path.join(dataDir, "workload.json"),
    JSON.stringify({
      generatedAt: new Date().toISOString(),
      txCount, seed, traceDurationMs,
      priorityTiers: PRIORITY_TIERS,
      workloadMix: WORKLOAD_TYPES.map(w => ({ type: w.type, priority: w.priority, weight: w.weight })),
      transactions
    }, null, 2)
  );

  // Summary
  const byPriority = {};
  transactions.forEach(t => { byPriority[t.priority] = (byPriority[t.priority] ?? 0) + 1; });

  console.log("Workload summary by priority:");
  const tierInfo = PRIORITY_TIERS;
  Object.entries(byPriority).forEach(([priority, count]) => {
    const tier = tierInfo[priority];
    const delayStr = tier.delayable ? `delayable (deadline: ${(tier.deadlineFraction*100).toFixed(0)}% of trace)` : "submit instantly";
    console.log(`  ${tier.color} ${priority.padEnd(12)}: ${count} txs (${((count/txCount)*100).toFixed(0)}%)  — ${delayStr}`);
  });

  const delayable    = transactions.filter(t => t.delayable).length;
  const nonDelayable = transactions.filter(t => !t.delayable).length;
  console.log(`\n  Delayable      : ${delayable} txs (${((delayable/txCount)*100).toFixed(0)}%)`);
  console.log(`  Non-delayable  : ${nonDelayable} txs (${((nonDelayable/txCount)*100).toFixed(0)}%)`);
  console.log(`\nSaved to data/workload.json`);
}

main();
