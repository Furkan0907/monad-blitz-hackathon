// Vercel serverless demo runner. Uses three throwaway TESTNET accounts (bot, victim, maker) whose keys live
// only in Vercel env vars (BOT_KEY, VICTIM_KEY, MAKER_KEY) — never in the browser bundle.
//   GET /api/demo?action=amm              → staged sandwich on NaiveAMM (+ arbitrage back to $1.00)
//   GET /api/demo?action=place            → same intents as 4 orders in one fresh Kalkan batch
//   GET /api/demo?action=finish&batch=N   → wait for batch end, settle, claim, report
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  encodeFunctionData,
  http,
  keccak256,
  parseAbi,
  parseEther,
  type Abi,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { monadTestnet as chain } from "viem/chains";
import { sendRawTransactionSync } from "viem/actions";

const RPC = process.env.MONAD_RPC_URL || "https://testnet-rpc.monad.xyz";
const EXPLORER = "https://testnet.monadscan.com";
// RPC allows 20 req/s → space requests and retry 429s
let lastSlot = 0;
const throttledFetch: typeof fetch = async (input, init) => {
  const now = Date.now();
  const slot = Math.max(now, lastSlot + 70);
  lastSlot = slot;
  if (slot > now) await new Promise((r) => setTimeout(r, slot - now));
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(input, init);
    if (res.status !== 429 || attempt >= 8) return res;
    await new Promise((r) => setTimeout(r, 250 + attempt * 250));
  }
};
const transport = http(RPC, { retryCount: 4, retryDelay: 400, timeout: 25_000, fetchFn: throttledFetch });
const pc = createPublicClient({ chain, transport, pollingInterval: 200, cacheTime: 0 });
// Self-contained on purpose: Vercel compiles api/*.ts file-by-file, so no JSON/relative imports.
const ABI = {
  amm: parseAbi([
    "function quoteBuy(uint256) view returns (uint256)",
    "function reserveBase() view returns (uint256)",
    "function reserveQuote() view returns (uint256)",
    "function buyBase(uint256 quoteIn, uint256 minBaseOut) returns (uint256)",
    "function sellBase(uint256 baseIn, uint256 minQuoteOut) returns (uint256)",
    "event Swap(address indexed user, bool isBuy, uint256 amountIn, uint256 amountOut)",
  ]) as Abi,
  auction: parseAbi([
    "function placeOrder(bool isBuy, uint8 tick, uint128 amount)",
    "function settle(uint256 batch)",
    "function claim(uint256 batch, bool isBuy)",
    "function price(uint8 tick) view returns (uint256)",
    "function results(uint256) view returns (bool settled, uint8 tick, uint256 volume, uint256 demand, uint256 supply)",
    "function getOrder(uint256 batch, address user, bool isBuy) view returns ((uint128 amount, uint8 tick, bool exists, bool claimed))",
    "event Claimed(uint256 indexed batch, address indexed user, bool isBuy, uint256 filled, uint256 quoteAmount, uint256 refund)",
  ]) as Abi,
};
const D = {
  batchBlocks: 40,
  auction: "0x683a3590a6f072b903d735b2c5376f9daed8fe6c" as Address,
  amm: "0xb47356434395f32d87c41224e7ea49487ff67ea3" as Address,
};
const BB = BigInt(D.batchBlocks);
const E18 = 10n ** 18n;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const num = (x: bigint) => Number(x) / 1e18;

type Step = { who: string; label: string; hash: Hex; url: string; block: number; ms: number; sync: boolean };

let fees: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } | undefined;

