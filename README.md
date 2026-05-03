# Carbon-Aware Blockchain Transaction Scheduler

A dissertation experiment comparing a **carbon-aware** blockchain scheduler against a **baseline** scheduler, using real UK National Grid carbon intensity data to estimate and reduce the carbon footprint of Ethereum smart contract transactions.

---

## Overview

| Component | Technology |
|-----------|-----------|
| Local blockchain runtime | Ganache (or Hardhat node) |
| Development toolchain | Hardhat |
| Smart contract language | Solidity 0.8.24 |
| Carbon data source | UK National Grid Carbon Intensity API |
| Scripting | Node.js |

### What the experiment measures

| Metric | Description |
|--------|-------------|
| `emissionsGCO2e` | Estimated grams CO₂ equivalent per transaction |
| `carbonIntensity` | Grid intensity (gCO₂e/kWh) at execution time |
| `latencyMs` | Time from transaction arrival to receipt |
| `waitingMs` | Time the scheduler held the transaction before submission |
| `gasUsed` | Gas consumed — proxy for computational effort |

---

## Prerequisites

- **Node.js** ≥ 18
- **npm** ≥ 9
- **Ganache** (Desktop or CLI) — [https://trufflesuite.com/ganache/](https://trufflesuite.com/ganache/)

---

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Start Ganache

**Option A — Ganache Desktop**
Open the app and start a new workspace. It should run on `http://127.0.0.1:7545`.
Update `hardhat.config.js` → `networks.ganache.url` if needed.

**Option B — Hardhat's built-in node** (simpler)
```bash
npm run node
```
This starts a local chain on `http://127.0.0.1:8545`. All other commands use `--network localhost` by default.

### 3. Compile the contract

```bash
npm run compile
```

---

## Running the experiment

Run these steps in order.

### Step 1 — Deploy the contract

```bash
npm run deploy
```

Writes `data/deployment.json` with the contract address.

### Step 2 — Fetch carbon intensity data

```bash
npm run fetch:carbon
```

Fetches the last 24 hours from the UK National Grid API. Falls back to synthetic data automatically if the API is unavailable.

To specify a custom time window:
```bash
node scripts/fetchCarbonData.js 2024-03-01T00:00Z 2024-03-01T06:00Z
```

### Step 3 — Generate transaction workload

```bash
npm run generate:workload
```

Creates `data/workload.json` with 100 transactions arriving over 3600 seconds.

To customise:
```bash
node scripts/generateWorkload.js --txCount 200 --durationSecs 7200 --seed 99
```

### Step 4 — Run the baseline scheduler

```bash
npm run run:baseline
```

Submits every transaction immediately on arrival. Saves results to `results/baseline-*.json` and `results/baseline-latest.json`.

### Step 5 — Run the carbon-aware scheduler

```bash
npm run run:carbon
```

Queues transactions and releases them when grid conditions improve. Saves results to `results/carbon-aware-*.json`.

### Step 6 — Compare results

```bash
npm run compare
```

Prints a full comparison report and saves `results/comparison-latest.json`.

---

## Running all steps at once (steps 4–6)

```bash
npm run run:all
```

> ⚠️ This does **not** include deploy, carbon fetch, or workload generation. Run those manually first.

---

## Tuning the carbon-aware scheduler

Edit the `SCHEDULER_CONFIG` block at the top of `scripts/runCarbonAware.js`:

```js
const SCHEDULER_CONFIG = {
  CARBON_THRESHOLD:   180,   // gCO₂e/kWh — release if intensity ≤ this
  MAX_DELAY_SECONDS:  600,   // never hold a transaction longer than 10 min
  QUEUE_THRESHOLD:    20,    // release if queue grows beyond this size
  TICK_INTERVAL_MS:  1000,   // how often the scheduler checks (ms)
  LOOKAHEAD_SECONDS: 1800    // look-ahead horizon in the carbon trace
};
```

| Parameter | Effect of increasing |
|-----------|---------------------|
| `CARBON_THRESHOLD` | Releases more easily → less carbon saving, less latency |
| `MAX_DELAY_SECONDS` | Holds longer → more potential saving, higher max latency |
| `QUEUE_THRESHOLD` | Allows bigger batches → more bursty, higher throughput |

---

## Energy & emissions model

```
E_i = A + B × gasUsed    (kWh)
C_i = E_i × I_i          (gCO₂e)
```

Where:
- `A = 1e-6 kWh` — fixed per-transaction overhead
- `B = 2e-9 kWh/gas` — per-gas scaling factor
- `I_i` — carbon intensity at execution time (gCO₂e/kWh)

This is a **comparative proxy model**, not a physical measurement. It creates consistent estimates so both schedulers can be fairly compared. The key claim is relative reduction, not absolute real-world emissions.

---

## Project structure

```
carbon-scheduler/
├── contracts/
│   └── WorkloadContract.sol   ← Solidity contract (simple/medium/heavy fns)
├── scripts/
│   ├── deploy.js              ← Deploy to local chain
│   ├── fetchCarbonData.js     ← Pull UK carbon intensity data
│   ├── generateWorkload.js    ← Create synthetic transaction workload
│   ├── runBaseline.js         ← Baseline scheduler
│   ├── runCarbonAware.js      ← Carbon-aware scheduler
│   ├── compare.js             ← Results comparison & report
│   └── utils.js               ← Shared helpers
├── data/
│   ├── carbonData.json        ← (generated) carbon intensity trace
│   ├── workload.json          ← (generated) transaction arrivals
│   └── deployment.json        ← (generated) contract address
├── results/
│   ├── baseline-latest.json   ← Latest baseline run
│   ├── carbon-aware-latest.json
│   └── comparison-latest.json
├── hardhat.config.js
└── package.json
```

---

## Result fields

Each result record contains:

| Field | Description |
|-------|-------------|
| `scheduler` | `"baseline"` or `"carbon-aware"` |
| `logicalTxId` | Unique transaction identifier |
| `workloadType` | `simple`, `medium`, or `heavy` |
| `arrivalTimeISO` | When the scheduler received the transaction |
| `submissionTimeISO` | When it was submitted to the blockchain |
| `receiptTimeISO` | When execution completed |
| `waitingMs` | Queuing delay (0 for baseline) |
| `latencyMs` | End-to-end time (arrival → receipt) |
| `gasUsed` | Gas consumed |
| `carbonIntensity` | gCO₂e/kWh at submission time |
| `energyKWh` | Estimated energy |
| `emissionsGCO2e` | Estimated CO₂e |
| `releaseReason` | Why the queue was released (carbon-aware only) |

---

## Dissertation notes

### What this experiment proves

> An off-chain scheduler can use real-time carbon intensity signals to shift blockchain transaction execution into lower-carbon periods, reducing estimated CO₂e emissions under bounded delay constraints.

### Key limitations to acknowledge

1. **Local testnet only** — gas costs and timing differ from Ethereum mainnet
2. **Proxy energy model** — gas is used as a proxy for computational effort; real-world energy depends on hardware and network conditions
3. **Carbon data granularity** — the UK API updates every 30 minutes; finer-grained data would improve accuracy
4. **Single-node setup** — no consensus overhead; real PoS Ethereum has different energy characteristics

### Suggested further work

- Threshold sensitivity analysis (vary `CARBON_THRESHOLD` systematically)
- Multiple experimental runs with different seeds for statistical significance
- Batching strategy optimisation
- Integration with forecast API for predictive scheduling
