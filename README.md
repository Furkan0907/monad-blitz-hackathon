# Sandviç Kalkanı 🥪🛡️

**Monad üzerinde, eşleştirmesi tamamen zincirde yapılan toplu açık artırmalı (frequent batch auction) bir DEX.**
Kısa bir turdaki bütün alım–satım emirleri **tek ve aynı fiyattan** eşleşir. Sıralamadan avantaj sağlanamadığı için sandviç saldırısı kârsız hâle gelir.

> Monad Blitz Ankara · 5 Aralık 2026 · Tüm kod etkinlik sırasında yazıldı.

- **Canlı demo:** https://monad-blitz-hackathon-jet.vercel.app (web/ klasörü). Cüzdan gerekmez: **Kalkan KAPALI / AÇIK** modları arasında geçip
  "▶ Çalıştır" butonlarına basın. "Senaryoyu sen kur" kaydırıcılarıyla kurbanın takas tutarı, slippage toleransı, botun saldırı
  büyüklüğü ve Kalkan'da kurbanın limit fiyatı değiştirilebilir. Bot, gerçek botlar gibi kurbanın slippage sınırını aşmayacak şekilde küçülür. Sunucu tarafındaki `web/api/demo.ts`, üç testnet demo hesabıyla (bot, kurban, piyasa yapıcı)
  gerçek işlemleri gönderir; sonuç ve "kurtarılan para" canlı görünür. Demo hesaplarının anahtarları yalnızca Vercel ortam
  değişkenlerinde durur (`BOT_KEY`, `VICTIM_KEY`, `MAKER_KEY`), tarayıcıya gönderilmez.
- **Ağ:** Monad Testnet (chainId 10143)

---

## Problem: sandviç saldırısı

Normal bir AMM'de (x·y=k) işlemler sırayla yürütülür. Kurbanın takasını mempool'da gören bot, takasın **önüne** bir alım, **arkasına** bir satım yerleştirir. Kurban daha pahalıya alır, aradaki farkı bot cebine koyar.

Bunu Monad testnet'inde **sahneledik** (gerçek işlemler; `scripts/sandwich-amm.ts`). Havuz 100k tMON / 100k tUSD, ücret yok:

