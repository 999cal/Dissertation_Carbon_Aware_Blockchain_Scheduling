/**
 * runBaseline.js — Simulated-time baseline scheduler with priority tiers.
 *
 * Baseline behaviour: all transactions submitted immediately on arrival,
 * regardless of priority. Priority and carbon cost are still recorded
 * so the comparison is meaningful.
 */

const hre = require("hardhat");
const {
  estimateEnergy, estimateEmissions,
  loadCarbonData, getCarbonIntensityAtTime, fractionToTraceMs,
  loadWorkload, loadDeployment,
  saveResults, submitTransaction, progressBar
} = require("./utils");

const TX_SPACING_MS = 50;

async function main() {
  console.log("╔════════════════════════════════════════╗");
  console.log("║        BASELINE SCHEDULER RUN          ║");
  console.log("╚════════════════════════════════════════╝\n");

  const carbonData   = loadCarbonData();
  const workloadData = loadWorkload();
  const deployment   = loadDeployment();
  const { transactions } = workloadData;

  const traceStartMs    = carbonData[0].fromMs;
  const traceEndMs      = carbonData[carbonData.length - 1].toMs;
  const traceDurationMs = traceEndMs - traceStartMs;

  const intensities = carbonData.map(e => e.intensity);
  console.log(`Transactions   : ${transactions.length}`);
  console.log(`Carbon trace   : ${carbonData.length} intervals (${(traceDurationMs/3600000).toFixed(1)} hours)`);
  console.log(`Intensity range: ${Math.min(...intensities)} – ${Math.max(...intensities)} gCO₂e/kWh\n`);

  // Priority breakdown
  const byPriority = {};
  transactions.forEach(t => { byPriority[t.priority] = (byPriority[t.priority] ?? 0) + 1; });
  console.log("Workload priority mix:");
  Object.entries(byPriority).forEach(([p, c]) => console.log(`  ${p.padEnd(12)}: ${c} txs`));
  console.log();

  const [signer]  = await hre.ethers.getSigners();
  const artifact  = await hre.artifacts.readArtifact("WorkloadContract");
  const contract  = new hre.ethers.Contract(deployment.address, artifact.abi, signer);
  console.log(`Contract : ${deployment.address}\n`);
  console.log("Processing transactions...\n");

  const results = [];

  for (let i = 0; i < transactions.length; i++) {
    const tx = transactions[i];

    // Map arrival fraction → position in carbon trace
    const simulatedArrivalMs = fractionToTraceMs(carbonData, tx.arrivalFraction);
    const carbonIntensity    = getCarbonIntensityAtTime(carbonData, simulatedArrivalMs);

    process.stdout.write(
      `\r${progressBar(i + 1, transactions.length)}  [${tx.priority.padEnd(10)}] ${carbonIntensity} gCO₂e/kWh`
    );

    const wallStart = Date.now();
    let receipt, gasUsed;
    try {
      receipt = await submitTransaction(contract, tx);
      gasUsed = Number(receipt.gasUsed);
    } catch (err) {
      console.error(`\nFailed tx#${tx.logicalTxId}: ${err.message}`);
      continue;
    }
    const latencyMs = Date.now() - wallStart;

    const energyKWh  = estimateEnergy(gasUsed);
    const emissionsG = estimateEmissions(energyKWh, carbonIntensity);

    results.push({
      scheduler:           "baseline",
      logicalTxId:         tx.logicalTxId,
      workloadType:        tx.workloadType,
      priority:            tx.priority,
      delayable:           tx.delayable,
      parameter:           tx.parameter,
      arrivalFraction:     tx.arrivalFraction.toFixed(6),
      simulatedArrivalISO: new Date(simulatedArrivalMs).toISOString(),
      waitingMs:           0,
      latencyMs,
      gasUsed,
      blockNumber:         Number(receipt.blockNumber),
      carbonIntensity,
      energyKWh:           energyKWh.toFixed(10),
      emissionsGCO2e:      emissionsG.toFixed(8),
      txHash:              receipt.hash
    });

    await new Promise(r => setTimeout(r, TX_SPACING_MS));
  }

  console.log("\n");
  saveResults("baseline", results);
  printSummary(results);
}

function printSummary(results) {
  if (!results.length) return;

  const totalEmissions = results.reduce((s,r) => s + parseFloat(r.emissionsGCO2e), 0);
  const avgCarbon      = results.reduce((s,r) => s + r.carbonIntensity, 0) / results.length;
  const totalGas       = results.reduce((s,r) => s + r.gasUsed, 0);

  console.log("═══════════════════════════════════════");
  console.log("  BASELINE SUMMARY");
  console.log("═══════════════════════════════════════");
  console.log(`  Transactions    : ${results.length}`);
  console.log(`  Total gas       : ${totalGas.toLocaleString()}`);
  console.log(`  Total emissions : ${totalEmissions.toFixed(6)} gCO₂e`);
  console.log(`  Avg intensity   : ${avgCarbon.toFixed(1)} gCO₂e/kWh`);

  console.log("\n  By priority:");
  const priorities = ["critical","urgent","standard","background"];
  priorities.forEach(p => {
    const r = results.filter(r => r.priority === p);
    if (!r.length) return;
    const em = r.reduce((s,x) => s + parseFloat(x.emissionsGCO2e), 0);
    console.log(`    ${p.padEnd(12)}: ${r.length} txs, ${em.toFixed(6)} gCO₂e`);
  });
  console.log("═══════════════════════════════════════\n");
}

main().catch(err => { console.error(err); process.exitCode = 1; });