function actor(who: string, envKey: string) {
  const pk = process.env[envKey] as Hex | undefined;
  if (!pk) throw new Error(`${envKey} ortam değişkeni tanımlı değil`);
  const account = privateKeyToAccount(pk);
  const wallet = createWalletClient({ account, chain, transport });
  let nonce: number | undefined;
  return {
    who,
    address: account.address,
    async warm() {
      if (nonce === undefined) nonce = await pc.getTransactionCount({ address: account.address, blockTag: "pending" });
      if (!fees) {
        const f = await pc.estimateFeesPerGas();
        fees = { maxFeePerGas: f.maxFeePerGas!, maxPriorityFeePerGas: f.maxPriorityFeePerGas! };
      }
    },
    /** sign + broadcast without waiting (so several orders hit the same block); returns a confirm() */
    async fire(to: Address, abi: Abi, functionName: string, args: readonly unknown[], label: string) {
      await this.warm();
      const data = encodeFunctionData({ abi, functionName, args } as any);
      const est = await pc.estimateGas({ account, to, data });
      return { data, est, label, to };
    },
    async broadcast(prepared: { data: Hex; est: bigint; label: string; to: Address }[]) {
      const sent = [];
      for (const p of prepared) {
        const serializedTransaction = await wallet.signTransaction({
          to: p.to, data: p.data, gas: (p.est * 115n) / 100n, nonce: nonce!++, ...fees!, chain,
        } as any);
        sent.push({ ...p, serializedTransaction, hash: keccak256(serializedTransaction) });
      }
      return sent;
    },
    async send(to: Address, abi: Abi, functionName: string, args: readonly unknown[], label: string) {
      await this.warm();
      const data = encodeFunctionData({ abi, functionName, args } as any);
      const est = await pc.estimateGas({ account, to, data });
      const n = nonce!++;
      try {
        const serializedTransaction = await wallet.signTransaction({
          to, data, gas: (est * 115n) / 100n, nonce: n, ...fees!, chain,
        } as any);
        const hash = keccak256(serializedTransaction);
        const t0 = Date.now();
        let receipt: TransactionReceipt | undefined;
        let sync = false;
        try {
          receipt = (await sendRawTransactionSync(pc as any, { serializedTransaction })) as TransactionReceipt;
          sync = true;
        } catch {
          try {
            await pc.sendRawTransaction({ serializedTransaction });
          } catch (e: any) {
            if (!/already known|nonce too low/i.test(String(e?.details ?? e?.message))) throw e;
          }
          receipt = await pc.waitForTransactionReceipt({ hash });
        }
        if (receipt.status !== "success") throw new Error(`${label}: işlem geri döndü`);
        const step: Step = { who, label, hash, url: `${EXPLORER}/tx/${hash}`, block: Number(receipt.blockNumber), ms: Date.now() - t0, sync };
        return { step, receipt };
      } catch (e) {
        nonce = undefined;
        throw e;
      }
    },
  };
}

const read = <T>(address: Address, abi: Abi, functionName: string, args: readonly unknown[] = []) =>
  pc.readContract({ address, abi, functionName, args } as any) as Promise<T>;

function events(receipt: TransactionReceipt, abi: Abi, eventName: string) {
  const out: any[] = [];
  for (const log of receipt.logs) {
    try {
      const ev = decodeEventLog({ abi, data: log.data, topics: (log as any).topics }) as any;
      if (ev.eventName === eventName) out.push(ev.args);
    } catch {}
  }
  return out;
}

