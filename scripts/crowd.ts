// 8 traders place random orders around $1.00 for a few batches → live depth fills up in the UI.
// Each round: wait for a fresh batch, everyone orders in parallel, then settle + claim after it closes.
import { parseEther, type Address } from "viem";
import { Actor, ABI, read, pc, loadAccounts, retry, deployerActor } from "./clients.js";
import { loadDeployment, fmt, sleep } from "./lib.js";

const d = loadDeployment();
const k = loadAccounts();
const traders = k.traders.map((pk, i) => new Actor(`trader${i + 1}`, pk));
const auction = d.auction as Address;
const settler = deployerActor(); // settle is the expensive tx (~620k gas) → deployer pays it
const BB = BigInt(d.batchBlocks);
const ROUNDS = Number(process.env.ROUNDS ?? 3);
const rnd = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));

console.log(`═══ KALABALIK: ${traders.length} trader × ${ROUNDS} tur ═══`);
let pending: { batch: bigint; t: Actor; isBuy: boolean }[] = [];

async function settleAndClaim(list: typeof pending) {
  if (!list.length) return;
  const batch = list[0].batch;
  while ((await pc.getBlockNumber()) < (batch + 1n) * BB + 2n) await sleep(150);
  const res = await read<[boolean]>(auction, ABI.auction, "results", [batch]);
  if (!res[0])
    await retry(() => settler.write(auction, ABI.auction, "settle", [batch], `settle #${batch}`)).catch((e) =>
      console.log(`  settle hata: ${e.shortMessage ?? e.message}`),
    );
  const [, tick, volume] = await read<[boolean, number, bigint]>(auction, ABI.auction, "results", [batch]);
  const p = await read<bigint>(auction, ABI.auction, "price", [tick]);
  console.log(`  ➜ tur #${batch}: fiyat $${fmt(p, 2)}, hacim ${fmt(volume, 1)} tMON`);
  // one claim per trader at a time (same-account nonces), traders in parallel
  const byTrader = new Map<Actor, boolean[]>();
  for (const o of list) byTrader.set(o.t, [...(byTrader.get(o.t) ?? []), o.isBuy]);
  await Promise.all(
    [...byTrader].map(async ([t, sides]) => {
      for (const s of sides) await retry(() => t.write(auction, ABI.auction, "claim", [batch, s])).catch((e) => console.log(`  claim hata ${t.name}: ${e.shortMessage ?? e.message}`));
    }),
  );
  console.log(`  ✓ ${list.length} claim`);
}

for (const t of traders) await t.warm();
for (let r = 0; r < ROUNDS; r++) {
  const batch = (await pc.getBlockNumber()) / BB + 1n;
  while ((await pc.getBlockNumber()) < batch * BB) await sleep(150);
  console.log(`\nTur #${batch}: emirler gönderiliyor…`);
  const placed: typeof pending = [];
  await Promise.all(
    traders.map(async (t) => {
      const isBuy = Math.random() < 0.5;
      const tk = isBuy ? rnd(8, 14) : rnd(6, 12);
      const amt = parseEther(String(rnd(20, 300)));
      try {
        const s = await t.write(auction, ABI.auction, "placeOrder", [isBuy, tk, amt]);
        const b = s.receipt.blockNumber / BB;
        placed.push({ batch: b, t, isBuy });
        console.log(`  ${t.name.padEnd(8)} ${isBuy ? "AL " : "SAT"} ${fmt(amt, 0).padStart(3)} @ $${(0.9 + tk / 100).toFixed(2)}  (${s.ms} ms)`);
      } catch (e: any) {
        console.log(`  ${t.name} hata: ${e.shortMessage ?? e.message}`);
      }
    }),
  );
  // previous round's claims run while this round is open
  // group by the batch each order actually landed in (fast blocks can push late orders to the next batch)
  const prev = pending;
  pending = placed;
  for (const b of [...new Set(prev.map((o) => o.batch))].sort()) await settleAndClaim(prev.filter((o) => o.batch === b));
}
for (const b of [...new Set(pending.map((o) => o.batch))].sort()) await settleAndClaim(pending.filter((o) => o.batch === b));
console.log("\nBitti.");
