/**
 * fetchCarbonData.js
 * Fetches historical carbon intensity from the UK National Grid API.
 * Default: fetch a full month of data for good variation.
 *
 * Usage:
 *   node scripts/fetchCarbonData.js
 *   node scripts/fetchCarbonData.js 2024-01-01T00:00Z 2024-02-01T00:00Z
 */

const https = require("https");
const fs    = require("fs");
const path  = require("path");

function httpsGet(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { Accept: "application/json" } }, res => {
      let data = "";
      res.on("data", chunk => data += chunk);
      res.on("end", () => {
        try { resolve(JSON.parse(data)); }
        catch(e) { reject(new Error("JSON parse failed: " + data.slice(0, 200))); }
      });
    }).on("error", reject);
  });
}

function toISO(date) {
  return date.toISOString().slice(0, 16) + "Z";
}

async function fetchRange(from, to) {
  const url = `https://api.carbonintensity.org.uk/intensity/${from}/${to}`;
  console.log(`  Fetching: ${from} → ${to}`);
  const data = await httpsGet(url);
  return data?.data ?? [];
}

async function main() {
  const args = process.argv.slice(2);

  let fromDate, toDate;
  if (args.length >= 2) {
    fromDate = new Date(args[0]);
    toDate   = new Date(args[1]);
  } else {
    // Default: fetch one month of data ending yesterday
    toDate   = new Date();
    toDate.setDate(toDate.getDate() - 1);
    fromDate = new Date(toDate);
    fromDate.setDate(fromDate.getDate() - 30);
  }

  console.log(`Fetching carbon intensity data`);
  console.log(`  From : ${toISO(fromDate)}`);
  console.log(`  To   : ${toISO(toDate)}`);
  console.log(`  This may take a moment (API rate limits apply)...\n`);

  // The API only accepts 30-day windows at a time, so we chunk if needed
  const CHUNK_DAYS = 14;
  const allEntries = [];
  let chunkStart   = new Date(fromDate);

  while (chunkStart < toDate) {
    const chunkEnd = new Date(Math.min(
      chunkStart.getTime() + CHUNK_DAYS * 24 * 3600 * 1000,
      toDate.getTime()
    ));
    try {
      const entries = await fetchRange(toISO(chunkStart), toISO(chunkEnd));
      allEntries.push(...entries);
      // Small delay to be polite to the API
      await new Promise(r => setTimeout(r, 500));
    } catch (err) {
      console.error(`  Failed chunk ${toISO(chunkStart)}: ${err.message}`);
    }
    chunkStart = chunkEnd;
  }

  if (allEntries.length === 0) {
    console.log("No data from API. Generating synthetic data instead...");
    generateSyntheticData(fromDate, toDate);
    return;
  }

  const entries = allEntries.map(e => ({
    from:      e.from,
    to:        e.to,
    intensity: e.intensity?.actual ?? e.intensity?.forecast ?? 200,
    index:     e.intensity?.index  ?? "moderate"
  })).filter(e => e.intensity > 0);

  const dataDir = path.join(__dirname, "../data");
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

  const output = {
    fetchedAt:    new Date().toISOString(),
    from:         toISO(fromDate),
    to:           toISO(toDate),
    intervalMins: 30,
    entries
  };

  fs.writeFileSync(path.join(dataDir, "carbonData.json"), JSON.stringify(output, null, 2));

  const intensities = entries.map(e => e.intensity);
  const sorted      = [...intensities].sort((a,b) => a-b);
  const median      = sorted[Math.floor(sorted.length/2)];
  const mean        = (intensities.reduce((a,b)=>a+b,0)/intensities.length).toFixed(1);

  console.log(`\nSaved ${entries.length} readings (${(entries.length*0.5/24).toFixed(1)} days)`);
  console.log(`Intensity range : ${Math.min(...intensities)} – ${Math.max(...intensities)} gCO₂e/kWh`);
  console.log(`Mean / Median   : ${mean} / ${median} gCO₂e/kWh`);
  console.log(`\n💡 Suggested CARBON_THRESHOLD for runCarbonAware.js: ${median} (median)`);
}

function generateSyntheticData(fromDate, toDate) {
  const entries  = [];
  const current  = new Date(fromDate);
  const INTERVAL = 30 * 60 * 1000;

  while (current < toDate) {
    const hour = current.getHours() + current.getMinutes() / 60;
    const day  = current.getDay(); // 0=Sun
    const isWeekend = day === 0 || day === 6;
    const base  = isWeekend ? 160 : 200;
    const wave  = 80  * Math.sin((hour - 6) * Math.PI / 12);
    const noise = (Math.random() - 0.5) * 40;
    const intensity = Math.max(50, Math.round(base + wave + noise));
    const index = intensity < 100 ? "very low" : intensity < 150 ? "low" :
                  intensity < 220 ? "moderate" : intensity < 290 ? "high" : "very high";
    const next = new Date(current.getTime() + INTERVAL);
    entries.push({ from: current.toISOString(), to: next.toISOString(), intensity, index });
    current.setTime(next.getTime());
  }

  const dataDir = path.join(__dirname, "../data");
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

  fs.writeFileSync(
    path.join(dataDir, "carbonData.json"),
    JSON.stringify({ fetchedAt: new Date().toISOString(), synthetic: true, intervalMins: 30, entries }, null, 2)
  );

  const intensities = entries.map(e => e.intensity);
  const sorted      = [...intensities].sort((a,b)=>a-b);
  const median      = sorted[Math.floor(sorted.length/2)];

  console.log(`Generated ${entries.length} synthetic readings`);
  console.log(`Intensity range : ${Math.min(...intensities)} – ${Math.max(...intensities)} gCO₂e/kWh`);
  console.log(`\n💡 Suggested CARBON_THRESHOLD for runCarbonAware.js: ${median} (median)`);
}

main().catch(err => { console.error(err); process.exit(1); });
