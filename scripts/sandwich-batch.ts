// Same intents as sandwich-amm.ts, but inside ONE Sandviç Kalkanı batch:
// bot "front-run" buy + victim buy + market-maker sell + bot "back-run" sell → one uniform price.
import { writeFileSync, existsSync, readFileSync } from "node:fs";
import { parseEther, type Address } from "viem";
import { Actor, ABI, read, pc, loadAccounts, syncStatus, EXPLORER, retry, type Sent } from "./clients.js";
import { loadDeployment, measureBlockTime, fmt, sleep } from "./lib.js";

const d = loadDeployment();
const k = loadAccounts();
const bot = new Actor("bot", k.bot);
const victim = new Actor("victim", k.victim);
const maker = new Actor("maker", k.maker);
const auction = d.auction as Address;
const BB = BigInt(d.batchBlocks);
const tick = (p: number) => Math.round((p - 0.9) * 100);

console.log("═══ AYNI NİYETLER — Sandviç Kalkanı (toplu açık artırma) ═══");
const blockMs = process.env.SKIP_MEASURE
  ? undefined
  : await measureBlockTime(pc as any, Number(process.env.MEASURE_SEC ?? 10));

const bals = async (a: Address) => ({
  base: await read<bigint>(auction, ABI.auction, "baseBal", [a]),
  quote: await read<bigint>(auction, ABI.auction, "quoteBal", [a]),
});
const bot0 = await bals(bot.address);
const vic0 = await bals(victim.address);

await Promise.all([bot.warm(), victim.warm(), maker.warm()]);
// wait for the first block of a fresh batch so all orders land in the same round
const now = await pc.getBlockNumber();
const batch = now / BB + 1n;
const start = batch * BB;
console.log(`Tur uzunluğu ${BB} blok. Tur #${batch} bloğu #${start}'da başlıyor, bekleniyor…`);
while ((await pc.getBlockNumber()) < start) await sleep(150);

console.log("\nEmirler (aynı tur içinde, eth_sendRawTransactionSync):");
const sent: Sent[] = [];
await Promise.all([
  (async () => {
    sent.push(await bot.write(auction, ABI.auction, "placeOrder", [true, tick(1.02), parseEther("500")], "bot ön-alım: AL 500 ≤$1.02"));
    sent.push(await bot.write(auction, ABI.auction, "placeOrder", [false, tick(1.0), parseEther("500")], "bot arka-satım: SAT 500 ≥$1.00"));
  })(),
  victim.write(auction, ABI.auction, "placeOrder", [true, tick(1.02), parseEther("990")], "kurban: AL 990 ≤$1.02 (%2)").then((s) => sent.push(s)),
  maker.write(auction, ABI.auction, "placeOrder", [false, tick(1.0), parseEther("3000")], "maker: SAT 3000 ≥$1.00").then((s) => sent.push(s)),
]);
const outside = sent.filter((s) => s.receipt.blockNumber / BB !== batch);
if (outside.length) {
  console.log(`⚠ ${outside.length} emir tur #${batch} dışına düştü (blok süresi dalgalandı). Script'i tekrar çalıştır.`);
  process.exit(1);
}

const end = (batch + 1n) * BB;
console.log(`\nTur bitişi bekleniyor (blok #${end})…`);
while ((await pc.getBlockNumber()) < end + 2n) await sleep(150);

const st = await retry(() => maker.write(auction, ABI.auction, "settle", [batch], `settle(#${batch}) — 21 basamak zincirde`));
const [, clearTick, volume, demand, supply] = await read<[boolean, number, bigint, bigint, bigint]>(auction, ABI.auction, "results", [batch]);
const p = await read<bigint>(auction, ABI.auction, "price", [clearTick]);
console.log(`  settle gas: ${st.receipt.gasUsed} | temizlenen fiyat $${fmt(p, 2)}, hacim ${fmt(volume, 2)} tMON (talep ${fmt(demand, 0)}, arz ${fmt(supply, 0)})`);

console.log("\nClaim'ler:");
await Promise.all([
  (async () => {
    await retry(() => bot.write(auction, ABI.auction, "claim", [batch, true], "bot claim (alım)"));
    await retry(() => bot.write(auction, ABI.auction, "claim", [batch, false], "bot claim (satım)"));
  })(),
  retry(() => victim.write(auction, ABI.auction, "claim", [batch, true], "kurban claim")),
  retry(() => maker.write(auction, ABI.auction, "claim", [batch, false], "maker claim")),
]);

const bot1 = await bals(bot.address);
const vic1 = await bals(victim.address);
const vicGot = vic1.base - vic0.base;
const vicPaid = vic0.quote - vic1.quote;
const botPnl = bot1.quote - bot0.quote + ((bot1.base - bot0.base) * p) / 10n ** 18n;

console.log("\n─── SONUÇ ───");
console.log(`Temizlenen tek fiyat       : $${fmt(p, 2)} (herkes bu fiyattan)`);
console.log(`Kurban aldı                : ${fmt(vicGot)} tMON, ödedi ${fmt(vicPaid, 2)} tUSD (ort. $${vicGot > 0n ? fmt((vicPaid * 10n ** 18n) / vicGot) : "-"})`);
console.log(`🟢 Bot kâr/zarar (tur fiyatıyla): $${fmt(botPnl, 4)}  → sıralama avantajı yok`);
if (existsSync("deployments/last-sandwich-amm.json")) {
  const a = JSON.parse(readFileSync("deployments/last-sandwich-amm.json", "utf8"));
  console.log(`Karşılaştırma — AMM'de: kurban kaybı $${a.victimLossUsd}, bot kârı $${a.botProfitUsd}`);
}
console.log(`Makbuz süreleri: ${sent.map((s) => s.ms).join(" / ")} ms — ${syncStatus() ? "eth_sendRawTransactionSync" : "normal gönderim + bekleme"}`);

writeFileSync(
  "deployments/last-sandwich-batch.json",
  JSON.stringify(
    {
      at: new Date().toISOString(),
      blockTimeMs: blockMs ? Math.round(blockMs) : undefined,
      batch: Number(batch),
      clearingPrice: fmt(p, 2),
      volume: fmt(volume, 2),
      victimGot: fmt(vicGot),
      victimPaid: fmt(vicPaid, 2),
      botPnlUsd: fmt(botPnl, 4),
      settleGas: Number(st.receipt.gasUsed),
      txs: [...sent, st].map((t) => ({ hash: t.hash, block: Number(t.receipt.blockNumber), ms: t.ms, url: `${EXPLORER}/tx/${t.hash}` })),
    },
    null,
    2,
  ),
);
console.log("→ deployments/last-sandwich-batch.json");
