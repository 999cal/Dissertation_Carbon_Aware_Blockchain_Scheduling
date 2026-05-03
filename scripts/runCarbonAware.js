/**
 * runCarbonAware.js — Priority-aware carbon scheduler.
 *
 * Priority behaviour:
 *   critical   (heavy)      → submitted immediately, carbon cost recorded
 *   urgent     (medium)     → submitted immediately, carbon cost recorded
 *   standard   (simple 50%) → held until carbon threshold met or deadline reached
 *   background (simple 50%) → held longer, only released on clean grid or deadline
 *
 * The scheduler walks the carbon trace interval-by-interval. At each interval:
 *   1. Non-delayable transactions (critical/urgent) are submitted immediately.
 *   2. Delayable transactions are queued and released based on carbon conditions.
 */

const hre = require("hardhat");
const {
  estimateEnergy, estimateEmissions,
  loadCarbonData, getCarbonIntensityAtTime, fractionToTraceMs,
  loadWorkload, loadDeployment,
  saveResults, submitTransaction, progressBar
} = require("./utils");

// ── Scheduler configuration ────────────────────────────────────────────────
const SCHEDULER_CONFIG = {
  // Release standard/background queues when intensity is at or below this.
  // Run fetch:carbon first — it will suggest a good value (the median).
  CARBON_THRESHOLD: 130,

  // Per-priority max delay as fraction of total trace duration.
  // critical and urgent are always 0 (submit instantly).
  MAX_DELAY: {
    critical:   0,
    urgent:     0,
    standard:   0.03,   
    background: 0.05    
  },

  // Release a priority queue if it grows beyond this size.
  QUEUE_THRESHOLD: {
    standard:   30,
    background: 50
  },

  // Look ahead this many intervals when checking for improvement.
  LOOKAHEAD_INTERVALS: 2
};

const TX_SPACING_MS = 50;

