import { useEffect, useRef, useState } from "react";
import { ABI, D, EXPLORER, LAST_AMM, LAST_BATCH, NUM_TICKS, clearing, fmtUsd, pc, priceOfTick, toNum } from "./chain";
import OrderPanel from "./OrderPanel";

type Settled = { batch: number; tick: number; price: number; volume: number; demand: number; supply: number; live: boolean };
type Live = {
  block: number;
  batch: number;
  buys: number[];
  sells: number[];
  ammPrice: number;
};

const BB = D.batchBlocks;
const short = (h: string) => `${h.slice(0, 8)}…${h.slice(-6)}`;

function useLive() {
  const [live, setLive] = useState<Live | null>(null);
  const [settled, setSettled] = useState<Settled | null>(
    LAST_BATCH
      ? { batch: LAST_BATCH.batch, tick: Math.round((Number(LAST_BATCH.clearingPrice) - 0.9) * 100), price: Number(LAST_BATCH.clearingPrice), volume: Number(LAST_BATCH.volume), demand: 0, supply: 0, live: false }
      : null,
  );
  const [err, setErr] = useState<string | null>(null);
  const [blockMs, setBlockMs] = useState<number | null>(D.measuredBlockTimeMs ?? null);
  const busy = useRef(false);
  const firstSeen = useRef<{ block: number; t: number } | null>(null);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        const block = Number(await pc.getBlockNumber());
        const batch = Math.floor(block / BB);
        const prev = [1, 2, 3].map((k) => BigInt(batch - k));
        const res = await pc.multicall({
          allowFailure: false,
          contracts: [
            { address: D.auction, abi: ABI.auction, functionName: "getDepth", args: [BigInt(batch)] },
            { address: D.amm, abi: ABI.amm, functionName: "getPrice" },
            ...prev.map((b) => ({ address: D.auction, abi: ABI.auction, functionName: "results", args: [b] })),
          ] as any,
        });
        if (!alive) return;
        const [depth, ammPrice, ...results] = res as unknown as [[bigint[], bigint[]], bigint, ...[boolean, number, bigint, bigint, bigint][]];
        setLive({
          block,
          batch,
          buys: depth[0].map(toNum),
          sells: depth[1].map(toNum),
          ammPrice: toNum(ammPrice),
        });
        // newest settled batch that actually traded
        for (let i = 0; i < results.length; i++) {
          const [ok, t, vol, dem, sup] = results[i];
          if (ok && vol > 0n) {
            const b = batch - 1 - i;
            setSettled((s) => (s && s.batch >= b ? s : { batch: b, tick: t, price: priceOfTick(t), volume: toNum(vol), demand: toNum(dem), supply: toNum(sup), live: true }));
            break;
          }
        }
        // live block-time estimate from what this page observed
        const now = performance.now();
        if (!firstSeen.current) firstSeen.current = { block, t: now };
        else if (block - firstSeen.current.block > 30) setBlockMs((now - firstSeen.current.t) / (block - firstSeen.current.block));
        setErr(null);
      } catch (e: any) {
        setErr(e?.shortMessage ?? String(e));
      } finally {
        busy.current = false;
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);
  return { live, settled, err, blockMs };
}

function DepthChart({ buys, sells, clearTick }: { buys: number[]; sells: number[]; clearTick: number }) {
  const max = Math.max(1, ...buys, ...sells);
  return (
    <div className="depth">
      {Array.from({ length: NUM_TICKS }, (_, i) => (
        <div key={i} className={`row ${i === clearTick ? "clear" : ""}`}>
          <div className="bar-l">
            <div className="bar buy" style={{ width: `${(buys[i] / max) * 100}%` }} />
            {buys[i] > 0 && <span className="qty">{buys[i].toFixed(0)}</span>}
          </div>
          <div className="px mono">{priceOfTick(i).toFixed(2)}</div>
          <div className="bar-r">
            <div className="bar sell" style={{ width: `${(sells[i] / max) * 100}%` }} />
            {sells[i] > 0 && <span className="qty">{sells[i].toFixed(0)}</span>}
          </div>
        </div>
      )).reverse()}
    </div>
  );
}

