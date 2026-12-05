import { createPublicClient, fallback, http, type Abi, type Address } from "viem";
import { monadTestnet } from "viem/chains";
import abis from "./generated/abi.json";
import dep from "./generated/monadTestnet.json";
import lastAmm from "./generated/last-sandwich-amm.json";
import lastBatch from "./generated/last-sandwich-batch.json";

export const chain = monadTestnet;
export const EXPLORER = "https://testnet.monadscan.com";
export const RPC = "https://testnet-rpc.monad.xyz";

export const ABI = abis as { token: Abi; auction: Abi; amm: Abi };
export const D = dep as {
  chainId: number;
  batchBlocks: number;
  base: Address;
  quote: Address;
  auction: Address;
  amm: Address;
  measuredBlockTimeMs?: number;
};

export type AmmResult = {
  victimIn: string;
  expectedBase: string;
  victimGot: string;
  victimLossBase: string;
  victimLossUsd: string;
  botProfitUsd: string;
  txs: { hash: string; block: number; ms: number; url: string }[];
} | null;
export type BatchResult = {
  batch: number;
  clearingPrice: string;
  volume: string;
  victimGot: string;
  victimPaid: string;
  botPnlUsd: string;
  settleGas: number;
  txs: { hash: string; block: number; ms: number; url: string }[];
} | null;
export const LAST_AMM = lastAmm as AmmResult;
export const LAST_BATCH = lastBatch as BatchResult;

export const RPC2 = "https://rpc-testnet.monadinfra.com";
export const pc = createPublicClient({
  chain,
  cacheTime: 0,
  transport: fallback([http(RPC, { batch: true, retryDelay: 400 }), http(RPC2, { batch: true, retryDelay: 400 })]),
});

export const NUM_TICKS = 21;
export const priceOfTick = (t: number) => 0.9 + t * 0.01;
export const fmtUsd = (x: number, d = 2) => `$${x.toFixed(d)}`;
export const toNum = (x: bigint) => Number(x) / 1e18;

/** Same rule as BatchAuction.settle: max volume, then min imbalance, then lowest tick. */
export function clearing(buys: number[], sells: number[]) {
  const D: number[] = [];
  const S: number[] = [];
  let acc = 0;
  for (let i = NUM_TICKS - 1; i >= 0; i--) D[i] = acc += buys[i];
  acc = 0;
  for (let i = 0; i < NUM_TICKS; i++) S[i] = acc += sells[i];
  let bestV = 0;
  let bestImb = Infinity;
  let bestTick = -1;
  for (let i = 0; i < NUM_TICKS; i++) {
    const v = Math.min(D[i], S[i]);
    if (v === 0) continue;
    const imb = Math.abs(D[i] - S[i]);
    if (v > bestV || (v === bestV && imb < bestImb)) {
      bestV = v;
      bestImb = imb;
      bestTick = i;
    }
  }
  return { tick: bestTick, volume: bestV, D, S };
}
