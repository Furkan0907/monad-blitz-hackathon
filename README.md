<div align="center">

# 🥪🛡️ Sandviç Kalkanı

### Botlar takasınızın önüne geçip cebinizden para alıyor. Sandviç Kalkanı'nda sıra avantajı yok.

**Monad üzerinde, eşleştirmesi tamamen zincirde yapılan toplu açık artırmalı (frequent batch auction) bir DEX.**
Kısa bir turdaki bütün emirler **tek ve aynı fiyattan** eşleşir; sıradan kazanç olmadığı için sandviç saldırısı kârsızlaşır.

[![Canlı demo](https://img.shields.io/badge/▶_Canlı_demo-cüzdan_gerekmez-22c55e?style=for-the-badge)](https://monad-blitz-hackathon-jet.vercel.app)
[![Monad Testnet](https://img.shields.io/badge/Monad-Testnet_10143-6e54ff?style=for-the-badge)](https://testnet.monadvision.com/address/0x683a3590a6f072b903d735b2c5376f9daed8fe6c)
[![Testler](https://img.shields.io/badge/testler-11_geçiyor-22c55e?style=for-the-badge)](#-testler)
[![Verified](https://img.shields.io/badge/kontratlar-verified-0ea5e9?style=for-the-badge)](#-kontratlar)

**Monad Blitz Ankara · 5 Aralık 2026** · Tüm kod etkinlik sırasında yazıldı.

</div>

---

## 📊 Tek bakışta

| | Normal AMM | Sandviç Kalkanı |
|---|:---:|:---:|
| İşlemler nasıl eşleşir? | Sırayla, biri diğerinin fiyatını iter | Turdaki herkes **tek fiyattan** |
| Kurbanın ödediği ortalama fiyat | $1,0201 | **$1,00** |
| Kurbanın kaybı (1000 USD'lik takas) | 🔴 **−$9,88** | 🟢 **$0** |
| Botun kârı | 🔴 **+$9,97** | 🟢 **$0** |
| Eşleştirmeyi kim yapar? | Havuz formülü | Kontrat, **zincirde** (aracı/solver yok) |

> Bütün sayılar Monad testnet'inde gönderilmiş **gerçek işlemlerden** geliyor. İşlem linkleri aşağıda.

---

## ▶️ Canlı demo: nasıl denenir?

**👉 https://monad-blitz-hackathon-jet.vercel.app**

Cüzdan bağlamak gerekmez. Butona bastığınızda sunucu, üç testnet demo hesabıyla (🤖 bot, 🙂 kurban, 🏦 piyasa yapıcı) **gerçek işlemler** gönderir. Her işlemin explorer linki ekranda çıkar.

| Mod | Ne olur? | Ekranda ne görürsünüz? |
|---|---|---|
| 🔴 **Kalkan KAPALI** (normal AMM) | 3 işlem sırayla: bot önden alır → kurban alır → bot arkadan satar | Sıra kartları, "adil fiyat" ve "kurbanın ödediği" fiyat çubukları, kurbanın kaybı ve botun kârı |
| 🟢 **Kalkan AÇIK** (toplu açık artırma) | Aynı niyetler (bot alım + kurban + maker satım + bot satım) aynı tura girer, tur kapanınca `settle` | Tur sepeti, canlı emir defteri, **"$1.00 herkes için"** damgası, botun kârı $0 |

En altta iki mod yan yana karşılaştırılır ve **"Kurtarılan para"** büyük yeşil yazıyla gösterilir.

### 🎛️ "Senaryoyu sen kur" kaydırıcıları

| Kaydırıcı | Aralık | Anlamı |
|---|---|---|
| Kurbanın takası | 100–5000 USD | Kurbanın tMON almak için harcadığı para |
| Kurbanın slippage toleransı | %0,5–5 | Kurbanın kabul ettiği fiyat kayması: *"beklediğimden en fazla %X az alırım, daha azıysa işlemi iptal et"*. Bot fiyatı tam bu sınıra kadar iter, yani **tolerans arttıkça kayıp artar** |
| Botun saldırı büyüklüğü | 0–2000 USD | Botun kurbandan önce yaptığı alım. `0` = saldırı yok, kurban adil fiyattan alır |
| Kurbanın alımı (Kalkan) | 100–3000 USD | Kalkan'daki alım emri (1 tMON ≈ 1 USD) |
| Kurbanın limit fiyatı (Kalkan) | $0,95–$1,05 | 1 tMON için en fazla ödenecek fiyat. $1,00'ın altına çekilirse emir dolmaz, **para tamamen iade edilir** |

💡 Gerçek botlar gibi demo botu da kurbanın slippage sınırını aşacak kadar büyük saldırmaz. Gerekirse saldırıyı otomatik küçültür (ekranda not çıkar), çünkü kurbanın işlemi iptal olursa bot kazanamaz.

🔐 Demo hesaplarının anahtarları yalnızca Vercel ortam değişkenlerinde durur (`BOT_KEY`, `VICTIM_KEY`, `MAKER_KEY`) ve tarayıcıya hiç gönderilmez. Kendi cüzdanınızla denemek isterseniz sayfanın altında isteğe bağlı bir **MetaMask** bölümü var (test token basma → emir → settle & claim → çekme).

> USD (kontrattaki adı `tUSD`) ve tMON, herkesin bedavaya basabildiği **testnet deneme token'larıdır**, gerçek para değildir.

---

## 🥪 Problem: sandviç saldırısı

Normal bir AMM'de (x·y=k) işlemler sırayla yürütülür. Kurbanın takasını mempool'da gören bot, onun **önüne** bir alım, **arkasına** bir satım yerleştirir.

```mermaid
sequenceDiagram
    autonumber
    participant B as 🤖 Bot
    participant P as AMM havuzu
    participant V as 🙂 Kurban
    Note over P: fiyat $1,00
    B->>P: Önden alım (500 USD)
    Note over P: fiyat yükselir
    V->>P: Alım (1000 USD, %2 slippage)
    Note over V: şişmiş fiyattan öder
    B->>P: Arkadan satım
    Note over B: fark botun cebinde
```

Monad testnet'inde **sahneledik** (`scripts/sandwich-amm.ts`, havuz 100k tMON / 100k USD, ücretsiz):

| Adım | İşlem | Testnet tx |
|:---:|---|---|
| 1 | 🤖 Bot önden alım: 500 USD → tMON | [0xa9ee77fd…](https://testnet.monadscan.com/tx/0xa9ee77fd8378f45600ddeba03a6342fcb8d9b6712785900c5eef1a2add25fedc) |
| 2 | 🙂 Kurban alım: 1000 USD, %2 slippage | [0xc7f1f826…](https://testnet.monadscan.com/tx/0xc7f1f826d44633ccfce2379a0e19bea0eec18d0f7319ac1b6935093fbea26c17) |
| 3 | 🤖 Bot arkadan satım: 497,51 tMON → USD | [0xf8586a88…](https://testnet.monadscan.com/tx/0xf8586a883bfcfdb73ddd99f9d257c517cec191401fad0778dc9ff30017d64383) |

**Sonuç:** Kurban saldırı olmasa 990,10 tMON alacaktı, **980,32 tMON** aldı. Kurbanın kaybı **≈ $9,88**, botun kârı **$9,97**.

---

## 🛡️ Çözüm: tek fiyatlı toplu açık artırma

```mermaid
flowchart LR
    A["💰 deposit<br/>token'lar kontrata"] --> B["📝 placeOrder<br/>40 blokluk tur boyunca<br/>emirler toplanır"]
    B --> C["⏱️ tur kapanır"]
    C --> D["⚖️ settle<br/>21 fiyat basamağı zincirde<br/>taranır, TEK fiyat seçilir"]
    D --> E["✅ claim<br/>herkes aynı fiyattan dolar,<br/>kalan iade"]
    E --> F["🏦 withdraw"]
```

1. **Yatır:** Kullanıcı token'larını önceden `deposit` eder. Emir verirken transfer olmaz.
2. **Emir ver:** Tur boyunca (`batchBlocks = 40` blok) emirler `placeOrder(isBuy, tick, amount)` ile toplanır. Fiyat basamakları $0,90–$1,10 arasında, 1 sent aralıklı (**21 basamak**). Seçilen basamak, kullanıcının *razı olduğu en kötü fiyat*tır (limit).
3. **Settle:** Tur kapanınca **herkes** `settle(batch)` çağırabilir. Kontrat 21 basamağın hepsini **zincirde** tarar:
   - her basamak *i* için talep `D(i) = Σ alım(j ≥ i)`, arz `S(i) = Σ satım(j ≤ i)`, hacim `V(i) = min(D, S)`
   - önce en büyük **V**, eşitlikte en küçük **|D − S|**, yine eşitse en düşük basamak.
4. **Claim:** Limiti uygun olan emirler bu tek fiyattan **orantılı (pro-rata)** dolar, kalan tutar iade edilir. Sonuç iç bakiyeye yazılır; `withdraw` ile çekilir.

### Örnek defter (test 1)

| Alıcı | Limit | Miktar | | Satıcı | Limit | Miktar |
|:---:|:---:|:---:|---|:---:|:---:|:---:|
| A | $1,05 | 100 | | D | $0,98 | 60 |
| B | $1,02 | 50 | | E | $1,01 | 90 |
| C | $1,00 | 80 | | F | $1,04 | 70 |

➡️ Temizleme fiyatı **$1,01**, hacim **150**. A, B, D ve E tamamen dolar; C ile F'nin limiti uymadığı için emirlerinin tamamı iade edilir. **A, limiti $1,05 olsa da $1,01 öder.**

### Aynı saldırı Kalkan'da (`scripts/sandwich-batch.ts`, testnet)

Aynı tura şu emirler girer: 🤖 bot "önden alım" (AL 500 ≤ $1,02), 🙂 kurban (AL 990 ≤ $1,02), 🏦 piyasa yapıcı (SAT 3000 ≥ $1,00), 🤖 bot "arkadan satım" (SAT 500 ≥ $1,00).

Herkes **$1,00**'dan işlem görür. Bot aldığı fiyattan sattığı için **kârı $0**; kurban da limitinden ($1,02) ucuza alır.

Tur #2137691 işlemleri (maker satış · bot alış · kurban alış · bot satış · settle):
[0xececb259…](https://testnet.monadscan.com/tx/0xececb2595b32fcf5398c36dbb7e41414dba2efda3ca6df13f6785aa2e0421034) ·
[0xdebd407c…](https://testnet.monadscan.com/tx/0xdebd407ccaff8ec1820872a7c229341d1f3e124cb13cbf92d82c994c8d75a837) ·
[0x395f4de3…](https://testnet.monadscan.com/tx/0x395f4de3fba0118204b7bdb34253f00f1f9fb53eda4c0bfbf1c7dd651787d8a3) ·
[0xc9922248…](https://testnet.monadscan.com/tx/0xc9922248b58c1d3311c6c7577227273fd5d9a1fb4e55cb38fe335119caac4f32) ·
[0xccae5feb…](https://testnet.monadscan.com/tx/0xccae5feb562869a772861f86fff7c6705d2fb71a1e846e31ba88cbeebd4f8504)

---

## ⚡ Neden Monad?

| | |
|---|---|
| ⏱️ **Kısa blok süresi** | Testnette ölçtüğümüz blok süresi **~0,1–0,3 sn**. 40 blokluk bir tur ~10 saniye sürer. Ethereum'da tek blok 12 sn olduğundan tur çok daha uzun olur, kullanıcının fiyat riski artardı. |
| ⛓️ **Eşleştirme zincirde, aracı yok** | `settle` 21 basamağı tek işlemde tarar (~550–620k gas). Zincir dışı bir solver'a güvenmek gerekmez; CoW Swap gibi tasarımlardan farkı budur. |
| 🧵 **Paralel yürütmeye uygun depolama** | `placeOrder` token transferi yapmaz. Yalnızca çağıranın kendi emir slotunu (`orders[batch][user][side]`) ve seçtiği basamağın toplamını yazar. Aynı turdaki emirler yalnızca **aynı fiyat basamağını** seçtiklerinde ortak bir slota dokunur. |
| 📨 **`eth_sendRawTransactionSync`** | İşlem gönderilir ve makbuz aynı çağrıda alınır. Ölçülen makbuz süreleri çoğunlukla **150–900 ms**. Demo bu yüzden birkaç saniyede biter. |

---

## 🏗️ Mimari

```mermaid
flowchart TB
    subgraph WEB["🌐 Tarayıcı (Vite + React + viem)"]
        UI["İki mod · kaydırıcılar · canlı defter"]
        MM["İsteğe bağlı MetaMask paneli"]
    end
    subgraph VER["☁️ Vercel"]
        API["/api/demo<br/>bot · kurban · maker anahtarları<br/>(yalnızca ortam değişkeni)"]
    end
    subgraph CHAIN["⛓️ Monad Testnet"]
        BA["BatchAuction<br/>deposit · placeOrder · settle · claim · withdraw"]
        AMM["NaiveAMM (x·y=k)<br/>karşılaştırma havuzu"]
        T["MockToken tMON / tUSD"]
    end
    UI -- "▶ Çalıştır" --> API
    API -- "gerçek tx'ler" --> BA
    API -- "gerçek tx'ler" --> AMM
    UI -- "her 1,5 sn okuma<br/>(blok, defter, fiyat)" --> BA
    MM -- "kullanıcının kendi tx'leri" --> BA
    BA --- T
    AMM --- T
```

Kalkan AÇIK modunda API dört emri önceden imzalayıp **aynı anda yayınlar**, böylece hepsi aynı tura (çoğunlukla aynı bloğa) düşer. Tur kapanınca `settle` ve `claim`'leri gönderir, `Claimed` olaylarından botun kâr/zararını hesaplar. KAPALI modda saldırıdan sonra bir arbitrajcı AMM fiyatını $1,00'a geri çeker; böylece her ziyaretçi aynı başlangıçtan başlar.

---

## 📜 Kontratlar

Monad Testnet'te deploy edildi, **Sourcify / MonadVision'da verified**.

| Kontrat | Adres |
|---|---|
| **BatchAuction** (batchBlocks = 40) | [`0x683a3590a6f072b903d735b2c5376f9daed8fe6c`](https://testnet.monadvision.com/address/0x683a3590a6f072b903d735b2c5376f9daed8fe6c) |
| **NaiveAMM** | [`0xb47356434395f32d87c41224e7ea49487ff67ea3`](https://testnet.monadvision.com/address/0xb47356434395f32d87c41224e7ea49487ff67ea3) |
| **MockToken tMON** | [`0x5445b19bbcc3cbdc71254344ca7d316c6e3ccee1`](https://testnet.monadvision.com/address/0x5445b19bbcc3cbdc71254344ca7d316c6e3ccee1) |
| **MockToken tUSD** | [`0xaa2169778afc8f7df8a748d259cecba4015c45e8`](https://testnet.monadvision.com/address/0xaa2169778afc8f7df8a748d259cecba4015c45e8) |

---

## 🧪 Testler

`npx hardhat test`: **11 test geçiyor**.

| # | Test | Kanıtladığı |
|:---:|---|---|
| 1 | Örnek defter | Fiyat $1,01, hacim 150; C ve F'ye tam iade |
| 2 | Limit korur | Limiti $0,95 olan alıcı $1,01'lik turda dolmaz, parası tamamen iade edilir |
| 3 | Limitten ucuza öder | Limiti $1,05 olan alıcı $1,01 öder, fark iade edilir |
| 4 | Orantılı dolum | Talep 200, arz 150 → her alıcı %75 dolar |
| 5 | Kurallar | Tur kapanmadan settle yok; çift settle/claim yok; eşleşmeyen turda herkes iade alır |
| 6 | Kontrat borca düşmez | Tek sayılı miktarlarla tüm claim ve withdraw'lardan sonra bakiye yeterli (toz tamponu) |
| 7 | AMM sandviçi | Önden alım → kurban → arkadan satım ⇒ kurban kaybeder, bot kazanır |
| 8 | Kalkan sandviçi | Aynı niyetler tek turda ⇒ herkes aynı fiyattan, botun kârı ≤ 0 |
| 9 | Uçtan uca | deposit → emir → claim → withdraw ile cüzdan bakiyeleri doğru |
| + | Ek | `getDepth`, NaiveAMM (minOut, tek seferlik seed) |

---

## 🚀 Kurulum ve çalıştırma

Gereken: **Node 22+**, npm.

```bash
npm install
cp .env.example .env          # PRIVATE_KEY=0x... (test cüzdanı, içinde MON olsun)
npx hardhat test              # 11 test

# deploy + AMM seed + deployments/monadTestnet.json
npx hardhat run scripts/deploy.ts --network monadTestnet
npx hardhat verify --network monadTestnet <adres> <constructor argümanları>

npx hardhat run scripts/fund-accounts.ts   # bot/kurban/maker/trader test hesapları (.accounts.local.json, gitignore'da)
npx hardhat run scripts/topup-demo.ts      # demo hesaplarına bol test token + Kalkan bakiyesi
npx hardhat run scripts/sandwich-amm.ts    # AMM'de sahnelenmiş sandviç
npx hardhat run scripts/sandwich-batch.ts  # aynı niyetler Kalkan'da
ROUNDS=3 npx hardhat run scripts/crowd.ts  # kalabalık emir → canlı derinlik

node scripts/export-web.mjs                # ABI + adres + son sonuçları web'e kopyalar
cd web && npm install && npm run dev       # arayüz (yerelde /api/demo, .accounts.local.json anahtarlarıyla çalışır)
```

**Vercel:** Root Directory `web`, ortam değişkenleri `BOT_KEY`, `VICTIM_KEY`, `MAKER_KEY` (yalnızca testnet hesapları). GitHub'a her push otomatik deploy edilir.

Script'ler başlarken blok süresini ölçer (atlamak için `SKIP_MEASURE=1`). Public RPC'nin 20 istek/sn sınırı için istekler sıraya konur, 429'da tekrar denenir.

---

## ⚖️ Tasarım kararları ve sınırlar (dürüst liste)

- **Orantılı dolum, fiyat önceliği yok.** Temizleme fiyatında limiti uygun olan herkes aynı oranda dolar. Oran her zaman ≤ 1 olduğu için kenar durumu çıkmaz ve bir günde güvenle yazılabilir.
- **Yuvarlama:** Dolumlar aşağı yuvarlanır; alıcının ödediği yukarı, satıcının aldığı aşağı. Orantılı yuvarlama katılımcı sayısı kadar wei fark yaratabileceği için deploy'da kontrata 1 tMON + 1 tUSD **toz tamponu** konur.

| Sınır | Açıklama | Olası çözüm |
|---|---|---|
| 👀 Emirler açık | Bot, turun son bloğunda defteri görüp emir verebilir | commit–reveal (gizli emir) |
| 📈 Emir şişirme | Orantılı dolumda ihtiyacından büyük emir veren daha büyük pay alabilir | fiyat önceliği ya da teminat |
| 🎯 Fiyatı kaydırma | Bot kendi emirleriyle temizleme fiyatını kaydırabilir, ama o fiyattan kendisi de işlem görüp bedelini öder. "Bot her durumda 0 kâr eder" demiyoruz; ortadan kalkan şey **sıralama avantajına dayanan** sandviç | — |
| 📏 Sabit fiyat aralığı | $0,90–$1,10, 21 basamak | tur bazlı kayan aralık |
| 🧵 Paralellik ölçülmedi | Depolama düzeni paralel yürütmeye uygun tasarlandı; ölçülmüş hız kazancı olarak sunmuyoruz | benchmark |

**Testnet notları:** Monad gas *limitini* ücretlendirdiği için script'ler tahmin edilen gas'a yalnızca %15 pay ekler. Reserve-balance kuralı nedeniyle düşük bakiyeli hesaptan art arda yapılan değer transferleri geri dönebilir; `fund-accounts.ts` bu yüzden MON göndermeden önce birkaç blok bekler.

---

## 🔭 Sonraki adımlar

- [ ] Fiyat önceliği
- [ ] Commit–reveal (gizli) emirler
- [ ] Eşleşmeyen miktarı AMM'e yönlendirme
- [ ] `settle` çağırana keeper ödülü
- [ ] Tur bazlı kayan fiyat aralığı
- [ ] Emir iptali
- [ ] Paralel yürütme kazancının ölçülmesi

---

## 📁 Klasörler

```
contracts/    BatchAuction.sol  NaiveAMM.sol  MockToken.sol  (Ping.sol: deploy hattı denemesi)
test/         BatchAuction.test.ts  NaiveAMM.test.ts  Sandwich.test.ts  helpers.ts
scripts/      deploy · fund-accounts · topup-demo · sandwich-amm · sandwich-batch · crowd · balances · export-web
deployments/  monadTestnet.json  last-sandwich-*.json
web/          Vite + React + viem arayüzü
  ├─ api/demo.ts   cüzdansız demo (Vercel serverless)
  └─ src/          App.tsx (iki mod) · OrderPanel.tsx (MetaMask) · chain.ts
```

<div align="center">

**Hardhat 3 · Solidity 0.8.30 (`osaka`) · OpenZeppelin 5 · viem · React 19 · Vite · Vercel**

🥪 ➜ 🛡️

</div>
