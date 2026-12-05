import { network } from "hardhat";
import { parseEther } from "viem";

export const conn = await network.create();
export const { viem, networkHelpers } = conn;
export const E = (n: string | number) => parseEther(String(n));
export const BATCH = 20n;
/** 0.90 → 0, 1.01 → 11, 1.10 → 20 */
export const tickOf = (price: number) => Math.round((price - 0.9) * 100);
export const priceOf = (tick: number) => E("0.9") + BigInt(tick) * E("0.01");

export async function deployAll() {
  const wallets = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();
  const base = await viem.deployContract("MockToken", ["Test MON", "tMON"]);
  const quote = await viem.deployContract("MockToken", ["Test USD", "tUSD"]);
  const auction = await viem.deployContract("BatchAuction", [base.address, quote.address, BATCH]);
  const amm = await viem.deployContract("NaiveAMM", [base.address, quote.address]);
  return { wallets, publicClient, base, quote, auction, amm };
}

export type Ctx = Awaited<ReturnType<typeof deployAll>>;

export async function as(ctx: Ctx, w: any) {
  const opts = { client: { wallet: w } };
  return {
    auction: await viem.getContractAt("BatchAuction", ctx.auction.address, opts),
    amm: await viem.getContractAt("NaiveAMM", ctx.amm.address, opts),
    base: await viem.getContractAt("MockToken", ctx.base.address, opts),
    quote: await viem.getContractAt("MockToken", ctx.quote.address, opts),
  };
}

/** Mint + approve + deposit into the auction's internal balance. */
export async function fund(ctx: Ctx, w: any, baseAmt: bigint, quoteAmt: bigint) {
  const c = await as(ctx, w);
  const addr = w.account.address;
  if (baseAmt > 0n) {
    await c.base.write.mint([addr, baseAmt]);
    await c.base.write.approve([ctx.auction.address, baseAmt]);
  }
  if (quoteAmt > 0n) {
    await c.quote.write.mint([addr, quoteAmt]);
    await c.quote.write.approve([ctx.auction.address, quoteAmt]);
  }
  await c.auction.write.deposit([baseAmt, quoteAmt]);
  return c;
}

/** Mine so the NEXT transaction lands in the first block of a fresh batch. Returns that batch id. */
export async function toBatchStart(ctx: Ctx) {
  const b = await ctx.publicClient.getBlockNumber();
  const n = (BATCH - ((b + 1n) % BATCH)) % BATCH;
  if (n > 0n) await networkHelpers.mine(n);
  return (b + n + 1n) / BATCH;
}

export async function endBatch() {
  await networkHelpers.mine(BATCH);
}

export async function bals(ctx: Ctx, w: any) {
  const a = w.account.address;
  return {
    base: await ctx.auction.read.baseBal([a]),
    quote: await ctx.auction.read.quoteBal([a]),
  };
}
