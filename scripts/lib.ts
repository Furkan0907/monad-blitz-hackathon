import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import type { PublicClient } from "viem";

export const DEPLOY_FILE = "deployments/monadTestnet.json";

export type Deployment = {
  chainId: number;
  deployer: string;
  batchBlocks: number;
  base: string;
  quote: string;
  auction: string;
  amm: string;
  deployBlock: number;
  measuredBlockTimeMs?: number;
};

export function loadDeployment(): Deployment {
  if (!existsSync(DEPLOY_FILE)) throw new Error(`${DEPLOY_FILE} yok, önce deploy.ts çalıştır`);
  return JSON.parse(readFileSync(DEPLOY_FILE, "utf8"));
}

export function saveDeployment(d: Deployment) {
  mkdirSync("deployments", { recursive: true });
  writeFileSync(DEPLOY_FILE, JSON.stringify(d, null, 2));
}

/** Pitch'teki sayı: N saniyede kaç blok üretildi. */
export async function measureBlockTime(client: PublicClient, seconds = 10) {
  const b0 = await client.getBlock();
  await new Promise((r) => setTimeout(r, seconds * 1000));
  const b1 = await client.getBlock();
  const blocks = Number(b1.number - b0.number);
  const ms = blocks > 0 ? (seconds * 1000) / blocks : NaN;
  console.log(
    `⏱  Blok süresi ölçümü: ${seconds} sn'de ${blocks} blok → ~${ms.toFixed(0)} ms/blok (#${b0.number} → #${b1.number})`,
  );
  return ms;
}

export const fmt = (x: bigint, d = 4) => (Number(x) / 1e18).toFixed(d);
export function isqrt(n: bigint) {
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}
export const sleep =(ms: number) => new Promise((r) => setTimeout(r, ms));