export default function App() {
  const { live, settled, err, blockMs } = useLive();
  const batchEnd = live ? (live.batch + 1) * BB : 0;
  const left = live ? batchEnd - live.block : 0;
  const secs = blockMs ? (left * blockMs) / 1000 : null;
  const ind = live ? clearing(live.buys, live.sells) : null;
  const totalBuy = live ? live.buys.reduce((a, b) => a + b, 0) : 0;
  const totalSell = live ? live.sells.reduce((a, b) => a + b, 0) : 0;

  return (
    <div className="page">
      <header className="top">
        <div className="brand">
          <span className="logo">◆</span> Sandviç Kalkanı
          <span className="tag">zincir üstü toplu açık artırma</span>
        </div>
        <div className="stats mono">
          <span className="pill">Monad Testnet · 10143</span>
          <span>blok <b>#{live?.block ?? "…"}</b></span>
          <span>tur <b>#{live?.batch ?? "…"}</b></span>
          <span>
            kapanışa <b>{left}</b> blok{secs !== null ? ` ≈ ${secs.toFixed(1)} sn` : ""}
          </span>
          {blockMs && <span>~{blockMs.toFixed(0)} ms/blok</span>}
          {err && <span className="bad">RPC: {err.slice(0, 40)}</span>}
        </div>
      </header>

      <p className="lead">
        Normal bir AMM'de bot, kurbanın takasının önüne ve arkasına girip kâr eder. Sandviç Kalkanı bir turdaki ({BB} blok) tüm emirleri
        <b> tek ve aynı fiyattan</b> eşleştirir; eşleştirme tamamen zincirde, aracısız yapılır. Sıra avantajı yok → sandviç kârı yok.
      </p>

      <section className="grid3">
        <div className="card red">
          <h2>Normal AMM (x·y=k)</h2>
          <div className="sub">sahnelenmiş sandviç · gerçek testnet işlemleri</div>
          {LAST_AMM ? (
            <>
              <ol className="steps mono">
                <li>Bot ön-alım (500 tUSD)</li>
                <li>Kurban alım ({Number(LAST_AMM.victimIn).toFixed(0)} tUSD, %2 slippage)</li>
                <li>Bot arka-satım</li>
              </ol>
              <div className="kpis">
                <div>
                  <div className="k">kurban kaybı</div>
                  <div className="v bad">{fmtUsd(Number(LAST_AMM.victimLossUsd))}</div>
                </div>
                <div>
                  <div className="k">bot kârı</div>
                  <div className="v bad">{fmtUsd(Number(LAST_AMM.botProfitUsd))}</div>
                </div>
              </div>
              <div className="fine">
                Kurban {Number(LAST_AMM.expectedBase).toFixed(2)} tMON beklerken {Number(LAST_AMM.victimGot).toFixed(2)} tMON aldı.
              </div>
              <ul className="txs mono">
                {LAST_AMM.txs.map((t, i) => (
                  <li key={t.hash}>
                    {i + 1}) <a href={t.url} target="_blank" rel="noreferrer">{short(t.hash)}</a> · blok {t.block} · makbuz {t.ms} ms
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <div className="fine">Henüz çalıştırılmadı: npx hardhat run scripts/sandwich-amm.ts</div>
          )}
          <div className="fine">Canlı AMM fiyatı: <span className="mono">{live ? fmtUsd(live.ammPrice, 4) : "…"}</span></div>
        </div>

        <div className="card">
          <h2>Bu tur — canlı defter</h2>
          <div className="sub">
            tur #{live?.batch ?? "…"} · alım {totalBuy.toFixed(0)} / satım {totalSell.toFixed(0)} tMON
            {ind && ind.tick >= 0 ? (
              <> · gösterge fiyat <b className="mono">{fmtUsd(priceOfTick(ind.tick))}</b></>
            ) : (
              <> · henüz kesişme yok</>
            )}
          </div>
          {live && <DepthChart buys={live.buys} sells={live.sells} clearTick={ind?.tick ?? -1} />}
          <div className="legend">
            <span><i className="sw buy" /> alım (limit ≥ fiyat)</span>
            <span><i className="sw sell" /> satım (limit ≤ fiyat)</span>
            <span><i className="sw line" /> temizlenecek tek fiyat</span>
          </div>
        </div>

        <div className="card green">
          <h2>Sandviç Kalkanı</h2>
          <div className="sub">aynı niyetler tek turda · herkes aynı fiyat</div>
          {settled ? (
            <>
              <div className="kpis">
                <div>
                  <div className="k">tur #{settled.batch} fiyatı</div>
                  <div className="v good">{fmtUsd(settled.price)}</div>
                </div>
                <div>
                  <div className="k">hacim</div>
                  <div className="v">{settled.volume.toFixed(0)} <small>tMON</small></div>
                </div>
              </div>
              {LAST_BATCH && (
                <>
                  <div className="kpis">
                    <div>
                      <div className="k">kurban (demo turu #{LAST_BATCH.batch})</div>
                      <div className="v good">{Number(LAST_BATCH.victimGot).toFixed(0)} <small>tMON @ {fmtUsd(Number(LAST_BATCH.clearingPrice))}</small></div>
                    </div>
                    <div>
                      <div className="k">bot kârı</div>
                      <div className="v good">{fmtUsd(Number(LAST_BATCH.botPnlUsd))}</div>
                    </div>
                  </div>
                  <div className="fine">settle gas: {LAST_BATCH.settleGas.toLocaleString("tr-TR")} · 21 fiyat basamağı tek işlemde</div>
                  <ul className="txs mono">
                    {LAST_BATCH.txs.map((t) => (
                      <li key={t.hash}>
                        <a href={t.url} target="_blank" rel="noreferrer">{short(t.hash)}</a> · blok {t.block} · {t.ms} ms
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {settled.live && <div className="fine">Son eşleşen tur zincirden canlı okundu.</div>}
            </>
          ) : (
            <div className="fine">Henüz eşleşen tur yok.</div>
          )}
        </div>
      </section>

      <OrderPanel batch={live?.batch ?? null} block={live?.block ?? null} />

      <footer className="foot mono">
        <a href={`${EXPLORER}/address/${D.auction}`} target="_blank" rel="noreferrer">BatchAuction {short(D.auction)}</a>
        <a href={`${EXPLORER}/address/${D.amm}`} target="_blank" rel="noreferrer">NaiveAMM {short(D.amm)}</a>
        <a href={`${EXPLORER}/address/${D.base}`} target="_blank" rel="noreferrer">tMON {short(D.base)}</a>
        <a href={`${EXPLORER}/address/${D.quote}`} target="_blank" rel="noreferrer">tUSD {short(D.quote)}</a>
      </footer>
    </div>
  );
}