function isqrt(n: bigint) {
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

const clamp = (x: number, lo: number, hi: number) => (Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : lo);

async function runAmm(victimUsd: number, botUsd: number, slipPct: number) {
  const bot = actor("bot", "BOT_KEY");
  const victim = actor("kurban", "VICTIM_KEY");
  const maker = actor("arbitrajcı", "MAKER_KEY");
  await Promise.all([bot.warm(), victim.warm(), maker.warm()]);
  const VICTIM_IN = parseEther(String(Math.round(victimUsd)));
  const slipBps = BigInt(Math.round(slipPct * 100));
  const rb0 = await read<bigint>(D.amm, ABI.amm, "reserveBase");
  const rq0 = await read<bigint>(D.amm, ABI.amm, "reserveQuote");
  const expected = (rb0 * VICTIM_IN) / (rq0 + VICTIM_IN);
  const minOut = (expected * (10000n - slipBps)) / 10000n;

  // A real bot sizes the attack so the victim's slippage check still passes; cap the requested size.
  const victimOutAfter = (q: bigint) => {
    const out = (rb0 * q) / (rq0 + q);
    return ((rb0 - out) * VICTIM_IN) / (rq0 + q + VICTIM_IN);
  };
  const requested = parseEther(String(Math.round(botUsd)));
  let botIn = requested;
  if (botIn > 0n && victimOutAfter(botIn) < minOut) {
    let lo = 0n;
    let hi = botIn;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2n;
      if (victimOutAfter(mid) >= minOut) lo = mid;
      else hi = mid;
    }
    botIn = (lo * 999n) / 1000n;
  }
  const capped = botIn < requested;
  const steps: Step[] = [];
  let botGot = 0n;
  let botBack = 0n;
  if (botIn > parseEther("1")) {
    const s1 = await bot.send(D.amm, ABI.amm, "buyBase", [botIn, 0n], `Bot önden alır (${num(botIn).toFixed(0)} USD)`);
    botGot = events(s1.receipt, ABI.amm, "Swap")[0].amountOut as bigint;
    steps.push(s1.step);
  } else botIn = 0n;
  const s2 = await victim.send(D.amm, ABI.amm, "buyBase", [VICTIM_IN, minOut], `Kurban alır (${victimUsd.toFixed(0)} USD, %${slipPct} slippage)`);
  const victimGot = events(s2.receipt, ABI.amm, "Swap")[0].amountOut as bigint;
  steps.push(s2.step);
  if (botGot > 0n) {
    const s3 = await bot.send(D.amm, ABI.amm, "sellBase", [botGot, 0n], "Bot arkadan satar");
    botBack = events(s3.receipt, ABI.amm, "Swap")[0].amountOut as bigint;
    steps.push(s3.step);
  }

  // arbitrageur restores $1.00 so every visitor sees the same starting point (not part of the attack)
  const rb = await read<bigint>(D.amm, ABI.amm, "reserveBase");
  const rq = await read<bigint>(D.amm, ABI.amm, "reserveQuote");
  const target = isqrt(rb * rq);
  if (target > rb + parseEther("0.01")) await maker.send(D.amm, ABI.amm, "sellBase", [target - rb, 0n], "arbitraj");
  else if (rb > target + parseEther("0.01")) await maker.send(D.amm, ABI.amm, "buyBase", [target - rq, 0n], "arbitraj");

  const lossBase = expected > victimGot ? expected - victimGot : 0n;
  return {
    steps,
    victimIn: victimUsd,
    botIn: num(botIn),
    botCapped: capped,
    slipPct,
    expectedBase: num(expected),
    victimGot: num(victimGot),
    avgNoAttack: num((VICTIM_IN * E18) / expected),
    avgWithAttack: num((VICTIM_IN * E18) / victimGot),
    victimLossUsd: num((lossBase * VICTIM_IN) / expected),
    botProfitUsd: num(botBack - botIn),
  };
}

const tick = (p: number) => Math.round((p - 0.9) * 100);

async function runPlace(victimAmt: number, victimLimit: number) {
  const bot = actor("bot", "BOT_KEY");
  const victim = actor("kurban", "VICTIM_KEY");
  const maker = actor("maker", "MAKER_KEY");
  await Promise.all([bot.warm(), victim.warm(), maker.warm()]);
  // join the current batch if enough blocks remain, otherwise wait for the next one
  const now = await pc.getBlockNumber();
  const remaining = (now / BB + 1n) * BB - now;
  const target = remaining >= 30n ? now / BB : now / BB + 1n;
  // prepare (estimate gas) for all 4 orders first, then broadcast them together
  const P = (a: ReturnType<typeof actor>, isBuy: boolean, p: number, amt: string, label: string) =>
    a.fire(D.auction, ABI.auction, "placeOrder", [isBuy, tick(p), parseEther(amt)], label);
  const prepared = await Promise.all([
    P(bot, true, 1.02, "500", "Bot: AL 500 (≤ $1.02) — 'önden alım'"),
    P(bot, false, 1.0, "500", "Bot: SAT 500 (≥ $1.00) — 'arkadan satım'"),
    P(victim, true, victimLimit, String(Math.round(victimAmt)), `Kurban: AL ${Math.round(victimAmt)} (≤ $${victimLimit.toFixed(2)})`),
    P(maker, false, 1.0, "3000", "Piyasa yapıcı: SAT 3000 (≥ $1.00)"),
  ]);
  const signed = [
    ...(await bot.broadcast(prepared.slice(0, 2))).map((s) => ({ ...s, who: "bot" })),
    ...(await victim.broadcast([prepared[2]])).map((s) => ({ ...s, who: "kurban" })),
    ...(await maker.broadcast([prepared[3]])).map((s) => ({ ...s, who: "maker" })),
  ];
  while ((await pc.getBlockNumber()) < target * BB) await sleep(120);
  const t0 = Date.now();
  await Promise.all(
    signed.map((s) =>
      pc.sendRawTransaction({ serializedTransaction: s.serializedTransaction }).catch((e: any) => {
        if (!/already known/i.test(String(e?.details ?? e?.message))) throw e;
      }),
    ),
  );
  const steps: Step[] = await Promise.all(
    signed.map(async (s) => {
      const r = await pc.waitForTransactionReceipt({ hash: s.hash });
      if (r.status !== "success") throw new Error(`${s.label}: işlem geri döndü`);
      return { who: s.who, label: s.label, hash: s.hash, url: `${EXPLORER}/tx/${s.hash}`, block: Number(r.blockNumber), ms: Date.now() - t0, sync: false };
    }),
  );
  steps.sort((a, b) => a.block - b.block);
  // the victim's batch is the one we settle and report
  const batch = BigInt(steps.find((s) => s.who === "kurban")!.block) / BB;
  const sameBatch = steps.every((s) => BigInt(s.block) / BB === batch);
  return { batch: Number(batch), endBlock: Number((batch + 1n) * BB), sameBatch, steps };
}

