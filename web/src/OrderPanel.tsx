import { useCallback, useEffect, useState } from "react";
import { createWalletClient, custom, maxUint256, parseEther, type Address, type Hex } from "viem";
import { ABI, D, EXPLORER, NUM_TICKS, chain, pc, priceOfTick, toNum } from "./chain";

type MyOrder = { batch: number; isBuy: boolean; tick: number; amount: number; claimed: boolean };
type Bals = { wBase: number; wQuote: number; iBase: number; iQuote: number };

const eth = () => (window as any).ethereum;

export default function OrderPanel({ batch, block }: { batch: number | null; block: number | null }) {
  const [me, setMe] = useState<Address | null>(null);
  const [bals, setBals] = useState<Bals | null>(null);
  const [isBuy, setIsBuy] = useState(true);
  const [tick, setTick] = useState(11);
  const [amount, setAmount] = useState("100");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; hash?: string; bad?: boolean } | null>(null);
  const [orders, setOrders] = useState<MyOrder[]>([]);

  const wallet = useCallback(() => createWalletClient({ chain, transport: custom(eth()) }), []);

  const refresh = useCallback(async (a: Address | null = me) => {
    if (!a) return;
    const r = (await pc.multicall({
      allowFailure: false,
      contracts: [
        { address: D.base, abi: ABI.token, functionName: "balanceOf", args: [a] },
        { address: D.quote, abi: ABI.token, functionName: "balanceOf", args: [a] },
        { address: D.auction, abi: ABI.auction, functionName: "baseBal", args: [a] },
        { address: D.auction, abi: ABI.auction, functionName: "quoteBal", args: [a] },
      ],
    })) as bigint[];
    setBals({ wBase: toNum(r[0]), wQuote: toNum(r[1]), iBase: toNum(r[2]), iQuote: toNum(r[3]) });
  }, [me]);

  useEffect(() => {
    if (me) refresh(me);
  }, [me, refresh]);

  async function connect() {
    if (!eth()) return setMsg({ text: "MetaMask bulunamadı", bad: true });
    const w = wallet();
    const [a] = await w.requestAddresses();
    try {
      await w.switchChain({ id: chain.id });
    } catch {
      await w.addChain({ chain });
    }
    setMe(a);
  }

  async function send(label: string, address: Address, abi: any, functionName: string, args: unknown[]) {
    setBusy(label);
    const w = wallet();
    const hash: Hex = await w.writeContract({ account: me!, address, abi, functionName, args } as any);
    setMsg({ text: `${label} gönderildi…`, hash });
    const rc = await pc.waitForTransactionReceipt({ hash, pollingInterval: 300 });
    if (rc.status !== "success") throw new Error(`${label} başarısız`);
    setMsg({ text: `${label} ✓ (blok ${rc.blockNumber})`, hash });
    return rc;
  }

  async function run(fn: () => Promise<void>) {
    try {
      await fn();
    } catch (e: any) {
      setMsg({ text: e?.shortMessage ?? e?.message ?? String(e), bad: true });
    } finally {
      setBusy(null);
      refresh();
    }
  }

  const faucet = () =>
    run(async () => {
      await send("tMON mint", D.base, ABI.token, "mint", [me, parseEther("1000")]);
      await send("tUSD mint", D.quote, ABI.token, "mint", [me, parseEther("1000")]);
    });

  const place = () =>
    run(async () => {
      const amt = parseEther(amount);
      const px = parseEther(priceOfTick(tick).toFixed(2));
      const need = isBuy ? (amt * px + 10n ** 18n - 1n) / 10n ** 18n : amt;
      const token = isBuy ? D.quote : D.base;
      const have = (await pc.readContract({ address: D.auction, abi: ABI.auction, functionName: isBuy ? "quoteBal" : "baseBal", args: [me!] })) as bigint;
      if (have < need) {
        const diff = need - have;
        const allow = (await pc.readContract({ address: token, abi: ABI.token, functionName: "allowance", args: [me!, D.auction] })) as bigint;
        if (allow < diff) await send("approve", token, ABI.token, "approve", [D.auction, maxUint256]);
        await send("deposit", D.auction, ABI.auction, "deposit", isBuy ? [0n, diff] : [diff, 0n]);
      }
      const rc = await send("emir", D.auction, ABI.auction, "placeOrder", [isBuy, tick, amt]);
      const b = Math.floor(Number(rc.blockNumber) / D.batchBlocks);
      setOrders((o) => [{ batch: b, isBuy, tick, amount: Number(amount), claimed: false }, ...o]);
    });

  const claim = (o: MyOrder) =>
    run(async () => {
      await send(`claim #${o.batch}`, D.auction, ABI.auction, "claim", [BigInt(o.batch), o.isBuy]);
      setOrders((list) => list.map((x) => (x === o ? { ...x, claimed: true } : x)));
    });

  const withdrawAll = () =>
    run(async () => {
      if (!bals) return;
      const b = (await pc.readContract({ address: D.auction, abi: ABI.auction, functionName: "baseBal", args: [me!] })) as bigint;
      const q = (await pc.readContract({ address: D.auction, abi: ABI.auction, functionName: "quoteBal", args: [me!] })) as bigint;
      await send("withdraw", D.auction, ABI.auction, "withdraw", [b, q]);
    });

  return (
    <section className="card order">
      <div className="order-head">
        <h2>Kendin dene</h2>
        {me ? (
          <span className="mono fine">{me.slice(0, 6)}…{me.slice(-4)}</span>
        ) : (
          <button onClick={connect}>Cüzdan bağla</button>
        )}
      </div>
      {me && (
        <div className="order-body">
          <div className="col">
            <div className="seg">
              <button className={isBuy ? "on buy" : ""} onClick={() => setIsBuy(true)}>Al</button>
              <button className={!isBuy ? "on sell" : ""} onClick={() => setIsBuy(false)}>Sat</button>
            </div>
            <label>
              Limit fiyat
              <select value={tick} onChange={(e) => setTick(Number(e.target.value))}>
                {Array.from({ length: NUM_TICKS }, (_, i) => (
                  <option key={i} value={i}>${priceOfTick(i).toFixed(2)}</option>
                ))}
              </select>
            </label>
            <label>
              Miktar (tMON)
              <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
            </label>
            <button className="primary" disabled={!!busy || batch === null} onClick={place}>
              {busy ?? `Tur #${batch ?? "…"}'a emir ver`}
            </button>
          </div>
          <div className="col">
            <div className="fine">Cüzdan: <span className="mono">{bals ? `${bals.wBase.toFixed(2)} tMON · ${bals.wQuote.toFixed(2)} tUSD` : "…"}</span></div>
            <div className="fine">Kalkan bakiyesi: <span className="mono">{bals ? `${bals.iBase.toFixed(2)} tMON · ${bals.iQuote.toFixed(2)} tUSD` : "…"}</span></div>
            <div className="row-btns">
              <button disabled={!!busy} onClick={faucet}>Test token al</button>
              <button disabled={!!busy} onClick={withdrawAll}>Bakiyeyi çek</button>
            </div>
            <ul className="mine mono">
              {orders.map((o, i) => {
                const over = batch !== null && o.batch < batch;
                return (
                  <li key={i}>
                    #{o.batch} {o.isBuy ? "AL" : "SAT"} {o.amount} @ ${priceOfTick(o.tick).toFixed(2)}{" "}
                    {o.claimed ? "✓" : over ? (
                      <button disabled={!!busy} onClick={() => claim(o)}>Settle &amp; Claim</button>
                    ) : (
                      <span className="fine">tur açık{block !== null ? ` (${(o.batch + 1) * D.batchBlocks - block} blok)` : ""}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
      {msg && (
        <div className={`fine ${msg.bad ? "bad" : ""}`}>
          {msg.text}{" "}
          {msg.hash && (
            <a href={`${EXPLORER}/tx/${msg.hash}`} target="_blank" rel="noreferrer">explorer ↗</a>
          )}
        </div>
      )}
      {!me && <div className="fine">MetaMask ile Monad Testnet'e bağlan, test token al, bir tura emir ver; tur kapanınca Settle &amp; Claim.</div>}
    </section>
  );
}