async function main() {
  console.log("╔════════════════════════════════════════╗");
  console.log("║   PRIORITY CARBON-AWARE SCHEDULER      ║");
  console.log("╚════════════════════════════════════════╝\n");

  console.log("Scheduler configuration:");
  console.log(`  CARBON_THRESHOLD : ${SCHEDULER_CONFIG.CARBON_THRESHOLD} gCO₂e/kWh`);
  console.log(`  MAX_DELAY        : standard=${SCHEDULER_CONFIG.MAX_DELAY.standard} | background=${SCHEDULER_CONFIG.MAX_DELAY.background}`);
  console.log(`  QUEUE_THRESHOLD  : standard=${SCHEDULER_CONFIG.QUEUE_THRESHOLD.standard} | background=${SCHEDULER_CONFIG.QUEUE_THRESHOLD.background}\n`);

  const carbonData   = loadCarbonData();
  const workloadData = loadWorkload();
  const deployment   = loadDeployment();
  const { transactions } = workloadData;

  const traceStartMs    = carbonData[0].fromMs;
  const traceEndMs      = carbonData[carbonData.length - 1].toMs;
  const traceDurationMs = traceEndMs - traceStartMs;

  const intensities = carbonData.map(e => e.intensity);
  const sortedInt   = [...intensities].sort((a,b) => a-b);
  const medianInt   = sortedInt[Math.floor(sortedInt.length / 2)];
  const meanInt     = (intensities.reduce((a,b)=>a+b,0)/intensities.length).toFixed(1);

  console.log(`Transactions   : ${transactions.length}`);
  console.log(`Carbon trace   : ${carbonData.length} intervals (${(traceDurationMs/3600000).toFixed(1)} hours)`);
  console.log(`Intensity range: ${Math.min(...intensities)} – ${Math.max(...intensities)} gCO₂e/kWh`);
  console.log(`Mean / Median  : ${meanInt} / ${medianInt} gCO₂e/kWh`);
  console.log(`Threshold      : ${SCHEDULER_CONFIG.CARBON_THRESHOLD} gCO₂e/kWh\n`);

  // Warn if threshold is outside data range
  if (SCHEDULER_CONFIG.CARBON_THRESHOLD < Math.min(...intensities)) {
    console.warn(`⚠️  CARBON_THRESHOLD is below minimum intensity — scheduler will never release via threshold.\n`);
  }
  if (SCHEDULER_CONFIG.CARBON_THRESHOLD > Math.max(...intensities)) {
    console.warn(`⚠️  CARBON_THRESHOLD is above maximum intensity — all transactions release instantly.\n`);
  }

  // Priority breakdown
  const byPriority = {};
  transactions.forEach(t => { byPriority[t.priority] = (byPriority[t.priority] ?? 0) + 1; });
  console.log("Workload priority mix:");
  Object.entries(byPriority).forEach(([p, c]) => {
    const delayable = ["standard","background"].includes(p);
    console.log(`  ${p.padEnd(12)}: ${c} txs  (${delayable ? "will be scheduled" : "submit instantly"})`);
  });
  console.log();

  const [signer]  = await hre.ethers.getSigners();
  const artifact  = await hre.artifacts.readArtifact("WorkloadContract");
  const contract  = new hre.ethers.Contract(deployment.address, artifact.abi, signer);
  console.log(`Contract : ${deployment.address}\n`);
  console.log("Simulating carbon trace...\n");

  // Separate queues per delayable priority
  const queues = { standard: [], background: [] };
  const results  = [];
  let processed  = 0;
  let txPointer  = 0;

  // Walk trace interval by interval
  for (let idx = 0; idx < carbonData.length; idx++) {
    const interval      = carbonData[idx];
    const intervalStart = interval.fromMs;
    const intervalEnd   = interval.toMs;
    const currentFrac   = (intervalStart - traceStartMs) / traceDurationMs;
    const endFrac       = (intervalEnd   - traceStartMs) / traceDurationMs;
    const intensity     = interval.intensity;

    // ── Enqueue transactions arriving in this interval ──────────────────
    while (
      txPointer < transactions.length &&
      transactions[txPointer].arrivalFraction >= currentFrac &&
      transactions[txPointer].arrivalFraction <  endFrac
    ) {
      const tx = transactions[txPointer];

      if (!tx.delayable) {
        // Critical / urgent: submit immediately
        let receipt, gasUsed;
        try {
          receipt = await submitTransaction(contract, tx);
          gasUsed = Number(receipt.gasUsed);
        } catch (err) {
          console.error(`\nFailed tx#${tx.logicalTxId}: ${err.message}`);
          processed++; txPointer++; continue;
        }

        const energyKWh  = estimateEnergy(gasUsed);
        const emissionsG = estimateEmissions(energyKWh, intensity);

        results.push({
          scheduler:           "carbon-aware",
          logicalTxId:         tx.logicalTxId,
          workloadType:        tx.workloadType,
          priority:            tx.priority,
          delayable:           false,
          parameter:           tx.parameter,
          arrivalFraction:     tx.arrivalFraction.toFixed(6),
          submissionFraction:  tx.arrivalFraction.toFixed(6),
          simulatedArrivalISO: new Date(fractionToTraceMs(carbonData, tx.arrivalFraction)).toISOString(),
          simulatedSubmitISO:  new Date(intervalStart).toISOString(),
          waitSimulatedHours:  "0.0000",
          gasUsed,
          blockNumber:         Number(receipt.blockNumber),
          carbonIntensity:     intensity,
          energyKWh:           energyKWh.toFixed(10),
          emissionsGCO2e:      emissionsG.toFixed(8),
          releaseReason:       "priority_instant",
          txHash:              receipt.hash
        });

        processed++;
        await new Promise(r => setTimeout(r, TX_SPACING_MS));
      } else {
        // Standard / background: add to appropriate queue
        queues[tx.priority].push({
          tx,
          arrivalFraction:  tx.arrivalFraction,
          arrivalTraceMs:   fractionToTraceMs(carbonData, tx.arrivalFraction)
        });
      }

      txPointer++;
    }

    // ── Evaluate release for each delayable queue ────────────────────────
    for (const priority of ["standard", "background"]) {
      const queue = queues[priority];
      if (queue.length === 0) continue;

      const release = evaluateRelease(
        queue, priority, carbonData, idx,
        intensity, traceDurationMs, traceStartMs, SCHEDULER_CONFIG
      );

      if (release.release) {
        const dateStr = new Date(intervalStart).toISOString().slice(0, 16);
        process.stdout.write(
          `\n  [${dateStr}] [${priority}] Releasing ${queue.length} txs — ${release.reason} (${intensity} gCO₂e/kWh)`
        );

        const batch = queue.splice(0, queue.length);
        for (const item of batch) {
          let receipt, gasUsed;
          try {
            receipt = await submitTransaction(contract, item.tx);
            gasUsed = Number(receipt.gasUsed);
          } catch (err) {
            console.error(`\nFailed tx#${item.tx.logicalTxId}: ${err.message}`);
            processed++; continue;
          }

          const energyKWh      = estimateEnergy(gasUsed);
          const emissionsG     = estimateEmissions(energyKWh, intensity);
          const waitFrac       = Math.max(0, currentFrac - item.arrivalFraction);
          const waitSimHours   = (waitFrac * traceDurationMs / 3600000).toFixed(4);

          results.push({
            scheduler:           "carbon-aware",
            logicalTxId:         item.tx.logicalTxId,
            workloadType:        item.tx.workloadType,
            priority,
            delayable:           true,
            parameter:           item.tx.parameter,
            arrivalFraction:     item.arrivalFraction.toFixed(6),
            submissionFraction:  currentFrac.toFixed(6),
            simulatedArrivalISO: new Date(item.arrivalTraceMs).toISOString(),
            simulatedSubmitISO:  new Date(intervalStart).toISOString(),
            waitSimulatedHours:  waitSimHours,
            gasUsed,
            blockNumber:         Number(receipt.blockNumber),
            carbonIntensity:     intensity,
            energyKWh:           energyKWh.toFixed(10),
            emissionsGCO2e:      emissionsG.toFixed(8),
            releaseReason:       release.reason,
            txHash:              receipt.hash
          });

          processed++;
          await new Promise(r => setTimeout(r, TX_SPACING_MS));
        }

        process.stdout.write(
          `\r${progressBar(processed, transactions.length)}                                              `
        );
      }
    }
  } // end trace loop

  // ── Flush remaining queued transactions ──────────────────────────────────
  const lastIntensity = carbonData[carbonData.length - 1].intensity;
  for (const priority of ["standard", "background"]) {
    const queue = queues[priority];
    if (queue.length === 0) continue;
    process.stdout.write(`\n  [END] Flushing ${queue.length} ${priority} txs (${lastIntensity} gCO₂e/kWh)`);

    for (const item of queue) {
      let receipt, gasUsed;
      try {
        receipt = await submitTransaction(contract, item.tx);
        gasUsed = Number(receipt.gasUsed);
      } catch (err) {
        console.error(`\nFailed tx#${item.tx.logicalTxId}: ${err.message}`);
        processed++; continue;
      }
      const energyKWh  = estimateEnergy(gasUsed);
      const emissionsG = estimateEmissions(energyKWh, lastIntensity);
      results.push({
        scheduler:           "carbon-aware",
        logicalTxId:         item.tx.logicalTxId,
        workloadType:        item.tx.workloadType,
        priority,
        delayable:           true,
        parameter:           item.tx.parameter,
        arrivalFraction:     item.arrivalFraction.toFixed(6),
        submissionFraction:  "1.000000",
        simulatedArrivalISO: new Date(item.arrivalTraceMs).toISOString(),
        simulatedSubmitISO:  new Date(traceEndMs).toISOString(),
        waitSimulatedHours:  ((1 - item.arrivalFraction) * traceDurationMs / 3600000).toFixed(4),
        gasUsed,
        blockNumber:         Number(receipt.blockNumber),
        carbonIntensity:     lastIntensity,
        energyKWh:           energyKWh.toFixed(10),
        emissionsGCO2e:      emissionsG.toFixed(8),
        releaseReason:       "trace_end_flush",
        txHash:              receipt.hash
      });
      processed++;
      await new Promise(r => setTimeout(r, TX_SPACING_MS));
    }
  }

  console.log("\n");
  saveResults("carbon-aware", results);
  printSummary(results);
}

