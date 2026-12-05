// Creates local test accounts (bot, victim, maker, 8 traders), sends them a little MON,
// mints test tokens, approves the auction + AMM and deposits into the auction.
import { parseEther, maxUint256, formatEther } from "viem";
import { Actor, ABI, read, pc, loadAccounts, deployerActor, pool } from "./clients.js";
import { loadDeployment } from "./lib.js";

const d = loadDeployment();
const keys = loadAccounts(true);
const deployer = deployerActor();
const actors = [
  { a: new Actor("bot", keys.bot), mon: process.env.MON ?? "1" },
  { a: new Actor("victim", keys.victim), mon: process.env.MON ?? "1" },
  { a: new Actor("maker", keys.maker), mon: process.env.MON ?? "1" },
  ...keys.traders.map((k, i) => ({ a: new Actor(`trader${i + 1}`, k), mon: "0.8" })),
];
console.log("Deployer MON:", formatEther(await pc.getBalance({ address: deployer.address })));

const MINT = parseEther("50000");
// ONLY=maker,victim → top up just these accounts
if (process.env.ONLY) {
  const only = process.env.ONLY.split(",");
  actors.splice(0, actors.length, ...actors.filter(({ a }) => only.includes(a.name)));
}
const DEPOSIT = parseEther("20000");

// deployer: strictly one tx in flight (Monad reserve-balance rule reverts concurrent value transfers)
await pool(actors, 1, async ({ a, mon }) => {
  const bal = await pc.getBalance({ address: a.address });
  if (bal < parseEther(mon) / 2n) {
    // Monad reserve-balance rule: a value transfer from a low-balance account reverts if the same
    // account sent a tx in the last ~3 blocks → wait a few blocks first.
    const start = await pc.getBlockNumber();
    while ((await pc.getBlockNumber()) < start + 5n) await new Promise((r) => setTimeout(r, 400));
    await deployer.send(a.address, "0x", parseEther(mon), `MON → ${a.name}`);
  }
  for (const [tok, sym, balFn] of [[d.base, "tMON", "baseBal"], [d.quote, "tUSD", "quoteBal"]] as const) {
    const w = await read<bigint>(tok as any, ABI.token, "balanceOf", [a.address]);
    const dep = await read<bigint>(d.auction as any, ABI.auction, balFn, [a.address]);
    if (w + dep === 0n) await deployer.write(tok as any, ABI.token, "mint", [a.address, MINT], `mint ${sym} → ${a.name}`);
  }
});

// each account: approvals + deposit
await pool(actors, 4, async ({ a }) => {
  const deposited = await read<bigint>(d.auction as any, ABI.auction, "baseBal", [a.address]);
  if (deposited > 0n) return console.log(`  · ${a.name} zaten hazır`);
  await a.write(d.base as any, ABI.token, "approve", [d.auction, maxUint256], "approve tMON→auction");
  await a.write(d.quote as any, ABI.token, "approve", [d.auction, maxUint256], "approve tUSD→auction");
  await a.write(d.base as any, ABI.token, "approve", [d.amm, maxUint256], "approve tMON→amm");
  await a.write(d.quote as any, ABI.token, "approve", [d.amm, maxUint256], "approve tUSD→amm");
  await a.write(d.auction as any, ABI.auction, "deposit", [DEPOSIT, DEPOSIT], "deposit 20k/20k");
});

console.log("\nHesaplar hazır:");
for (const { a } of actors) console.log(`  ${a.name.padEnd(9)} ${a.address}`);
console.log("Deployer MON:", formatEther(await pc.getBalance({ address: deployer.address })));
