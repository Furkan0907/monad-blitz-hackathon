import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { E, deployAll, fund, toBatchStart, endBatch, bals, tickOf, priceOf, as } from "./helpers.js";

describe("BatchAuction", () => {
  it("1) doküman örneği: fiyat $1.01, hacim 150, A,B,D,E dolar; C,F iade", async () => {
    const ctx = await deployAll();
    const [, A, B, C, D, Ee, F] = ctx.wallets;
    const cA = await fund(ctx, A, 0n, E(200));
    const cB = await fund(ctx, B, 0n, E(200));
    const cC = await fund(ctx, C, 0n, E(200));
    const cD = await fund(ctx, D, E(200), 0n);
    const cE = await fund(ctx, Ee, E(200), 0n);
    const cF = await fund(ctx, F, E(200), 0n);

    const batch = await toBatchStart(ctx);
    await cA.auction.write.placeOrder([true, tickOf(1.05), E(100)]);
    await cB.auction.write.placeOrder([true, tickOf(1.02), E(50)]);
    await cC.auction.write.placeOrder([true, tickOf(1.0), E(80)]);
    await cD.auction.write.placeOrder([false, tickOf(0.98), E(60)]);
    await cE.auction.write.placeOrder([false, tickOf(1.01), E(90)]);
    await cF.auction.write.placeOrder([false, tickOf(1.04), E(70)]);
    assert.equal(await ctx.auction.read.currentBatch(), batch);
    await endBatch();

    await ctx.auction.write.settle([batch]);
    const [settled, tick, volume] = await ctx.auction.read.results([batch]);
    assert.equal(settled, true);
    assert.equal(tick, tickOf(1.01));
    assert.equal(volume, E(150));
    assert.equal(await ctx.auction.read.price([tick]), E("1.01"));

    for (const [c] of [[cA], [cB], [cC]] as const) await c.auction.write.claim([batch, true]);
    for (const [c] of [[cD], [cE], [cF]] as const) await c.auction.write.claim([batch, false]);

    // A: 100 tMON, paid 101, locked 105 → balance 200 - 101 = 99
    assert.deepEqual(await bals(ctx, A), { base: E(100), quote: E(99) });
    // B: 50 tMON, paid 50.5
    assert.deepEqual(await bals(ctx, B), { base: E(50), quote: E("149.5") });
    // C: not eligible → full refund
    assert.deepEqual(await bals(ctx, C), { base: 0n, quote: E(200) });
    // D: sold 60 @1.01
    assert.deepEqual(await bals(ctx, D), { base: E(140), quote: E("60.6") });
    // E: sold 90 @1.01
    assert.deepEqual(await bals(ctx, Ee), { base: E(110), quote: E("90.9") });
    // F: not eligible
    assert.deepEqual(await bals(ctx, F), { base: E(200), quote: 0n });
  });

  it("2+3) limit korur (0.95 alıcı dolmaz) ve limitten ucuza öder (1.05 limitli 1.01 öder)", async () => {
    const ctx = await deployAll();
    const [, low, high, seller] = ctx.wallets;
    const cL = await fund(ctx, low, 0n, E(100));
    const cH = await fund(ctx, high, 0n, E(200));
    const cS = await fund(ctx, seller, E(100), 0n);
    const batch = await toBatchStart(ctx);
    await cL.auction.write.placeOrder([true, tickOf(0.95), E(100)]);
    await cH.auction.write.placeOrder([true, tickOf(1.05), E(100)]);
    await cS.auction.write.placeOrder([false, tickOf(1.01), E(100)]);
    // locked at placement
    assert.deepEqual(await bals(ctx, low), { base: 0n, quote: E(5) });
    assert.deepEqual(await bals(ctx, high), { base: 0n, quote: E(95) });
    await endBatch();
    await cL.auction.write.claim([batch, true]); // claim settles implicitly
    await cH.auction.write.claim([batch, true]);
    const [, tick, volume] = await ctx.auction.read.results([batch]);
    assert.equal(tick, tickOf(1.01));
    assert.equal(volume, E(100));
    assert.deepEqual(await bals(ctx, low), { base: 0n, quote: E(100) });
    assert.deepEqual(await bals(ctx, high), { base: E(100), quote: E(99) }); // paid 101, not 105
  });

  it("4) orantılı dolum: talep 200, arz 150 → alıcılar %75 dolar", async () => {
    const ctx = await deployAll();
    const [, b1, b2, s1] = ctx.wallets;
    const c1 = await fund(ctx, b1, 0n, E(200));
    const c2 = await fund(ctx, b2, 0n, E(200));
    const cs = await fund(ctx, s1, E(150), 0n);
    const batch = await toBatchStart(ctx);
    await c1.auction.write.placeOrder([true, tickOf(1.05), E(120)]);
    await c2.auction.write.placeOrder([true, tickOf(1.05), E(80)]);
    await cs.auction.write.placeOrder([false, tickOf(0.95), E(150)]);
    await endBatch();
    await ctx.auction.write.settle([batch]);
    const [, tick, volume, demand, supply] = await ctx.auction.read.results([batch]);
    assert.equal(tick, tickOf(0.95));
    assert.equal(volume, E(150));
    assert.equal(demand, E(200));
    assert.equal(supply, E(150));
    await c1.auction.write.claim([batch, true]);
    await c2.auction.write.claim([batch, true]);
    await cs.auction.write.claim([batch, false]);
    // b1: 90 tMON for 85.5 tUSD → 200 - 85.5
    assert.deepEqual(await bals(ctx, b1), { base: E(90), quote: E("114.5") });
    assert.deepEqual(await bals(ctx, b2), { base: E(60), quote: E(143) });
    assert.deepEqual(await bals(ctx, s1), { base: 0n, quote: E("142.5") });
  });

  it("5) tur kapanmadan settle yok, çift settle yok, çift claim yok, eşleşmesiz tur iade", async () => {
    const ctx = await deployAll();
    const [, b, s] = ctx.wallets;
    const cb = await fund(ctx, b, 0n, E(100));
    const cs = await fund(ctx, s, E(100), 0n);
    const batch = await toBatchStart(ctx);
    await cb.auction.write.placeOrder([true, tickOf(1.0), E(10)]);
    await assert.rejects(cb.auction.write.placeOrder([true, tickOf(1.0), E(10)])); // same side twice
    await assert.rejects(cb.auction.write.placeOrder([false, 21, E(1)])); // bad tick
    await assert.rejects(cs.auction.write.placeOrder([false, tickOf(1.0), 0n])); // zero
    await assert.rejects(cs.auction.write.placeOrder([false, tickOf(1.0), E(101)])); // no balance
    await cs.auction.write.placeOrder([false, tickOf(1.05), E(10)]); // no cross → V=0
    await assert.rejects(ctx.auction.write.settle([batch]));
    await assert.rejects(cb.auction.write.claim([batch, true]));
    await endBatch();
    await ctx.auction.write.settle([batch]);
    await assert.rejects(ctx.auction.write.settle([batch]));
    const [settled, , volume] = await ctx.auction.read.results([batch]);
    assert.equal(settled, true);
    assert.equal(volume, 0n);
    await cb.auction.write.claim([batch, true]);
    await assert.rejects(cb.auction.write.claim([batch, true]));
    await assert.rejects(cb.auction.write.claim([batch, false])); // no order
    await cs.auction.write.claim([batch, false]);
    assert.deepEqual(await bals(ctx, b), { base: 0n, quote: E(100) });
    assert.deepEqual(await bals(ctx, s), { base: E(100), quote: 0n });
  });

  it("6) kontrat bakiyesi: tüm claim ve withdraw'lardan sonra açık yok (toz tamponu ile)", async () => {
    const ctx = await deployAll();
    const [deployer, b1, b2, b3, s1, s2] = ctx.wallets;
    // dust buffer, as the deploy script does
    await ctx.base.write.mint([ctx.auction.address, E(1)]);
    await ctx.quote.write.mint([ctx.auction.address, E(1)]);
    const buyers = [
      [b1, E(100) + 1n, 1.07],
      [b2, E(100) + 2n, 1.03],
      [b3, E(33) + 7n, 1.09],
    ] as const;
    const sellers = [
      [s1, E(77) + 5n, 0.93],
      [s2, E(50) + 3n, 0.99],
    ] as const;
    const cb = [];
    for (const [w, amt] of buyers) cb.push(await fund(ctx, w, 0n, E(200)));
    const cs = [];
    for (const [w, amt] of sellers) cs.push(await fund(ctx, w, amt, 0n));
    const batch = await toBatchStart(ctx);
    for (let i = 0; i < buyers.length; i++)
      await cb[i].auction.write.placeOrder([true, tickOf(buyers[i][2]), buyers[i][1]]);
    for (let i = 0; i < sellers.length; i++)
      await cs[i].auction.write.placeOrder([false, tickOf(sellers[i][2]), sellers[i][1]]);
    await endBatch();
    for (const c of cb) await c.auction.write.claim([batch, true]);
    for (const c of cs) await c.auction.write.claim([batch, false]);

    const users = [b1, b2, b3, s1, s2];
    let sumBase = 0n, sumQuote = 0n;
    for (const u of users) {
      const x = await bals(ctx, u);
      sumBase += x.base;
      sumQuote += x.quote;
    }
    const holdBase = await ctx.base.read.balanceOf([ctx.auction.address]);
    const holdQuote = await ctx.quote.read.balanceOf([ctx.auction.address]);
    assert.ok(holdBase >= sumBase, "base solvent");
    assert.ok(holdQuote >= sumQuote, "quote solvent");
    assert.ok(holdBase - sumBase <= E(1) + 100n);
    for (const u of users) {
      const x = await bals(ctx, u);
      const c = await as(ctx, u);
      await c.auction.write.withdraw([x.base, x.quote]);
    }
    assert.ok((await ctx.base.read.balanceOf([ctx.auction.address])) <= E(1) + 100n);
    void deployer;
  });

  it("9) deposit → emir → claim → withdraw; cüzdan bakiyeleri doğru", async () => {
    const ctx = await deployAll();
    const [, buyer, seller] = ctx.wallets;
    const cb = await fund(ctx, buyer, 0n, E(50));
    const cs = await fund(ctx, seller, E(50), 0n);
    assert.equal(await ctx.quote.read.balanceOf([buyer.account.address]), 0n);
    const batch = await toBatchStart(ctx);
    await cb.auction.write.placeOrder([true, tickOf(1.0), E(40)]);
    await cs.auction.write.placeOrder([false, tickOf(1.0), E(40)]);
    await endBatch();
    await cb.auction.write.claim([batch, true]);
    await cs.auction.write.claim([batch, false]);
    await cb.auction.write.withdraw([E(40), E(10)]);
    await cs.auction.write.withdraw([E(10), E(40)]);
    assert.equal(await ctx.base.read.balanceOf([buyer.account.address]), E(40));
    assert.equal(await ctx.quote.read.balanceOf([buyer.account.address]), E(10));
    assert.equal(await ctx.base.read.balanceOf([seller.account.address]), E(10));
    assert.equal(await ctx.quote.read.balanceOf([seller.account.address]), E(40));
    await assert.rejects(cb.auction.write.withdraw([1n, 0n]));
    assert.equal(priceOf(10), E(1));
  });

  it("getDepth basamak toplamlarını döner", async () => {
    const ctx = await deployAll();
    const [, b, s] = ctx.wallets;
    const cb = await fund(ctx, b, 0n, E(100));
    const cs = await fund(ctx, s, E(100), 0n);
    const batch = await toBatchStart(ctx);
    await cb.auction.write.placeOrder([true, 12, E(30)]);
    await cs.auction.write.placeOrder([false, 7, E(20)]);
    const [buys, sells] = await ctx.auction.read.getDepth([batch]);
    assert.equal(buys[12], E(30));
    assert.equal(sells[7], E(20));
    assert.equal(buys.length, 21);
  });
});
