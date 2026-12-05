import { network } from "hardhat";

const { viem } = await network.create();
const publicClient = await viem.getPublicClient();
const [deployer] = await viem.getWalletClients();
console.log("Deployer:", deployer.account.address);
console.log("Bakiye (MON):", Number(await publicClient.getBalance({ address: deployer.account.address })) / 1e18);

const ping = await viem.deployContract("Ping");
console.log("Ping deployed:", ping.address);
console.log(`Verify: npx hardhat verify --network monadTestnet ${ping.address}`);
