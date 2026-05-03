/**
 * deploy.js
 * Deploys WorkloadContract to the local Hardhat/Ganache node and writes
 * the contract address to data/deployment.json for use by the scheduler scripts.
 */
const hre = require("hardhat");
const fs  = require("fs");
const path = require("path");

async function main() {
  console.log("=== Deploying WorkloadContract ===\n");

  const [deployer] = await hre.ethers.getSigners();
  console.log(`Deployer address : ${deployer.address}`);

  const balance = await hre.ethers.provider.getBalance(deployer.address);
  console.log(`Deployer balance : ${hre.ethers.formatEther(balance)} ETH\n`);

  const WorkloadContract = await hre.ethers.getContractFactory("WorkloadContract");
  const contract = await WorkloadContract.deploy();
  await contract.waitForDeployment();

  const address = await contract.getAddress();
  console.log(`WorkloadContract deployed to: ${address}`);

  // Save address for other scripts
  const dataDir = path.join(__dirname, "../data");
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

  const deployment = {
    address,
    network: hre.network.name,
    deployer: deployer.address,
    deployedAt: new Date().toISOString()
  };

  fs.writeFileSync(
    path.join(dataDir, "deployment.json"),
    JSON.stringify(deployment, null, 2)
  );
  console.log("\nDeployment info saved to data/deployment.json");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