async function runFinish(batch: bigint) {
  const bot = actor("bot", "BOT_KEY");
  const victim = actor("kurban", "VICTIM_KEY");
  const maker = actor("maker", "MAKER_KEY");
  await Promise.all([bot.warm(), victim.warm(), maker.warm()]);
  while ((await pc.getBlockNumber()) < (batch + 1n) * BB + 2n) await sleep(150);

  const steps: Step[] = [];
  let settled = (await read<[boolean]>(D.auction, ABI.auction, "results", [batch]))[0];
  for (let i = 0; !settled && i < 3; i++) {
    try {
      steps.push((await maker.send(D.auction, ABI.auction, "settle", [batch], "settle: 21 fiyat basamağı zincirde taranır")).step);
      settled = true;
    } catch {
      await sleep(600);
      settled = (await read<[boolean]>(D.auction, ABI.auction, "results", [batch]))[0];
    }
  }
  const [, t, volume] = await read<[boolean, number, bigint]>(D.auction, ABI.auction, "results", [batch]);
  const p = await read<bigint>(D.auction, ABI.auction, "price", [t]);

  const claims: { who: string; isBuy: boolean; filled: bigint; quote: bigint }[] = [];
  const claim = async (a: ReturnType<typeof actor>, isBuy: boolean) => {
    const o = await read<{ exists: boolean; claimed: boolean }>(D.auction, ABI.auction, "getOrder", [batch, a.address, isBuy]);
    if (!o.exists || o.claimed) return;
    const r = await a.send(D.auction, ABI.auction, "claim", [batch, isBuy], `claim (${a.who})`);
    const ev = events(r.receipt, ABI.auction, "Claimed")[0];
    claims.push({ who: a.who, isBuy, filled: ev.filled, quote: ev.quoteAmount });
  };
  await Promise.all([
    (async () => {
      await claim(bot, true);
      await claim(bot, false);
    })(),
    claim(victim, true),
    claim(maker, false),
  ]);
  const get = (who: string, isBuy: boolean) => claims.find((c) => c.who === who && c.isBuy === isBuy);
  const vb = get("kurban", true);
  const bb = get("bot", true);
  const bs = get("bot", false);
  const botPnl = bb && bs ? bs.quote - bb.quote + ((bb.filled - bs.filled) * p) / E18 : 0n;
  return {
    batch: Number(batch),
    price: num(p),
    volume: num(volume),
    victimGot: vb ? num(vb.filled) : null,
    victimPaid: vb ? num(vb.quote) : null,
    botPnlUsd: num(botPnl),
    steps,
  };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const action = url.searchParams.get("action");
  try {
    let body: unknown;
    const q = (k: string, d: number) => Number(url.searchParams.get(k) ?? d);
    if (action === "amm") body = await runAmm(clamp(q("victim", 1000), 100, 5000), clamp(q("bot", 500), 0, 2000), clamp(q("slip", 2), 0.5, 5));
    else if (action === "place") body = await runPlace(clamp(q("victim", 990), 100, 3000), Math.round(clamp(q("limit", 1.02), 0.95, 1.05) * 100) / 100);
    else if (action === "finish") body = await runFinish(BigInt(url.searchParams.get("batch") ?? "0"));
    else return Response.json({ error: "action=amm|place|finish" }, { status: 400 });
    return Response.json(body, { headers: { "cache-control": "no-store" } });
  } catch (e: any) {
    const msg = String(e?.shortMessage ?? e?.message ?? e);
    return Response.json({ error: msg.slice(0, 300) }, { status: 500 });
  }
}
