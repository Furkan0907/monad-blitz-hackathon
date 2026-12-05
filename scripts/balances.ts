// Prints MON balances of the deployer and local script accounts (no keys printed).
import { formatEther } from "viem";
import { Actor, pc, loadAccounts, deployerActor } from "./clients.js";
const k = loadAccounts();
const list = [deployerActor(), new Actor("bot", k.bot), new Actor("victim", k.victim), new Actor("maker", k.maker), ...k.traders.map((p, i) => new Actor(`trader${i + 1}`, p))];
for (const a of list) console.log(a.name.padEnd(9), a.address, Number(formatEther(await pc.getBalance({ address: a.address }))).toFixed(4), "MON");
