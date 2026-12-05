import { useEffect, useRef, useState } from "react";
import { ABI, D, LAST_AMM, LAST_BATCH, NUM_TICKS, clearing, fmtUsd, pc, priceOfTick, toNum } from "./chain";
import OrderPanel from "./OrderPanel";

const BB = D.batchBlocks;
const VISION = "https://testnet.monadvision.com";
const short = (h: string) => `${h.slice(0, 8)}…${h.slice(-6)}`;

type Step = { who: string; label: string; hash: string; url: string; block: number; ms: number; sync: boolean };
type AmmRes = { steps: Step[]; victimIn: number; botIn: number; botCapped: boolean; slipPct: number; expectedBase: number; victimGot: number; avgNoAttack: number; avgWithAttack: number; victimLossUsd: number; botProfitUsd: number };
type PlaceRes = { batch: number; endBlock: number; sameBatch: boolean; steps: Step[] };
type FinishRes = { batch: number; price: number; volume: number; victimGot: number | null; victimPaid: number | null; botPnlUsd: number; steps: Step[] };
type Live = { block: number; batch: number; buys: number[]; sells: number[]; ammPrice: number };

async function api<T>(q: string): Promise<T> {
  const r = await fetch(`/api/demo?${q}`);
  const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok || j.error) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j as T;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ───────── live chain data (block, batch, depth) ─────────
function useLive() {
  const [live, setLive] = useState<Live | null>(null);
  const [blockMs, setBlockMs] = useState<number | null>(D.measuredBlockTimeMs ?? null);
  const busy = useRef(false);
  const first = useRef<{ block: number; t: number } | null>(null);
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        const block = Number(await pc.getBlockNumber());
        const batch = Math.floor(block / BB);
        const [depth, ammPrice] = (await pc.multicall({
          allowFailure: false,
          contracts: [
            { address: D.auction, abi: ABI.auction, functionName: "getDepth", args: [BigInt(batch)] },
            { address: D.amm, abi: ABI.amm, functionName: "getPrice" },
          ] as any,
        })) as unknown as [[bigint[], bigint[]], bigint];
        if (!alive) return;
        setLive({ block, batch, buys: depth[0].map(toNum), sells: depth[1].map(toNum), ammPrice: toNum(ammPrice) });
        const now = performance.now();
        if (!first.current) first.current = { block, t: now };
        else if (block - first.current.block > 30) setBlockMs((now - first.current.t) / (block - first.current.block));
      } catch {
        /* transient RPC errors: next tick retries */
      } finally {
        busy.current = false;
      }
    };
    tick();
    const id = setInterval(tick, 1500);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);
  return { live, blockMs };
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

