import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { E, deployAll, fund, toBatchStart, endBatch, bals, tickOf, as } from "./helpers.js";

describe("Sandviç karşılaştırması", () => {
  it("7) AMM: ön-alım → kurban (%2 slippage) → arka-satım ⇒ kurban kaybeder, bot kazanır", async () => {
    const ctx = await deployAll();
    const [lp, bot, victim] = ctx.wallets;
    await ctx.base.write.mint([lp.account.address, E(100000)]);
    await ctx.quote.write.mint([lp.account.address, E(100000)]);
    await ctx.base.write.approve([ctx.amm.address, E(100000)]);
    await ctx.quote.write.approve([ctx.amm.address, E(100000)]);
    await ctx.amm.write.addLiquidity([E(100000), E(100000)]);

    const cb = await as(ctx, bot);
    const cv = await as(ctx, victim);
    await cb.quote.write.mint([bot.account.address, E(500)]);
    await cb.quote.write.approve([ctx.amm.address, E(500)]);
    await cv.quote.write.mint([victim.account.address, E(1000)]);
    await cv.quote.write.approve([ctx.amm.address, E(1000)]);

    const expected = await ctx.amm.read.quoteBuy([E(1000)]);
    const minOut = (expected * 98n) / 100n;

    await cb.amm.write.buyBase([E(500), 0n]); // front-run
    await cv.amm.write.buyBase([E(1000), minOut]); // victim
    const botBase = await ctx.base.read.balanceOf([bot.account.address]);
    await cb.base.write.approve([ctx.amm.address, botBase]);
    await cb.amm.write.sellBase([botBase, 0n]); // back-run

    const victimGot = await ctx.base.read.balanceOf([victim.account.address]);
    const botQuote = await ctx.quote.read.balanceOf([bot.account.address]);
    const victimLoss = expected - victimGot;
    const botProfit = botQuote - E(500);
    assert.ok(victimLoss > 0n, "victim loses");
    assert.ok(botProfit > 0n, "bot profits");
    assert.ok(victimGot >= minOut);
  });

  it("8) Kalkan: aynı niyetler tek turda ⇒ herkes aynı fiyat, bot kârı ≤ 0", async () => {
    const ctx = await deployAll();
    const [, bot, victim, maker] = ctx.wallets;
    const cb = await fund(ctx, bot, E(500), E(600));
    const cv = await fund(ctx, victim, 0n, E(1100));
    const cm = await fund(ctx, maker, E(3000), 0n);
    const b0 = await bals(ctx, bot);
    const v0 = await bals(ctx, victim);

    const batch = await toBatchStart(ctx);
    await cb.auction.write.placeOrder([true, tickOf(1.02), E(500)]); // "front-run"
    await cv.auction.write.placeOrder([true, tickOf(1.02), E(990)]); // victim, 2% slippage
    await cm.auction.write.placeOrder([false, tickOf(1.0), E(3000)]);
    await cb.auction.write.placeOrder([false, tickOf(1.0), E(500)]); // "back-run"
    await endBatch();
    await ctx.auction.write.settle([batch]);
    const [, tick] = await ctx.auction.read.results([batch]);
    const p = await ctx.auction.read.price([tick]);
    for (const [c, side] of [[cb, true], [cv, true], [cm, false], [cb, false]] as const)
      await c.auction.write.claim([batch, side]);

    const b1 = await bals(ctx, bot);
    const v1 = await bals(ctx, victim);
    // victim got full size at the uniform price
    assert.equal(v1.base - v0.base, E(990));
    assert.equal(v0.quote - v1.quote, (E(990) * p) / E(1));
    // bot profit valued at the clearing price is ≤ 0
    const dBase = b1.base - b0.base;
    const dQuote = b1.quote - b0.quote;
    const pnl = dQuote + (dBase * p) / E(1);
    assert.ok(pnl <= 0n, `bot pnl ${pnl}`);
  });
});