| Adım | İşlem | Testnet tx |
|---|---|---|
| 1 | Bot ön-alım: 500 tUSD → tMON | [0xa9ee77fd…](https://testnet.monadscan.com/tx/0xa9ee77fd8378f45600ddeba03a6342fcb8d9b6712785900c5eef1a2add25fedc) |
| 2 | Kurban alım: 1000 tUSD, %2 slippage | [0xc7f1f826…](https://testnet.monadscan.com/tx/0xc7f1f826d44633ccfce2379a0e19bea0eec18d0f7319ac1b6935093fbea26c17) |
| 3 | Bot arka-satım: 497,51 tMON → tUSD | [0xf8586a88…](https://testnet.monadscan.com/tx/0xf8586a883bfcfdb73ddd99f9d257c517cec191401fad0778dc9ff30017d64383) |

**Sonuç:** Kurban saldırı olmasa 990,10 tMON alacaktı, 980,32 tMON aldı. **Kurbanın kaybı ≈ $9,88, botun kârı $9,97.**

## Çözüm: tek fiyatlı toplu açık artırma

1. Kullanıcı token'larını önceden `deposit` eder.
2. Tur boyunca (`batchBlocks` = 40 blok) emirler `placeOrder(isBuy, tick, amount)` ile toplanır. Fiyat basamakları $0,90–$1,10 arasında 1 sent aralıklıdır (21 basamak).
3. Tur kapanınca **herkes** `settle(batch)` çağırabilir. Kontrat 21 basamağın hepsini **zincirde** tarar ve tek bir temizleme fiyatı seçer:
   - her basamak *i* için talep `D(i) = Σ alım(j ≥ i)`, arz `S(i) = Σ satım(j ≤ i)`, hacim `V(i) = min(D, S)`
   - önce en büyük V, eşitlikte en küçük |D−S|, yine eşitse en düşük basamak.
4. Kullanıcı `claim(batch, isBuy)` çağırır. Limiti uygun olan emirler bu tek fiyattan **orantılı (pro-rata)** dolar, kalan tutar iade edilir. Sonuç iç bakiyeye yazılır; kullanıcı `withdraw` ile çeker.

Doküman örneği (test 1):

| Alıcı | Limit | Miktar | | Satıcı | Limit | Miktar |
|---|---|---|---|---|---|---|
| A | $1,05 | 100 | | D | $0,98 | 60 |
| B | $1,02 | 50 | | E | $1,01 | 90 |
| C | $1,00 | 80 | | F | $1,04 | 70 |

→ Temizleme fiyatı **$1,01**, hacim **150**. A, B, D ve E tamamen dolar; C ile F'nin limiti uymadığı için emirlerinin tamamı iade edilir. A, limiti $1,05 olsa da $1,01 öder.

### Aynı niyetler Kalkan'da (`scripts/sandwich-batch.ts`, testnet)

Aynı tura şu emirler girer: bot "ön-alım" (AL 500 ≤$1,02), kurban (AL 990 ≤$1,02), piyasa yapıcı (SAT 3000 ≥$1,00) ve bot "arka-satım" (SAT 500 ≥$1,00).

| | Normal AMM | Sandviç Kalkanı |
|---|---|---|
| Kurbanın ödediği ortalama fiyat | $1,0201 | **$1,00** (herkesle aynı) |
| Kurban kaybı | **$9,88** | **$0** |
| Bot kârı | **$9,97** | **$0,0000** |

Tur #2137691 işlemleri (sırasıyla maker satış · bot alış · kurban alış · bot satış · settle):
[0xececb259…](https://testnet.monadscan.com/tx/0xececb2595b32fcf5398c36dbb7e41414dba2efda3ca6df13f6785aa2e0421034) ·
[0xdebd407c…](https://testnet.monadscan.com/tx/0xdebd407ccaff8ec1820872a7c229341d1f3e124cb13cbf92d82c994c8d75a837) ·
[0x395f4de3…](https://testnet.monadscan.com/tx/0x395f4de3fba0118204b7bdb34253f00f1f9fb53eda4c0bfbf1c7dd651787d8a3) ·
[0xc9922248…](https://testnet.monadscan.com/tx/0xc9922248b58c1d3311c6c7577227273fd5d9a1fb4e55cb38fe335119caac4f32) ·
[0xccae5feb…](https://testnet.monadscan.com/tx/0xccae5feb562869a772861f86fff7c6705d2fb71a1e846e31ba88cbeebd4f8504)

## Neden Monad?

- **Kısa blok süresi:** Testnet'te ölçtüğümüz blok süresi **~0,1–0,3 sn** (`measureBlockTime`, script çıktısı). 40 bloklık bir tur birkaç saniye sürer. Ethereum'da tek blok 12 sn olduğundan tur en az bu kadar uzun olurdu ve kullanıcının fiyat riski artardı.
- **Eşleştirme zincirde, aracı yok:** `settle` 21 basamağı tek işlemde tarar (~550–620k gas). Zincir dışı bir solver'a güvenmek gerekmez; CoW Swap gibi tasarımlardan farkı budur.
- **Paralel yürütmeye uygun depolama:** `placeOrder` token transferi yapmaz. Yalnızca çağıranın kendi iç bakiyesini, kendi emir slotunu (`orders[batch][user][side]`) ve seçtiği basamağın toplamını yazar. Böylece aynı turdaki emirler, yalnızca **aynı fiyat basamağını** seçtiklerinde aynı depolama slotuna yazar. Tek bir `Order[]` dizisi ya da her emirde `transferFrom` kullanılsaydı her emir ortak bir slota yazardı.
- **`eth_sendRawTransactionSync`:** Script'ler işlemi gönderir ve makbuzu aynı çağrıda alır. Testnet'te ölçülen makbuz süreleri çoğunlukla **150–900 ms**.

## Mimari

```
 kullanıcı ──deposit──▶ ┌──────────────────────── BatchAuction ────────────────────────┐
                         │ iç bakiye ─placeOrder─▶ tur N defteri (21 basamak)           │
                         │                     ──(tur kapanır)──▶ settle(N): tek fiyat   │
 kullanıcı ◀─withdraw─── │ iç bakiye ◀──claim(N)── orantılı dolum + iade               │
                         └──────────────────────────────────────────────────────────────┘
 NaiveAMM (x·y=k): karşılaştırma için düz havuz
```

## Kontratlar (Monad Testnet, Sourcify/MonadVision'da verified)

| Kontrat | Adres |
|---|---|
| BatchAuction (batchBlocks = 40) | [0x683a3590a6f072b903d735b2c5376f9daed8fe6c](https://testnet.monadscan.com/address/0x683a3590a6f072b903d735b2c5376f9daed8fe6c) |
| NaiveAMM | [0xb47356434395f32d87c41224e7ea49487ff67ea3](https://testnet.monadscan.com/address/0xb47356434395f32d87c41224e7ea49487ff67ea3) |
| MockToken tMON | [0x5445b19bbcc3cbdc71254344ca7d316c6e3ccee1](https://testnet.monadscan.com/address/0x5445b19bbcc3cbdc71254344ca7d316c6e3ccee1) |
| MockToken tUSD | [0xaa2169778afc8f7df8a748d259cecba4015c45e8](https://testnet.monadscan.com/address/0xaa2169778afc8f7df8a748d259cecba4015c45e8) |

Doğrulama: [MonadVision / Sourcify](https://sourcify-api-monad.blockvision.org/repo-ui/10143/0x683a3590a6f072b903d735b2c5376f9daed8fe6c)

## Kurulum ve çalıştırma

Gereken: Node 22+, npm.

```bash
npm install
cp .env.example .env          # PRIVATE_KEY=0x... (test cüzdanı, içinde MON olsun)
npx hardhat test              # 11 test
npx hardhat run scripts/deploy.ts --network monadTestnet          # deploy + AMM seed + deployments/monadTestnet.json
npx hardhat verify --network monadTestnet <adres> <constructor argümanları>   # deploy çıktısı komutları yazar

npx hardhat run scripts/fund-accounts.ts   # bot/kurban/maker/8 trader test hesabı (.accounts.local.json, gitignore'da)
npx hardhat run scripts/sandwich-amm.ts    # AMM'de sahnelenmiş sandviç
npx hardhat run scripts/sandwich-batch.ts  # aynı niyetler Kalkan'da
ROUNDS=3 npx hardhat run scripts/crowd.ts  # kalabalık emir → canlı derinlik

node scripts/export-web.mjs                # ABI + adres + son sonuçları web'e kopyalar
cd web && npm install && npm run dev       # arayüz
```

Script'ler başlarken blok süresini ölçer (ölçümü atlamak için `SKIP_MEASURE=1`). RPC'nin 20 istek/sn sınırı için tüm istekler sıraya konur.

## Testler (`npx hardhat test`)

1. Doküman örneği: fiyat $1,01, hacim 150, C ve F'ye tam iade.
2. Limit korur: limiti $0,95 olan alıcı $1,01'lik turda dolmaz, parasının tamamı iade edilir.
3. Limitten ucuza öder: limiti $1,05 olan alıcı $1,01 öder, fark iade edilir.
4. Orantılı dolum: talep 200, arz 150 → her alıcı %75 dolar.
5. Tur kapanmadan settle yapılamaz; aynı tur iki kez settle edilemez; iki kez claim yapılamaz; eşleşmeyen turda herkes iade alır.
6. Kontrat bakiyesi: tek sayılı miktarlarla bütün claim ve withdraw'lardan sonra kontrat borca düşmez (toz tamponu).
7. AMM: ön-alım → kurban → arka-satım ⇒ kurban kaybeder, bot kazanır.
8. Kalkan: aynı niyetler tek turda ⇒ herkes aynı fiyattan işlem görür, botun kârı ≤ 0.
9. deposit → emir → claim → withdraw ile cüzdan bakiyeleri doğru çıkar.
- Ek testler: `getDepth`, NaiveAMM (minOut, tek seferlik seed).

## Tasarım kararları ve sınırlar (dürüst liste)

- **Orantılı dolum, fiyat önceliği yok.** Temizleme fiyatında limiti uygun olan herkes aynı oranda dolar. Oran her zaman ≤ 1 olduğu için kenar durumu çıkmaz ve bir günde güvenle yazılabilir.
- **Yuvarlama:** Dolumlar aşağı yuvarlanır. Alıcının ödediği tutar yukarı, satıcının aldığı tutar aşağı yuvarlanır. Orantılı yuvarlama katılımcı sayısı kadar wei fark yaratabileceği için deploy sırasında kontrata 1 tMON + 1 tUSD **toz tamponu** konur.
- **Sınırlar:**
  1. **Emirler açık.** Bot, turun son bloğunda defteri görüp ona göre emir verebilir. Çözüm: commit–reveal (gizli emir).
  2. **Orantılı dolumda emri şişirmek.** Kullanıcı ihtiyacından büyük emir vererek daha büyük pay alabilir. Çözüm: fiyat önceliği ya da teminat.
  3. **Bot kendi emirleriyle temizleme fiyatını kaydırabilir**, ama kaydırdığı fiyattan kendisi de işlem görür ve bedelini öder. "Bot her durumda 0 kâr eder" demiyoruz. Gösterdiğimiz şey, **sıralama avantajına dayanan** sandviçin ortadan kalkması.
  4. **Sabit fiyat aralığı** ($0,90–$1,10, 21 basamak). Gerçek bir piyasada tur bazlı kayan aralık gerekir.
  5. **Paralellik kazancı ölçülmedi.** Depolama düzeni paralel yürütmeye uygun tasarlandı; bunu bir tasarım gerekçesi olarak sunuyoruz, ölçülmüş bir hız kazancı olarak değil.
- **Testnet notları:** Monad gas *limitini* ücretlendirdiği için script'ler tahmin edilen gas'ın üzerine yalnızca küçük bir pay ekler. Monad'ın reserve-balance kuralı nedeniyle düşük bakiyeli hesaptan art arda yapılan değer transferleri geri dönebilir; `fund-accounts.ts` bu yüzden MON göndermeden önce birkaç blok bekler.

## Sonraki adımlar

Fiyat önceliği · commit–reveal emirler · eşleşmeyen miktarı AMM'e yönlendirme · settle çağırana keeper ödülü · tur bazlı kayan fiyat aralığı · emir iptali · paralel yürütme kazancının ölçülmesi.

## Klasörler

```
contracts/  MockToken.sol  BatchAuction.sol  NaiveAMM.sol  (Ping.sol: deploy hattı denemesi)
test/       BatchAuction.test.ts  NaiveAMM.test.ts  Sandwich.test.ts  helpers.ts
scripts/    deploy.ts  fund-accounts.ts  sandwich-amm.ts  sandwich-batch.ts  crowd.ts  export-web.mjs  balances.ts
deployments/ monadTestnet.json  last-sandwich-*.json
web/        Vite + React + viem arayüzü
```

Hardhat 3 · Solidity 0.8.30 (`evmVersion: osaka`) · OpenZeppelin 5 · viem.