function TxList({ steps }: { steps: Step[] }) {
  return (
    <ol className="timeline">
      {steps.map((s) => (
        <li key={s.hash} className="appear">
          <div className="tl-label">{s.label}</div>
          <div className="tl-meta mono">
            <a href={s.url} target="_blank" rel="noreferrer">{short(s.hash)} ↗</a> · blok {s.block} · makbuz {s.ms} ms{s.sync ? " (sync)" : ""}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Slider({ label, value, min, max, step, fmt, onChange, disabled }: { label: string; value: number; min: number; max: number; step: number; fmt: (v: number) => string; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <label className="slider">
      <span>{label} <b className="mono">{fmt(value)}</b></span>
      <input type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

// ───────── story visuals ─────────
function SequenceViz({ active, res }: { active: number; res: AmmRes | null }) {
  const fair = res?.avgNoAttack ?? 1.01;
  const paid = res?.avgWithAttack ?? 1.0201;
  const cards = [
    { icon: "🤖", who: "Bot", act: "önden ALIR", note: "fiyatı yukarı iter", cls: "bot" },
    { icon: "🙂", who: "Kurban", act: "ALIR", note: "şişmiş fiyattan öder", cls: "victim" },
    { icon: "🤖", who: "Bot", act: "arkadan SATAR", note: "farkı cebe koyar", cls: "bot" },
  ];
  const lo = 1.0;
  const hi = 1.03;
  const w = (x: number) => `${Math.max(4, ((x - lo) / (hi - lo)) * 100)}%`;
  return (
    <div className={`viz ${res ? "" : "dim"}`}>
      <div className="viz-title">Normal AMM'de işlemler <b>sırayla</b> yürür → sırayı kim tutarsa kazanır</div>
      <div className="seq">
        {cards.map((c, i) => (
          <div key={i} className="seq-item">
            <div className={`seq-card ${c.cls} ${active > i ? "lit" : ""}`}>
              <div className="seq-n">{i + 1}. sıra</div>
              <div className="seq-icon">{c.icon}</div>
              <div className="seq-who">{c.who} <b>{c.act}</b></div>
              <div className="seq-note">{c.note}</div>
            </div>
            {i < cards.length - 1 && <div className="seq-arrow">→</div>}
          </div>
        ))}
      </div>
      <div className="gap">
        <div className="gap-row">
          <span>Adil fiyat (saldırı olmasa)</span>
          <div className="gap-track"><div className="gap-bar fair" style={{ width: w(fair) }} /></div>
          <b className="mono">{fmtUsd(fair, 4)}</b>
        </div>
        <div className="gap-row">
          <span>Kurbanın ödediği</span>
          <div className="gap-track"><div className="gap-bar paid" style={{ width: w(paid) }} /></div>
          <b className="mono bad">{fmtUsd(paid, 4)}</b>
        </div>
        <div className="gap-foot bad">Aradaki fark → {res ? `−${fmtUsd(res.victimLossUsd)}` : "≈ −$9.88"} kurbandan, botun cebine</div>
      </div>
    </div>
  );
}

function BasketViz({ placed, res, victimAmt, victimLim }: { placed: PlaceRes | null; res: FinishRes | null; victimAmt: number; victimLim: number }) {
  const chips = [
    { t: "🤖 Bot AL 500", cls: "buy" },
    { t: `🙂 Kurban AL ${victimAmt} ≤${fmtUsd(victimLim)}`, cls: "buy" },
    { t: "🏦 Maker SAT 3000", cls: "sell" },
    { t: "🤖 Bot SAT 500", cls: "sell" },
  ];
  const sameBlock = placed && placed.steps.every((s) => s.block === placed.steps[0].block) ? placed.steps[0].block : null;
  return (
    <div className={`viz ${placed ? "" : "dim"}`}>
      <div className="viz-title">Kalkan'da <b>sıra yok</b>: tur boyunca gelen emirler aynı sepette toplanır</div>
      <div className="basket-row">
        <div className={`basket ${placed ? "lit" : ""}`}>
          <div className="basket-label">
            Tur {placed ? `#${placed.batch}` : ""} sepeti{sameBlock ? ` · hepsi blok #${sameBlock}` : ""}
          </div>
          <div className="chips">
            {chips.map((c, i) => (
              <span key={i} className={`chip ${c.cls} ${placed ? "in" : ""}`} style={{ animationDelay: `${i * 120}ms` }}>{c.t}</span>
            ))}
          </div>
        </div>
        <div className="seq-arrow big">→</div>
        <div className={`stamp ${res ? "lit" : ""}`}>
          <div className="stamp-k">tek fiyat</div>
          <div className="stamp-v mono">{res ? fmtUsd(res.price) : "$?.??"}</div>
          <div className="stamp-k">herkes için</div>
        </div>
      </div>
      <div className="basket-foot">
        {res ? (
          <>Kurban da bot da <b className="good">{fmtUsd(res.price)}</b>'dan işlem gördü → botun öne geçmesinin <b className="good">hiçbir faydası yok</b> (kâr {fmtUsd(res.botPnlUsd)}).</>
        ) : (
          <>Tur kapanınca kontrat tüm emirlere bakar ve <b>tek bir fiyat</b> seçer. Önce gelen, sonra gelen fark etmez.</>
        )}
      </div>
    </div>
  );
}

// ───────── mode OFF: plain AMM ─────────
function AmmStage({ onResult }: { onResult: (r: AmmRes) => void }) {
  const [state, setState] = useState<"idle" | "running" | "done" | "error">("idle");
  const [shown, setShown] = useState<Step[]>([]);
  const [res, setRes] = useState<AmmRes | null>(null);
  const [err, setErr] = useState("");
  const [vIn, setVIn] = useState(1000);
  const [bIn, setBIn] = useState(500);
  const [slip, setSlip] = useState(2);

  async function run() {
    setState("running");
    setShown([]);
    setRes(null);
    try {
      const r = await api<AmmRes>(`action=amm&victim=${vIn}&bot=${bIn}&slip=${slip}`);
      for (const s of r.steps) {
        setShown((x) => [...x, s]);
        await wait(700);
      }
      setRes(r);
      onResult(r);
      setState("done");
    } catch (e: any) {
      setErr(e.message);
      setState("error");
    }
  }

  return (
    <div className="stage red">
      <div className="stage-text">
        <h2>Kalkan KAPALI · normal AMM</h2>
        <p>
          İşlemler <b>sırayla</b> yürür. Bot, kurbanın {vIn} USD'lik alımını görür, <b>önüne</b> bir alım, <b>arkasına</b> bir satım koyar.
          Kurban şişirilmiş fiyattan alır, fark botun cebine gider.
        </p>
        <div className="sliders">
          <div className="sliders-title">Senaryoyu sen kur</div>
          <Slider label="Kurbanın takası" value={vIn} min={100} max={5000} step={100} fmt={(v) => `${v} USD`} onChange={setVIn} disabled={state === "running"} />
          <Slider label="Kurbanın slippage toleransı (fiyat kayması payı)" value={slip} min={0.5} max={5} step={0.5} fmt={(v) => `%${v}`} onChange={setSlip} disabled={state === "running"} />
          <div className="fine slip-help">
            Kurban "beklediğimden en fazla %{slip} az alırım, daha azıysa işlemi iptal et" der: ≈{((100000 * vIn) / (100000 + vIn)).toFixed(0)} tMON bekliyor, en az ≈{(((100000 * vIn) / (100000 + vIn)) * (1 - slip / 100)).toFixed(0)} tMON'a razı. Bot fiyatı tam bu sınıra kadar iter → tolerans arttıkça kayıp artar.
          </div>
          <Slider label="Botun saldırı büyüklüğü" value={bIn} min={0} max={2000} step={100} fmt={(v) => (v === 0 ? "saldırı yok" : `${v} USD`)} onChange={setBIn} disabled={state === "running"} />
        </div>
        <button className="run red" disabled={state === "running"} onClick={run}>
          {state === "running" ? "Testnet'te işlemler gönderiliyor…" : "▶ Sandviç saldırısını çalıştır"}
        </button>
        <div className="fine">3 gerçek Monad testnet işlemi · ~2–5 sn</div>
        {state === "error" && <div className="fine bad">Hata: {err}</div>}
      </div>
      <div className="stage-out">
        {state === "running" && shown.length === 0 && <div className="placeholder pulse">İşlemler zincire gidiyor…</div>}
        <SequenceViz active={shown.length} res={res} />
        <TxList steps={shown} />
        {res && (
          <div className="result appear">
            <div className="kpis">
              <div>
                <div className="k">kurbanın kaybı</div>
                <div className="v bad">−{fmtUsd(res.victimLossUsd)}</div>
              </div>
              <div>
                <div className="k">botun kârı</div>
                <div className="v bad">+{fmtUsd(res.botProfitUsd)}</div>
              </div>
            </div>
            <div className="fine">
              Saldırı olmasa {res.expectedBase.toFixed(2)} tMON alacaktı (ort. {fmtUsd(res.avgNoAttack, 4)}), {res.victimGot.toFixed(2)} tMON aldı
              (ort. {fmtUsd(res.avgWithAttack, 4)}).
            </div>
            {res.botCapped && <div className="fine">Bot, kurbanın %{res.slipPct} slippage sınırını aşmamak için saldırıyı {res.botIn.toFixed(0)} USD'ye küçülttü (gerçek botlar da böyle yapar).</div>}
            {res.botIn === 0 && <div className="fine">Bot saldırmadı → kurban adil fiyattan aldı.</div>}
          </div>
        )}
      </div>
    </div>
  );
}

// ───────── mode ON: Sandviç Kalkanı ─────────
function ShieldStage({ live, blockMs, onResult }: { live: Live | null; blockMs: number | null; onResult: (r: FinishRes) => void }) {
  const [phase, setPhase] = useState<"idle" | "waiting" | "open" | "settling" | "done" | "error">("idle");
  const [placed, setPlaced] = useState<PlaceRes | null>(null);
  const [res, setRes] = useState<FinishRes | null>(null);
  const [err, setErr] = useState("");
  const [vAmt, setVAmt] = useState(1000);
  const [vLim, setVLim] = useState(1.02);
  const [closedBook, setClosedBook] = useState<{ batch: number; buys: number[]; sells: number[] } | null>(null);

  async function loadBook(batch: number) {
    // public RPC may 429 under load: retry so the demo batch's book stays on screen
    for (let i = 0; i < 6; i++) {
      try {
        const [b, s] = (await pc.readContract({ address: D.auction, abi: ABI.auction, functionName: "getDepth", args: [BigInt(batch)] })) as [bigint[], bigint[]];
        setClosedBook({ batch, buys: b.map(toNum), sells: s.map(toNum) });
        return;
      } catch {
        await wait(700 * (i + 1));
      }
    }
  }

  async function run() {
    setClosedBook(null);
    setPhase("waiting");
    setPlaced(null);
    setRes(null);
    try {
      const p = await api<PlaceRes>(`action=place&victim=${vAmt}&limit=${vLim}`);
      setPlaced(p);
      setPhase("open");
      loadBook(p.batch).catch(() => {});
      const f = await api<FinishRes>(`action=finish&batch=${p.batch}`);
      setPhase("settling");
      await loadBook(p.batch).catch(() => {});
      await wait(600);
      setRes(f);
      onResult(f);
      setPhase("done");
    } catch (e: any) {
      setErr(e.message);
      setPhase("error");
    }
  }

  // keep the demo batch's book on screen after it closes
  const book = placed && closedBook && closedBook.batch === placed.batch && live && live.batch !== placed.batch ? closedBook : live;
  const ind = book ? clearing(book.buys, book.sells) : null;
  const left = placed && live ? Math.max(0, placed.endBlock - live.block) : null;
  const steps = [
    { k: "waiting", t: "Yeni turun başlaması bekleniyor" },
    { k: "open", t: "4 emir aynı tura girdi — defter doluyor" },
    { k: "settling", t: "Tur kapandı → settle: tek fiyat zincirde hesaplanıyor" },
    { k: "done", t: "Herkes aynı fiyattan işlem gördü" },
  ];
  const order = ["idle", "waiting", "open", "settling", "done"];
  const cur = order.indexOf(phase);
  const running = phase === "waiting" || phase === "open" || phase === "settling";

  return (
    <div className="stage green">
      <div className="stage-text">
        <h2>Kalkan AÇIK · toplu açık artırma</h2>
        <p>
          Aynı niyetler (bot önden alım + kurban + bot arkadan satım + piyasa yapıcı) <b>aynı tura</b> girer. Tur kapanınca kontrat 21 fiyat
          basamağını tarar ve herkesi <b>tek ve aynı fiyattan</b> eşleştirir. Sıra avantajı yok → sandviç yok.
        </p>
        <div className="sliders">
          <div className="sliders-title">Senaryoyu sen kur</div>
          <Slider label="Kurbanın alımı (1 tMON ≈ 1 USD)" value={vAmt} min={100} max={3000} step={100} fmt={(v) => `${v} USD`} onChange={setVAmt} disabled={running} />
          <Slider label="Kurbanın limit fiyatı (en fazla öder)" value={vLim} min={0.95} max={1.05} step={0.01} fmt={(v) => fmtUsd(v)} onChange={setVLim} disabled={running} />
          <div className="fine">Bot her zaman 500 AL (≤$1.02) + 500 SAT (≥$1.00), piyasa yapıcı 3000 SAT (≥$1.00). Limiti $1.00'ın altına çek: kurbanın emri dolmaz, parası iade edilir.</div>
        </div>
        <button className="run green" disabled={running} onClick={run}>
          {running ? "Çalışıyor…" : "▶ Aynı emirleri Kalkan'a gönder"}
        </button>
        <div className="fine">Bir tur {BB} blok{blockMs ? ` ≈ ${((BB * blockMs) / 1000).toFixed(1)} sn` : ""} · toplam ~10–25 sn</div>
        {phase === "error" && <div className="fine bad">Hata: {err}</div>}
        <ol className="phases">
          {steps.map((s, i) => (
            <li key={s.k} className={phase === "done" || cur > i + 1 ? "ok" : cur === i + 1 ? "now" : ""}>
              {s.t}
              {s.k === "open" && phase === "open" && left !== null && <b className="mono"> · kapanışa {left} blok</b>}
            </li>
          ))}
        </ol>
      </div>
      <div className="stage-out">
        <BasketViz placed={placed} res={res} victimAmt={vAmt} victimLim={vLim} />
        <div className="sub">
          {book && book !== live ? "Demo turunun defteri" : "Canlı defter"} · tur #{book?.batch ?? "…"}
          {ind && ind.tick >= 0 ? <> · temizlenecek fiyat <b className="mono">{fmtUsd(priceOfTick(ind.tick))}</b></> : <> · bu turda henüz emir yok</>}
        </div>
        {book && <DepthChart buys={book.buys} sells={book.sells} clearTick={ind?.tick ?? -1} />}
        <div className="legend">
          <span><i className="sw buy" /> alım emri</span>
          <span><i className="sw sell" /> satım emri</span>
          <span><i className="sw line" /> herkesin işlem göreceği tek fiyat</span>
        </div>
        {placed && !placed.sameBatch && <div className="fine bad">Testnet yavaşladı, emirler iki tura bölündü. Sonuç kurbanın turu için; tekrar çalıştırabilirsin.</div>}
        {placed && placed.steps.every((s) => s.block === placed.steps[0].block) && (
          <div className="fine good">4 emir aynı blokta (#{placed.steps[0].block}) zincire girdi.</div>
        )}
        {placed && <TxList steps={[...placed.steps, ...(res?.steps ?? [])]} />}
        {res && (
          <div className="result appear">
            <div className="kpis">
              <div>
                <div className="k">tur #{res.batch} · tek fiyat</div>
                <div className="v good">{fmtUsd(res.price)}</div>
              </div>
              <div>
                <div className="k">kurbanın kaybı</div>
                <div className="v good">$0.00</div>
              </div>
              <div>
                <div className="k">botun kârı</div>
                <div className="v good">{fmtUsd(res.botPnlUsd)}</div>
              </div>
            </div>
            {res.victimGot === 0 && (
              <div className="fine">Kurbanın limiti temizleme fiyatının altında kaldı → emri dolmadı, parasının tamamı iade edildi (zararına işlem yok).</div>
            )}
            {res.victimGot !== null && res.victimGot > 0 && (
              <div className="fine">
                Kurban {res.victimGot.toFixed(0)} tMON aldı, {res.victimPaid?.toFixed(2)} USD ödedi — bot da dahil herkesle aynı fiyattan.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function App() {
  const { live, blockMs } = useLive();
  const [mode, setMode] = useState<"off" | "on">("off");
  const [ammSize, setAmmSize] = useState(1000);
  const [amm, setAmm] = useState({ loss: LAST_AMM ? Number(LAST_AMM.victimLossUsd) : 9.88, profit: LAST_AMM ? Number(LAST_AMM.botProfitUsd) : 9.97 });
  const [shieldPnl, setShieldPnl] = useState(LAST_BATCH ? Number(LAST_BATCH.botPnlUsd) : 0);
  const [runs, setRuns] = useState(0);
  const left = live ? (live.batch + 1) * BB - live.block : 0;
  const saved = amm.loss;

  return (
    <div className="page">
      <header className="top">
        <div className="brand">
          <span className="logo">◆</span> Sandviç Kalkanı
          <span className="tag">Monad üzerinde zincir üstü toplu açık artırma</span>
        </div>
        <div className="stats mono">
          <span className="pill">Monad Testnet</span>
          <span>blok <b>#{live?.block ?? "…"}</b></span>
          <span>tur <b>#{live?.batch ?? "…"}</b> · kapanışa <b>{left}</b> blok</span>
          {blockMs && <span>~{blockMs.toFixed(0)} ms/blok</span>}
        </div>
      </header>

      <h1 className="hero">
        Botlar takasınızın önüne geçip <span className="bad">cebinizden para alıyor</span>.<br />
        Sandviç Kalkanı'nda <span className="good">sıra avantajı yok</span>.
      </h1>

      <div className="toggle">
        <button className={mode === "off" ? "on red" : ""} onClick={() => setMode("off")}>
          <span className="dot red" /> Kalkan KAPALI <small>normal AMM</small>
        </button>
        <button className={mode === "on" ? "on green" : ""} onClick={() => setMode("on")}>
          <span className="dot green" /> Kalkan AÇIK <small>toplu açık artırma</small>
        </button>
      </div>

      {/* both stages stay mounted so a running demo survives switching modes */}
      <div style={{ display: mode === "off" ? "block" : "none" }}>
        <AmmStage
          onResult={(r) => {
            setAmm({ loss: r.victimLossUsd, profit: r.botProfitUsd });
            setAmmSize(r.victimIn);
            setRuns((n) => n + 1);
          }}
        />
      </div>
      <div style={{ display: mode === "on" ? "block" : "none" }}>
        <ShieldStage
          live={live}
          blockMs={blockMs}
          onResult={(r) => {
            setShieldPnl(r.botPnlUsd);
            setRuns((n) => n + 1);
          }}
        />
      </div>

      <section className="compare">
        <div className="cmp-col red">
          <div className="k">Kalkan KAPALI</div>
          <div className="cmp-row"><span>Kurbanın kaybı</span><b className="bad mono">−{fmtUsd(amm.loss)}</b></div>
          <div className="cmp-row"><span>Botun kârı</span><b className="bad mono">+{fmtUsd(amm.profit)}</b></div>
        </div>
        <div className="cmp-col green">
          <div className="k">Kalkan AÇIK</div>
          <div className="cmp-row"><span>Kurbanın kaybı</span><b className="good mono">$0.00</b></div>
          <div className="cmp-row"><span>Botun kârı</span><b className="good mono">{fmtUsd(shieldPnl)}</b></div>
        </div>
        <div className="cmp-saved">
          <div className="k">Kurtarılan para · {ammSize} dolarlık tek takasta</div>
          <div className="saved mono">{fmtUsd(saved)}</div>
          <div className="fine">
            ≈ takas tutarının %{((saved / ammSize) * 100).toFixed(2)}'si · {runs > 0 ? `bu sayfada ${runs} demo çalıştırıldı` : "son testnet çalıştırmasının sonucu"}
          </div>
        </div>
      </section>

      <section className="how">
        <div><b>1 · Yatır</b><span>Token'lar önce kontrata yatırılır; emir verirken transfer yok.</span></div>
        <div><b>2 · Emir ver</b><span>{BB} blokluk tur boyunca alım/satım emirleri toplanır.</span></div>
        <div><b>3 · Settle</b><span>Tur kapanınca herkes çağırabilir; 21 fiyat basamağı zincirde taranır, tek fiyat seçilir.</span></div>
        <div><b>4 · Claim</b><span>Uygun emirler aynı fiyattan dolar, kalan iade edilir.</span></div>
      </section>

      <details className="card order-wrap">
        <summary>Kendi cüzdanınla dene (isteğe bağlı, MetaMask)</summary>
        <OrderPanel batch={live?.batch ?? null} block={live?.block ?? null} />
      </details>

      <footer className="foot mono">
        <span>Verified kontratlar (MonadVision):</span>
        <a href={`${VISION}/address/${D.auction}`} target="_blank" rel="noreferrer">BatchAuction</a>
        <a href={`${VISION}/address/${D.amm}`} target="_blank" rel="noreferrer">NaiveAMM</a>
        <a href={`${VISION}/address/${D.base}`} target="_blank" rel="noreferrer">tMON</a>
        <a href={`${VISION}/address/${D.quote}`} target="_blank" rel="noreferrer">USD (tUSD)</a>
        <span>· USD ve tMON testnet deneme token'larıdır, gerçek para değildir</span>
        <span>· Canlı AMM fiyatı {live ? fmtUsd(live.ammPrice, 4) : "…"}</span>
      </footer>
    </div>
  );
}
