// Gives the web demo accounts (bot, victim, maker) plenty of test tokens so visitors' scenarios never run dry.
import { parseEther, type Address } from "viem";
import { Actor, ABI, loadAccounts, deployerActor } from "./clients.js";
import { loadDeployment, fmt } from "./lib.js";
import { read } from "./clients.js";

const d = loadDeployment();
const k = loadAccounts();
const deployer = deployerActor();
const MINT = parseEther("500000");
const DEP = parseEther("300000");
for (const a of [new Actor("bot", k.bot), new Actor("victim", k.victim), new Actor("maker", k.maker)]) {
  await deployer.write(d.base as Address, ABI.token, "mint", [a.address, MINT], `mint tMON → ${a.name}`);
  await deployer.write(d.quote as Address, ABI.token, "mint", [a.address, MINT], `mint tUSD → ${a.name}`);
  await a.write(d.auction as Address, ABI.auction, "deposit", [DEP, DEP], `deposit 300k/300k`);
  const bq = await read<bigint>(d.auction as Address, ABI.auction, "quoteBal", [a.address]);
  console.log(`  ${a.name}: Kalkan tUSD bakiyesi ${fmt(bq, 0)}`);
}
