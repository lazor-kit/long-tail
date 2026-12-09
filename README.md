# Long Tail by LazorKit

Long Tail is a TypeScript SDK for routing tokenized equity orders in your own Solana app. Quote Lab is its React demo. The SDK compares DFlow AMM and Jupiter Metis, checks quotes against a CoinGecko reference, and binds eligible paper orders to a passkey approval and simulated receipt.

[Open the hosted Quote Lab](https://longtail.lazorkit.com/) · [Download the standalone quickstart](https://longtail.lazorkit.com/quickstart/long-tail-starter.tgz)

## Try Quote Lab

1. Click **Try a sample quote**. Quote Lab loads a repeatable LULU comparison at 5 USDC and evaluates both sample routes against its **1.00% maximum premium**.
2. Click **Set up paper passkey**, then **Approve with passkey**. The hosted app uses native WebAuthn on its own domain. The server verifies the signing challenge and records a simulated receipt.
3. Click **980 USDC** to see both sample routes exceed the same limit. A blocked order has no signing payload. Sample receipts have their own paper balance.
4. Click **Back to live quotes**, choose a ticker and amount, then click **Get live quotes**. The live reference is the Solana token's market price in USD. Results depend on liquidity, reference freshness, and order size.

![Quote Lab with the integration and sample quote actions](docs/screenshots/demo-start.png)

## Quickstart from a fresh project

Use Node.js 22 or later. Click **Start integrating** in Quote Lab for the download and commands, or run the commands below in a terminal.

```sh
mkdir long-tail-quickstart && cd long-tail-quickstart &&
curl -fLO https://longtail.lazorkit.com/quickstart/long-tail-starter.tgz &&
tar -xzf long-tail-starter.tgz &&
npm install && npm run quote
```

The terminal prints a LULU comparison with both routes, `status: "ready"`, `selectedProvider: "dflow"`, and `quote: null`. This step uses sample market data and a guest order. The starter includes the SDK package, its browser and server code, and a README describing both flows.

```sh
npm run dev
```

Open [http://localhost:4188](http://localhost:4188) in a passkey-capable browser. Compare 5 USDC, set up a paper passkey, and approve to see a simulated receipt. Then compare 980 USDC to see both sample routes blocked at 1.00%. Keep `localhost` as the hostname for the passkey relying party. Run `npm run quote:live` or `npm run dev:live` in the starter to switch to live market data.

## Run the public repo locally

```sh
git clone https://github.com/lazor-kit/long-tail.git
cd long-tail
npm ci
npm test
npm run build
npm run preview
```

Open [http://localhost:4177](http://localhost:4177). The build also generates the downloadable quickstart under `apps/demo/dist/quickstart/`. Use `npm run dev` for hot reload. The live comparisons and paper passkeys work on this single origin. Provider keys can be set in `apps/demo/.env.local` using [the example configuration](apps/demo/.env.example). Set `APP_ORIGIN` if you use a different demo origin.

For the optional paymaster test, configure a devnet Kora endpoint as described under [Deploy to Vercel](#deploy-to-vercel). In **Developer tools**, connect a LazorKit embedded wallet, fund the vault with test SOL, and select **Run sponsored transfer**. The demo sends one lamport back to the paymaster and displays the verified fee payer, fee and Explorer link.

## How CoinGecko API is used

The live comparison uses CoinGecko on-chain data to price the Solana output mint and USDC in USD. For each route, the SDK divides the USD value of the same exact input by the provider's minimum output. It then compares that worst-case unit price with the reference. It selects the eligible route with the highest minimum output. The paper comparison uses swap quote amounts without network fees.

With a CoinGecko Analyst or Pro key, set the server-side `COINGECKO_API_KEY` to use CoinGecko's Onchain API. Set `COINGECKO_PLAN=demo` only for a Demo key. Public deployments without a CoinGecko key use a batched GeckoTerminal snapshot from CoinGecko. The demo identifies and links to the active reference provider. The DFlow developer endpoint and Jupiter's keyless Metis quotes work without router keys. Sample mode uses bundled data for repeatable testing. If the reference pool's five-minute window is quiet, the SDK checks its latest trade for the mint and then looks for another active pool for the same mint. The trade reference requires evidence from the last 15 minutes.

When the trade reference is stale or unavailable, Quote Lab can use the spot price of the designated [Orca LULU/USDC pool](https://www.geckoterminal.com/solana/pools/CSHcjToe7v7Z3fZeReoG2zdRSzSvqGNVufvLBXEtTSX5) or [Raydium USO/USDC pool](https://explorer.solana.com/address/GjkPpgKRki76BraFQJev5pWh7JE6cpRtnRUv8msL3vkH). It converts the spot price to USD with CoinGecko's USDC reference and checks the pool program, token pair, active liquidity and timestamp of the confirmed Solana slot. A spot reference expires after 90 seconds. The comparison and receipt identify the source, and the same 1.00% policy applies to both routes.

## How Solana is used

The token mints and their Scaled UI Amount multipliers come from Solana mainnet, where both routers obtain their AMM quotes. Jupiter's quote request selects the Metis router. Both providers receive the same input and output mints, exact input amount, and 50 bps slippage setting. The embedded-wallet verifier looks up the LazorKit vault authority on Solana devnet. The optional sponsored devnet transfer verifies Kora's fee payer against the confirmed Solana transaction.

Each paper account starts with 1,000 paper USDC. Local builds and the quickstart keep their ledger in memory. The hosted demo uses private Vercel Blob storage for persistence. Live mode uses real routes and token reference prices. Sample mode uses bundled inputs to exercise the same route policy and passkey verifier. Receipts, balances and equity fills are simulated in both modes.

The demo bundles its logos locally. Token and issuer marks come from the [xStocks asset metadata](https://docs.xstocks.fi/apis/openapi/assets/list_public_assets), [xStocks brand kit](https://docs.xstocks.fi/docs/media-and-brand-kit) and [Backpack asset catalog](https://eu.backpack.exchange/de/tokenized-stocks/assets). Integration marks come from [DFlow](https://dflow.net/), the [Jupiter developer docs](https://developers.jup.ag/docs/resources/brand-kit), the [CoinGecko and GeckoTerminal brand kit](https://brand.coingecko.com/resources/brand-kit) and the LazorKit workspace.

## Use the SDK

In an existing Node project, install `vendor/long-tail-sdk.tgz` from the downloaded quickstart with `npm install /path/to/long-tail-quickstart/vendor/long-tail-sdk.tgz`. Select **Copy integration prompt** in Quote Lab to hand the download link and steps to a coding assistant. **View LazorKit wallet examples** includes the wallet hook and verifier for existing apps.

`packages/sdk` builds to ESM with TypeScript declarations and no framework dependency. The demo consumes it as an npm workspace package. Call `createMarketClient()` with server-side credentials if available, and pass it to `createPaperDesk()` with a verifier that uses the connected wallet's public credential. The comparison contains both routes and its decision. An eligible decision includes the wallet-bound message to sign.

To preview live quotes before connecting a wallet, omit `wallet` when calling `getComparison()`. The response contains the comparison and `quote: null`. After connecting, request a fresh comparison with the vault address to obtain a signable quote.

```ts
const desk = createPaperDesk({ market: createMarketClient(), verifyApproval });
const { quote } = await desk.getComparison({ wallet: vaultAddress, symbol: 'AAPLx', usdc: '10' });
if (!quote) throw new Error('The comparison did not produce an eligible quote.');
const proof = await signWithPasskey(quote.approvalMessage);
const receipt = await desk.approve(quote.id, vaultAddress, proof);
const portfolio = desk.portfolio(vaultAddress);
```

The demo verifies its site-bound paper credentials through WebAuthn and its embedded LazorKit wallet signatures through `verifyWalletMessage`. Approval is tied to the quote and account. Expiry, price rules, and paper cash are checked on the server. Repeated approvals return the existing receipt.

```sh
npm test
npm run build
npm run preview
npm pack -w @lazorkit/long-tail
```

Preview serves the demo's market API, devnet RPC and paymaster proxy. The default origin and paymaster URL point to localhost for local development.

## Deploy to Vercel

Deploy from the repository root. `vercel.json` builds the npm workspace and serves the quote and approval API through a Node.js function. The two official production URLs use their own hostname as the passkey RP ID. On other Vercel projects, the default RP ID is the deployment hostname. For a custom domain, set `APP_ORIGIN` to the public HTTPS origin before registering passkeys. Keep that hostname stable across deployments.

Paper approval uses the app's WebAuthn credential. The optional devnet test uses a LazorKit embedded wallet on the same RP ID and a Solana devnet paymaster. Set `PAYMASTER_URL` to the devnet Kora endpoint, `PAYMASTER_FEE_PAYER` to its public signer address, and `PAYMASTER_API_KEY` as a server-only variable for protected signing methods. The demo proxy accepts the LazorKit devnet wallet-creation and passkey execution instructions with that fee payer.

Connect a private Vercel Blob store to the project to keep paper passkey public credentials, quotes and receipts across function invocations. Vercel supplies `BLOB_READ_WRITE_TOKEN` for the store. Production and preview use separate paths. Local development uses in-memory stores.

```sh
vercel link
vercel blob create-store long-tail-paper-ledger --access private --yes --environment production --environment preview
vercel deploy --prod
```

## Verification

On 4 December 2026, the hosted Quote Lab created an embedded passkey wallet on Solana devnet using its Vercel domain as the RP ID. Kora sponsored both wallet creation and the 1-lamport test transfer. Both transactions finalized. The transfer debited the vault by 1 lamport and charged the network fee of 10,000 lamports to `HwC28zRHfvjg193DYnQ9QHAA8NcEa9xovdRTmvJz4uju`.

- [Embedded wallet creation on Solana Explorer](https://explorer.solana.com/tx/j1AKpf2FBxepfwKkqgNjQnkavPVYf89qAdJe2ZNFfKBguJ7mp6nsuKHYZurRv4ELpK1LrRKqMVT2xiw2Puo8xNM?cluster=devnet)
- [Sponsored transfer and fee payer on Solana Explorer](https://explorer.solana.com/tx/2pYWxXnJq27okBW3U4ZYQja4iH1F7Emh8Fw3HghPcFpp3ifBZ5YNUAs4EoHQ1e7uZXefF5m5vNk67FKmuGAnbnKd?cluster=devnet)

On 4 December 2026 at 14:10 ICT, a built preview used a $139.64 Raydium spot reference for USO and the 1.00% maximum premium. At 5 USDC, DFlow AMM (+0.76%) and Jupiter Metis (+0.86%) both passed. A virtual WebAuthn passkey signed the DFlow quote, and the server verified it on devnet and recorded a simulated receipt. At 980 USDC, DFlow (+2.16%) and Jupiter (+1.90%) both returned live quotes above the cap. No signable quote was issued, and the paper balance was 995 USDC.

On 4 December 2026 at 13:44 ICT, the USO demo used one $139.86 CoinGecko reference and a 1.00% maximum premium. At 5 USDC, DFlow AMM (+0.28%) and Jupiter Metis (+0.38%) both passed. The passkey approved DFlow and the demo recorded a simulated receipt. At 980 USDC, both live quotes were approximately +1.75%, so the server issued no signable quote and kept the balance at 995 paper USDC.

Quote Lab was tested on 3 December 2026 at 13:50 ICT on a built preview with Chromium and a virtual WebAuthn passkey. Both LULU comparisons used the same $103.87 CoinGecko reference and the 1.00% maximum premium.

| Paper order | DFlow AMM premium | Jupiter Metis premium | Result |
| --- | ---: | ---: | --- |
| 5 USDC | +0.66% | +0.75% | DFlow selected, passkey verified, simulated receipt recorded |
| 980 USDC | +1.56% | +1.66% | Both routes exceeded the cap, no signable quote issued |

The passkey signed the selected route, mint and minimum amount of 0.047878 LULU. After both comparisons, the ledger showed one receipt and 995 paper USDC.

- [Quote Lab approval and receipt](docs/screenshots/quote-lab-approved.png)
- [Quote Lab with both live routes blocked](docs/screenshots/quote-lab-blocked.png)

On 3 December 2026, the built preview ran in Chromium with a virtual WebAuthn authenticator. A fresh devnet vault approved one live 10 USDC paper quote each for AAPLx, NVDAx, and SPYx. The portal showed the matching quote ID and asset for each signature. The server recorded three receipts, left 970 paper USDC, and returned the existing receipt and unchanged balance when each approval was replayed. This run used the public DFlow developer and GeckoTerminal endpoints.

- [Three verified paper receipts](docs/screenshots/three-passkey-receipts.png)

In a separate sponsored transfer test, a test vault returned one lamport to the devnet paymaster. The [finalized devnet transaction](https://explorer.solana.com/tx/3RZxRuLiUWLuv1hbT7V6SXCamnKu3A79eG91iVuNnmHMQY5w8npdhgJCtxD2xseVHdX1Br2stqiqfRcJfZH6Src3?cluster=devnet) shows 10,000 lamports in network fees, paid by the configured Kora fee payer.

## Long Tail submission scope

The new feature is the SDK and demo in this directory, built from 3 December 2026. LazorKit provides the pre-existing passkey and paymaster infrastructure. DFlow supplies AMM quotes for Solana tokenized assets. CoinGecko data is a required input to live quote validation. Demo data credits are shown on the quote and in the footer.
