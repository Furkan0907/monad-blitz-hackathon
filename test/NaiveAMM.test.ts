import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { E, deployAll, as } from "./helpers.js";

describe("NaiveAMM", () => {
  it("seed → $1.00, alım fiyatı yükseltir, minOut ve ikinci seed reddedilir", async () => {
    const ctx = await deployAll();
    const [lp, user] = ctx.wallets;
    await ctx.base.write.mint([lp.account.address, E(100000)]);
    await ctx.quote.write.mint([lp.account.address, E(100000)]);
    await ctx.base.write.approve([ctx.amm.address, E(1000000)]);
    await ctx.quote.write.approve([ctx.amm.address, E(1000000)]);
    await ctx.amm.write.addLiquidity([E(100000), E(100000)]);
    assert.equal(await ctx.amm.read.getPrice(), E(1));
    await assert.rejects(ctx.amm.write.addLiquidity([E(1), E(1)]));

    const c = await as(ctx, user);
    await c.quote.write.mint([user.account.address, E(1000)]);
    await c.quote.write.approve([ctx.amm.address, E(1000)]);
    const out = await ctx.amm.read.quoteBuy([E(1000)]);
    await assert.rejects(c.amm.write.buyBase([E(1000), out + 1n]));
    await c.amm.write.buyBase([E(1000), out]);
    assert.equal(await ctx.base.read.balanceOf([user.account.address]), out);
    assert.ok((await ctx.amm.read.getPrice()) > E(1));

    await c.base.write.approve([ctx.amm.address, out]);
    const back = await ctx.amm.read.quoteSell([out]);
    await c.amm.write.sellBase([out, back]);
    assert.equal(await ctx.quote.read.balanceOf([user.account.address]), back);
  });
});
