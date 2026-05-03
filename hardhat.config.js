require("@nomicfoundation/hardhat-toolbox");

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: { enabled: true, runs: 200 }
    }
  },
  networks: {
    localhost: {
      url: "HTTP://127.0.0.1:7545",
      // Ganache default accounts — change if needed
      accounts: [
        "0x118c247e555ea913a67751576682143c75c1ae9c9486682da0dd4281ec64551e"
      ]
    },
    ganache: {
      url: "HTTP://127.0.0.1:7545",
      accounts: [
        "0x118c247e555ea913a67751576682143c75c1ae9c9486682da0dd4281ec64551e"
      ]
    }
  },
  paths: {
    sources: "./contracts",
    scripts: "./scripts",
    artifacts: "./artifacts"
  }
};