// ── Release condition evaluator ────────────────────────────────────────────
function evaluateRelease(queue, priority, carbonData, currentIdx, currentIntensity, traceDurationMs, traceStartMs, config) {
  const { CARBON_THRESHOLD, MAX_DELAY, QUEUE_THRESHOLD, LOOKAHEAD_INTERVALS } = config;
  const currentFrac = (carbonData[currentIdx].fromMs - traceStartMs) / traceDurationMs;

  // R1: grid is clean enough
  if (currentIntensity <= CARBON_THRESHOLD) {
    return { release: true, reason: "carbon_threshold_met" };
  }

  // R2: oldest transaction has hit its max delay
  const oldest    = queue[0];
  const waitFrac  = currentFrac - oldest.arrivalFraction;
  if (waitFrac >= MAX_DELAY[priority]) {
    return { release: true, reason: "max_delay_reached" };
  }

  // R3: any transaction has breached its deadline
  const deadlineBreached = queue.some(item => {
    const wait = currentFrac - item.arrivalFraction;
    return wait >= item.tx.deadlineFraction;
  });
  if (deadlineBreached) {
    return { release: true, reason: "deadline_breached" };
  }

  // R4: queue too large
  if (queue.length >= QUEUE_THRESHOLD[priority]) {
    return { release: true, reason: "queue_threshold_reached" };
  }

  // R5: look ahead — no improvement expected and we're already near average
  const avgIntensity  = carbonData.reduce((s,e) => s+e.intensity, 0) / carbonData.length;
  if (currentIntensity <= avgIntensity) {
    const end       = Math.min(currentIdx + LOOKAHEAD_INTERVALS, carbonData.length - 1);
    const futureMin = Math.min(...carbonData.slice(currentIdx+1, end+1).map(e=>e.intensity));
    if (futureMin >= currentIntensity) {
      return { release: true, reason: "no_improvement_forecast" };
    }
  }

  return { release: false, reason: null };
}

