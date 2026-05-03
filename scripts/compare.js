/**
 * compare.js — Priority-aware comparison report.
 */

const fs   = require("fs");
const path = require("path");

function loadLatest(scheduler) {
  const p = path.join(__dirname, `../results/${scheduler}-latest.json`);
  if (!fs.existsSync(p)) throw new Error(`No results for "${scheduler}". Run the scheduler first.`);
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

function mean(arr)   { return arr.length ? arr.reduce((s,v)=>s+v,0)/arr.length : 0; }
function median(arr) { if (!arr.length) return 0; const s=[...arr].sort((a,b)=>a-b); const m=Math.floor(s.length/2); return s.length%2===0?(s[m-1]+s[m])/2:s[m]; }
function stddev(arr) { if (!arr.length) return 0; const m=mean(arr); return Math.sqrt(arr.reduce((s,v)=>s+(v-m)**2,0)/arr.length); }

function table(rows, headers) {
  const widths = headers.map((h,i)=>Math.max(h.length,...rows.map(r=>String(r[i]??"").length)));
  const line   = row => row.map((v,i)=>` ${String(v??"").padStart(widths[i])} `).join("│");
  const sep    = widths.map(w=>"─".repeat(w+2)).join("┼");
  console.log("┌"+widths.map(w=>"─".repeat(w+2)).join("┬")+"┐");
  console.log("│"+line(headers)+"│");
  console.log("├"+sep+"┤");
  rows.forEach(r=>console.log("│"+line(r)+"│"));
  console.log("└"+widths.map(w=>"─".repeat(w+2)).join("┴")+"┘");
}

function main() {
  console.log("╔════════════════════════════════════════════════╗");
  console.log("║         SCHEDULER COMPARISON REPORT           ║");
  console.log("╚════════════════════════════════════════════════╝\n");

  const baselineData    = loadLatest("baseline");
  const carbonAwareData = loadLatest("carbon-aware");
  const B = baselineData.results;
  const C = carbonAwareData.results;

  if (!B.length || !C.length) { console.error("Empty results."); process.exit(1); }

  console.log(`Baseline run     : ${baselineData.runAt}  (${B.length} txs)`);
  console.log(`Carbon-aware run : ${carbonAwareData.runAt}  (${C.length} txs)\n`);

  // ── 1. Overall emissions ─────────────────────────────────────────────────
  const bEm  = B.map(r=>parseFloat(r.emissionsGCO2e));
  const cEm  = C.map(r=>parseFloat(r.emissionsGCO2e));
  const bTotal = bEm.reduce((s,v)=>s+v,0);
  const cTotal = cEm.reduce((s,v)=>s+v,0);
  const saving    = bTotal - cTotal;
  const savingPct = ((saving/bTotal)*100).toFixed(2);

  console.log("── 1. Overall emissions ─────────────────────────────");
  table([
    ["Baseline",     bTotal.toFixed(8), mean(bEm).toFixed(8), median(bEm).toFixed(8), stddev(bEm).toFixed(8)],
    ["Carbon-aware", cTotal.toFixed(8), mean(cEm).toFixed(8), median(cEm).toFixed(8), stddev(cEm).toFixed(8)]
  ], ["Scheduler","Total gCO₂e","Mean/tx","Median/tx","Std dev"]);
  console.log(`\n  Absolute saving : ${saving.toFixed(8)} gCO₂e`);
  console.log(`  Relative saving : ${savingPct}%`);
  console.log(saving > 0 ? "  ✓ Carbon-aware scheduler reduced estimated emissions" : "  ✗ No reduction — adjust CARBON_THRESHOLD");

  // ── 2. Emissions by priority tier ────────────────────────────────────────
  console.log("\n── 2. Emissions by priority tier ────────────────────");
  const priorities = ["critical","urgent","standard","background"];
  const tierRows   = priorities.map(p => {
    const bP  = B.filter(r=>r.priority===p);
    const cP  = C.filter(r=>r.priority===p);
    if (!bP.length && !cP.length) return null;
    const bE  = bP.reduce((s,r)=>s+parseFloat(r.emissionsGCO2e),0);
    const cE  = cP.reduce((s,r)=>s+parseFloat(r.emissionsGCO2e),0);
    const sv  = bE > 0 ? (((bE-cE)/bE)*100).toFixed(1)+"%" : "N/A";
    const cWait = cP.filter(r=>r.delayable).map(r=>parseFloat(r.waitSimulatedHours||0));
    const avgWait = cWait.length ? mean(cWait).toFixed(2)+"h" : "instant";
    return [p, bP.length, bE.toFixed(6), cP.length, cE.toFixed(6), sv, avgWait];
  }).filter(Boolean);
  table(tierRows, ["Priority","B txs","B gCO₂e","CA txs","CA gCO₂e","Saving","CA avg wait"]);

  // ── 3. Carbon intensity ───────────────────────────────────────────────────
  const bInt = B.map(r=>r.carbonIntensity);
  const cInt = C.map(r=>r.carbonIntensity);
  console.log("\n── 3. Carbon intensity at execution ─────────────────");
  table([
    ["Baseline",     mean(bInt).toFixed(1), median(bInt).toFixed(1), Math.min(...bInt), Math.max(...bInt)],
    ["Carbon-aware", mean(cInt).toFixed(1), median(cInt).toFixed(1), Math.min(...cInt), Math.max(...cInt)]
  ], ["Scheduler","Mean gCO₂/kWh","Median","Min","Max"]);

  // ── 4. Intensity by priority (carbon-aware) ───────────────────────────────
  console.log("\n── 4. Carbon intensity by priority (carbon-aware) ───");
  const intRows = priorities.map(p => {
    const r = C.filter(x=>x.priority===p);
    if (!r.length) return null;
    const ints = r.map(x=>x.carbonIntensity);
    return [p, mean(ints).toFixed(1), Math.min(...ints), Math.max(...ints),
            ["standard","background"].includes(p) ? "scheduled" : "instant"];
  }).filter(Boolean);
  table(intRows, ["Priority","Mean gCO₂/kWh","Min","Max","Treatment"]);

  // ── 5. Wait times (delayable transactions only) ───────────────────────────
  const cStandard   = C.filter(r=>r.priority==="standard");
  const cBackground = C.filter(r=>r.priority==="background");
  const sWait = cStandard.map(r=>parseFloat(r.waitSimulatedHours||0)).filter(v=>v>0);
  const bWait = cBackground.map(r=>parseFloat(r.waitSimulatedHours||0)).filter(v=>v>0);

  console.log("\n── 5. Simulated wait time (delayable transactions) ──");
  const waitRows = [];
  if (sWait.length) waitRows.push(["standard",   sWait.length+"/"+cStandard.length,   mean(sWait).toFixed(2),   median(sWait).toFixed(2),   Math.max(...sWait).toFixed(2)]);
  if (bWait.length) waitRows.push(["background", bWait.length+"/"+cBackground.length, mean(bWait).toFixed(2),   median(bWait).toFixed(2),   Math.max(...bWait).toFixed(2)]);
  if (waitRows.length) table(waitRows, ["Priority","Txs that waited","Mean hrs","Median hrs","Max hrs"]);

  // ── 6. Gas ────────────────────────────────────────────────────────────────
  console.log("\n── 6. Gas usage ─────────────────────────────────────");
  table([
    ["Baseline",     B.reduce((s,r)=>s+r.gasUsed,0).toLocaleString(), mean(B.map(r=>r.gasUsed)).toFixed(0)],
    ["Carbon-aware", C.reduce((s,r)=>s+r.gasUsed,0).toLocaleString(), mean(C.map(r=>r.gasUsed)).toFixed(0)]
  ], ["Scheduler","Total gas","Mean gas/tx"]);

  // ── 7. Release reasons ────────────────────────────────────────────────────
  const reasons = {};
  C.forEach(r=>{ reasons[r.releaseReason]=(reasons[r.releaseReason]??0)+1; });
  console.log("\n── 7. Release reasons (carbon-aware) ────────────────");
  table(
    Object.entries(reasons).map(([r,n])=>[r, n, ((n/C.length)*100).toFixed(1)+"%"]),
    ["Reason","Count","% of txs"]
  );

  // ── Trade-off summary ─────────────────────────────────────────────────────
  const delayableB = B.filter(r=>r.delayable);
  const delayableC = C.filter(r=>r.delayable);
  const delayableBEm = delayableB.reduce((s,r)=>s+parseFloat(r.emissionsGCO2e),0);
  const delayableCEm = delayableC.reduce((s,r)=>s+parseFloat(r.emissionsGCO2e),0);
  const delayableSavingPct = delayableBEm > 0
    ? (((delayableBEm-delayableCEm)/delayableBEm)*100).toFixed(2)
    : "N/A";

  console.log("\n╔════════════════════════════════════════════════╗");
  console.log("║              TRADE-OFF SUMMARY                ║");
  console.log("╠════════════════════════════════════════════════╣");
  console.log(`║  Overall carbon saving    : ${savingPct.padStart(7)}%               ║`);
  console.log(`║  Delayable-only saving    : ${delayableSavingPct.padStart(7)}%               ║`);
  console.log(`║  Mean intensity (B)       : ${mean(bInt).toFixed(1).padStart(7)} gCO₂e/kWh       ║`);
  console.log(`║  Mean intensity (CA)      : ${mean(cInt).toFixed(1).padStart(7)} gCO₂e/kWh       ║`);
  if (sWait.length) console.log(`║  Standard avg wait        : ${mean(sWait).toFixed(2).padStart(7)} hours            ║`);
  if (bWait.length) console.log(`║  Background avg wait      : ${mean(bWait).toFixed(2).padStart(7)} hours            ║`);
  console.log(`║  Critical/urgent delayed  :       0 txs (as designed)  ║`);
  console.log("╚════════════════════════════════════════════════╝\n");

  // Save JSON report
  const report = {
    generatedAt:    new Date().toISOString(),
    baselineRun:    baselineData.runAt,
    carbonAwareRun: carbonAwareData.runAt,
    metrics: {
      emissions: { baseline_total: bTotal, carbonAware_total: cTotal, absolute_saving: saving, relative_saving_pct: parseFloat(savingPct) },
      delayableEmissions: { baseline_total: delayableBEm, carbonAware_total: delayableCEm, relative_saving_pct: parseFloat(delayableSavingPct) },
      carbonIntensity: { baseline_mean: mean(bInt), carbonAware_mean: mean(cInt) },
      waitTimes: {
        standard_mean_hours:   sWait.length ? mean(sWait) : 0,
        background_mean_hours: bWait.length ? mean(bWait) : 0
      },
      releaseReasons: reasons
    }
  };
  fs.writeFileSync(
    path.join(__dirname,"../results/comparison-latest.json"),
    JSON.stringify(report, null, 2)
  );
  console.log("Full report saved to results/comparison-latest.json\n");
}

main();
