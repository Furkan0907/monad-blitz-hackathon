// Plain-viem clients for the demo scripts (multiple local test accounts, eth_sendRawTransactionSync).
import "dotenv/config";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import {
  createPublicClient,
  createWalletClient,
  http,
  encodeFunctionData,
  keccak256,
  type Abi,
  type Hex,
  type Address,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { monadTestnet } from "viem/chains";
import { sendRawTransactionSync } from "viem/actions";

export const RPC = process.env.MONAD_RPC_URL || "https://testnet-rpc.monad.xyz";
export const EXPLORER = "https://testnet.monadscan.com";
export const chain = monadTestnet;
// RPC limit is 20 rps → space every request (all clients share this queue).
const MIN_GAP_MS = Number(process.env.RPC_GAP_MS ?? 90);
let lastSlot = 0;
const throttledFetch: typeof fetch = async (input, init) => {
  const now = Date.now();
  const slot = Math.max(now, lastSlot + MIN_GAP_MS);
  lastSlot = slot;
  if (slot > now) await new Promise((r) => setTimeout(r, slot - now));
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(input, init);
    if (res.status !== 429 || attempt >= 8) return res;
    await new Promise((r) => setTimeout(r, 300 + attempt * 300));
  }
};
const transport = http(RPC, { timeout: 30_000, retryCount: 4, retryDelay: 400, fetchFn: throttledFetch });
export const pc = createPublicClient({ chain, transport, pollingInterval: 250 });

export const abiOf = (name: string): Abi =>
  JSON.parse(readFileSync(`artifacts/contracts/${name}.sol/${name}.json`, "utf8")).abi;
export const ABI = {
  token: abiOf("MockToken"),
  auction: abiOf("BatchAuction"),
  amm: abiOf("NaiveAMM"),
};

let fees: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } | undefined;
async function getFees() {
  if (!fees) {
    const f = await pc.estimateFeesPerGas();
    fees = { maxFeePerGas: f.maxFeePerGas!, maxPriorityFeePerGas: f.maxPriorityFeePerGas! };
  }
  return fees;
}

let syncSupported: boolean | undefined;
export const syncStatus = () => syncSupported;

export type Sent = { hash: Hex; ms: number; sync: boolean; receipt: TransactionReceipt };

export class Actor {
  readonly account;
  readonly wallet;
  private nonce?: number;
  constructor(readonly name: string, pk: Hex) {
    this.account = privateKeyToAccount(pk);
    this.wallet = createWalletClient({ account: this.account, chain, transport });
  }
  get address(): Address {
    return this.account.address;
  }
  /** pre-fetch nonce + fees so the first order of a batch is a single send */
  async warm() {
    if (this.nonce === undefined)
      this.nonce = await pc.getTransactionCount({ address: this.address, blockTag: "pending" });
    await getFees();
  }
  private async nextNonce() {
    if (this.nonce === undefined)
      this.nonce = await pc.getTransactionCount({ address: this.address, blockTag: "pending" });
    return this.nonce++;
  }

  async send(to: Address, data: Hex = "0x", value = 0n, label = ""): Promise<Sent> {
    const est = await pc.estimateGas({ account: this.account, to, data, value });
    const gas = (est * 115n) / 100n; // Monad charges the full gas limit → small buffer
    const nonce = await this.nextNonce();
    try {
      return await this.sendSigned(to, data, value, gas, nonce, label);
    } catch (e) {
      this.nonce = undefined; // resync nonce from chain after any failure
      throw e;
    }
  }

  private async sendSigned(to: Address, data: Hex, value: bigint, gas: bigint, nonce: number, label: string): Promise<Sent> {
    const f = await getFees();
    const serializedTransaction = await this.wallet.signTransaction({
      to, data, value, gas, nonce, ...f, chain,
    } as any);
    const hash = keccak256(serializedTransaction);
    const t0 = performance.now();
    let receipt: TransactionReceipt | undefined;
    let sync = false;
    if (syncSupported !== false) {
      try {
        receipt = (await sendRawTransactionSync(pc as any, { serializedTransaction })) as TransactionReceipt;
        sync = true;
        syncSupported = true;
      } catch (e: any) {
        const msg = String(e?.details ?? e?.shortMessage ?? e?.message ?? e);
        if (/method|not (found|supported|available)|-32601|unsupported/i.test(msg)) syncSupported = false;
        if (!/already known|nonce too low/i.test(msg)) {
          try {
            await pc.sendRawTransaction({ serializedTransaction });
          } catch (e2: any) {
            const m2 = String(e2?.details ?? e2?.message ?? e2);
            if (!/already known|nonce too low|already imported/i.test(m2)) throw e2;
          }
        }
      }
    } else {
      await pc.sendRawTransaction({ serializedTransaction });
    }
    if (!receipt) receipt = await pc.waitForTransactionReceipt({ hash, pollingInterval: 200 });
    const ms = Math.round(performance.now() - t0);
    if (receipt.status !== "success") throw new Error(`${this.name} ${label} reverted: ${hash}`);
    if (label)
      console.log(
        `  ✓ ${this.name.padEnd(9)} ${label.padEnd(28)} blok #${receipt.blockNumber}  makbuz ${String(ms).padStart(5)} ms ${sync ? "(sync)" : "(poll)"}  ${EXPLORER}/tx/${hash}`,
      );
    return { hash, ms, sync, receipt };
  }

  write(to: Address, abi: Abi, functionName: string, args: readonly unknown[], label = "") {
    return this.send(to, encodeFunctionData({ abi, functionName, args } as any), 0n, label);
  }
}

export const read = <T = any>(address: Address, abi: Abi, functionName: string, args: readonly unknown[] = []) =>
  pc.readContract({ address, abi, functionName, args } as any) as Promise<T>;

// ───────── local test accounts (gitignored file, never printed) ─────────
const ACC_FILE = ".accounts.local.json";
export type Accounts = { bot: Hex; victim: Hex; maker: Hex; traders: Hex[] };

export function loadAccounts(create = false): Accounts {
  if (existsSync(ACC_FILE)) return JSON.parse(readFileSync(ACC_FILE, "utf8"));
  if (!create) throw new Error("Önce fund-accounts.ts çalıştır");
  const acc: Accounts = {
    bot: generatePrivateKey(),
    victim: generatePrivateKey(),
    maker: generatePrivateKey(),
    traders: Array.from({ length: 8 }, () => generatePrivateKey()),
  };
  writeFileSync(ACC_FILE, JSON.stringify(acc, null, 2));
  return acc;
}

export function deployerActor() {
  const pk = process.env.PRIVATE_KEY as Hex | undefined;
  if (!pk) throw new Error("PRIVATE_KEY .env'de yok");
  return new Actor("deployer", pk);
}

/** run fn over items with at most n in flight */
export async function pool<T, R>(items: T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

/** retry transient RPC failures (lagging node, rate limit); reverts surface after the last try */
export async function retry<T>(fn: () => Promise<T>, tries = 4, delayMs = 700): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries - 1) throw e;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}
