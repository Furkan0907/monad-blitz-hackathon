// Staged sandwich on the plain x*y=k AMM: bot front-runs, victim buys with 2% slippage, bot back-runs.
import { writeFileSync } from "node:fs";
import { parseEther, type Address } from "viem";
import { Actor, ABI, read, pc, loadAccounts, syncStatus, EXPLORER } from "./clients.js";
import { loadDeployment, measureBlockTime, fmt, isqrt } from "./lib.js";

const d = loadDeployment();
const k = loadAccounts();
const bot = new Actor("bot", k.bot);
const victim = new Actor("victim", k.victim);
const maker = new Actor("arbitraj", k.maker);
const amm = d.amm as Address;
const base = d.base as Address;
const quote = d.quote as Address;

console.log("═══ SAHNELENMİŞ SANDVİÇ — Normal AMM (x·y=k) ═══");
const blockMs = process.env.SKIP_MEASURE
  ? undefined
  : await measureBlockTime(pc as any, Number(process.env.MEASURE_SEC ?? 10));

const VICTIM_IN = parseEther(process.env.VICTIM_USD ?? "1000");
const BOT_IN = parseEther(process.env.BOT_USD ?? "500");
const price0 = await read<bigint>(amm, ABI.amm, "getPrice");
const expected = await read<bigint>(amm, ABI.amm, "quoteBuy", [VICTIM_IN]);
const minOut = (expected * 98n) / 100n;
console.log(
  `Havuz fiyatı: $${fmt(price0)} | Kurban niyeti: ${fmt(VICTIM_IN, 0)} tUSD ile tMON al, beklenen ${fmt(expected)} tMON, %2 slippage → min ${fmt(minOut)}`,
);

const bal = (t: Address, a: Address) => read<bigint>(t, ABI.token, "balanceOf", [a]);
const botBase0 = await bal(base, bot.address);
const botQuote0 = await bal(quote, bot.address);
const victimBase0 = await bal(base, victim.address);

console.log("\nİşlemler (eth_sendRawTransactionSync → makbuz süresi):");
const t1 = await bot.write(amm, ABI.amm, "buyBase", [BOT_IN, 0n], `1) ön-alım ${fmt(BOT_IN, 0)} tUSD`);
const t2 = await victim.write(amm, ABI.amm, "buyBase", [VICTIM_IN, minOut], `2) kurban alım ${fmt(VICTIM_IN, 0)} tUSD`);
const botGot = (await bal(base, bot.address)) - botBase0;
const t3 = await bot.write(amm, ABI.amm, "sellBase", [botGot, 0n], `3) arka-satım ${fmt(botGot, 2)} tMON`);

const victimGot = (await bal(base, victim.address)) - victimBase0;
const botProfit = (await bal(quote, bot.address)) - botQuote0;
const lossBase = expected - victimGot;
const lossUsd = (lossBase * VICTIM_IN) / expected; // valued at the price the victim expected
const avgNo = (VICTIM_IN * 10n ** 18n) / expected;
const avgYes = (VICTIM_IN * 10n ** 18n) / victimGot;

console.log("\n─── SONUÇ ───");
console.log(`Kurban saldırısız alacaktı : ${fmt(expected)} tMON (ort. $${fmt(avgNo)})`);
console.log(`Kurban gerçekte aldı       : ${fmt(victimGot)} tMON (ort. $${fmt(avgYes)})`);
console.log(`🔴 Kurban kaybı            : ${fmt(lossBase)} tMON ≈ $${fmt(lossUsd, 2)}`);
console.log(`🔴 Bot kârı                : $${fmt(botProfit, 2)} tUSD`);
console.log(
  `Makbuz süreleri: ${t1.ms} / ${t2.ms} / ${t3.ms} ms — ${syncStatus() ? "eth_sendRawTransactionSync" : "normal gönderim + bekleme"}`,
);

// Arbitrageur pulls the pool back to $1.00 so the demo can be repeated (not part of the attack).
if (!process.env.NO_REBALANCE) {
  const rb = await read<bigint>(amm, ABI.amm, "reserveBase");
  const rq = await read<bigint>(amm, ABI.amm, "reserveQuote");
  const target = isqrt(rb * rq);
  if (target > rb + parseEther("0.01")) {
    await maker.write(amm, ABI.amm, "sellBase", [target - rb, 0n], "4) arbitraj: fiyat → $1.00");
  }
}

const result = {
  at: new Date().toISOString(),
  blockTimeMs: blockMs ? Math.round(blockMs) : undefined,
  victimIn: fmt(VICTIM_IN, 2),
  expectedBase: fmt(expected),
  victimGot: fmt(victimGot),
  victimLossBase: fmt(lossBase),
  victimLossUsd: fmt(lossUsd, 2),
  botProfitUsd: fmt(botProfit, 2),
  sync: syncStatus(),
  txs: [t1, t2, t3].map((t) => ({
    hash: t.hash,
    block: Number(t.receipt.blockNumber),
    ms: t.ms,
    url: `${EXPLORER}/tx/${t.hash}`,
  })),
};
writeFileSync("deployments/last-sandwich-amm.json", JSON.stringify(result, null, 2));
console.log("→ deployments/last-sandwich-amm.json");
