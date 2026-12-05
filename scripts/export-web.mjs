// Copies ABIs, deployment addresses and the latest demo results into web/src/generated/.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
const out = "web/src/generated";
mkdirSync(out, { recursive: true });
const abi = (n) => JSON.parse(readFileSync(`artifacts/contracts/${n}.sol/${n}.json`, "utf8")).abi;
writeFileSync(`${out}/abi.json`, JSON.stringify({ token: abi("MockToken"), auction: abi("BatchAuction"), amm: abi("NaiveAMM") }));
for (const f of ["monadTestnet", "last-sandwich-amm", "last-sandwich-batch"]) {
  const p = `deployments/${f}.json`;
  writeFileSync(`${out}/${f}.json`, existsSync(p) ? readFileSync(p, "utf8") : "null");
}
console.log("web/src/generated güncellendi");