// ── Summary ────────────────────────────────────────────────────────────────
function printSummary(results) {
  if (!results.length) return;

  const totalEmissions = results.reduce((s,r) => s+parseFloat(r.emissionsGCO2e), 0);
  const avgCarbon      = results.reduce((s,r) => s+r.carbonIntensity, 0) / results.length;
  const totalGas       = results.reduce((s,r) => s+r.gasUsed, 0);

  const reasons = {};
  results.forEach(r => { reasons[r.releaseReason] = (reasons[r.releaseReason]??0)+1; });

  console.log("═══════════════════════════════════════");
  console.log("  CARBON-AWARE SUMMARY");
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
    const em      = r.reduce((s,x) => s+parseFloat(x.emissionsGCO2e), 0);
    const avgWait = r.reduce((s,x) => s+parseFloat(x.waitSimulatedHours||0), 0) / r.length;
    const delayable = ["standard","background"].includes(p);
    console.log(`    ${p.padEnd(12)}: ${r.length} txs, ${em.toFixed(6)} gCO₂e, avg wait: ${avgWait.toFixed(2)}h  ${delayable ? "(scheduled)" : "(instant)"}`);
  });

  console.log("\n  Release reasons:");
  Object.entries(reasons).forEach(([r,count]) =>
    console.log(`    ${r.padEnd(28)}: ${count} txs (${((count/results.length)*100).toFixed(1)}%)`)
  );
  console.log("═══════════════════════════════════════\n");
}

main().catch(err => { console.error(err); process.exitCode = 1; });
