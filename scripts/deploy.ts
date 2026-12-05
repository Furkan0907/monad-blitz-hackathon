import { network } from "hardhat";
import { parseEther } from "viem";
import { saveDeployment, measureBlockTime, fmt } from "./lib.js";

const BATCH_BLOCKS = 40n; // testnet ~108 ms/blok ölçüldü → tur ≈ 4,3 sn
const SEED = parseEther("100000");
const DUST = parseEther("1");

const { viem } = await network.create();
const pc = await viem.getPublicClient();
const [deployer] = await viem.getWalletClients();
const me = deployer.account.address;
const chainId = await pc.getChainId();
console.log("Ağ chainId:", chainId, "Deployer:", me, "MON:", fmt(await pc.getBalance({ address: me })));

const blockMs = await measureBlockTime(pc, 10);
const wait = (hash: `0x${string}`) => pc.waitForTransactionReceipt({ hash });

const base = await viem.deployContract("MockToken", ["Test MON", "tMON"]);
console.log("tMON:", base.address);
const quote = await viem.deployContract("MockToken", ["Test USD", "tUSD"]);
console.log("tUSD:", quote.address);
const auction = await viem.deployContract("BatchAuction", [base.address, quote.address, BATCH_BLOCKS]);
console.log("BatchAuction:", auction.address);
const amm = await viem.deployContract("NaiveAMM", [base.address, quote.address]);
console.log("NaiveAMM:", amm.address);

// seed AMM 100k/100k → $1.00
await wait(await base.write.mint([me, SEED]));
await wait(await quote.write.mint([me, SEED]));
await wait(await base.write.approve([amm.address, SEED]));
await wait(await quote.write.approve([amm.address, SEED]));
await wait(await amm.write.addLiquidity([SEED, SEED]));
console.log("AMM seed tamam, fiyat:", fmt(await amm.read.getPrice()));

// dust buffer for pro-rata rounding
await wait(await base.write.mint([auction.address, DUST]));
await wait(await quote.write.mint([auction.address, DUST]));
console.log("Toz tamponu: 1 tMON + 1 tUSD");

const deployBlock = Number(await pc.getBlockNumber());
if (chainId === 31337) { console.log("Yerel ağ: deployments dosyası yazılmadı"); process.exit(0); }
saveDeployment({
  chainId,
  deployer: me,
  batchBlocks: Number(BATCH_BLOCKS),
  base: base.address,
  quote: quote.address,
  auction: auction.address,
  amm: amm.address,
  deployBlock,
  measuredBlockTimeMs: Math.round(blockMs),
});
console.log("deployments/monadTestnet.json yazıldı");
console.log("\nVerify komutları:");
console.log(`npx hardhat verify --network monadTestnet ${base.address} "Test MON" tMON`);
console.log(`npx hardhat verify --network monadTestnet ${quote.address} "Test USD" tUSD`);
console.log(`npx hardhat verify --network monadTestnet ${auction.address} ${base.address} ${quote.address} ${BATCH_BLOCKS}`);
console.log(`npx hardhat verify --network monadTestnet ${amm.address} ${base.address} ${quote.address}`);
