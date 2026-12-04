# Long Tail by LazorKit

Long Tail is a TypeScript SDK for routing tokenized equity orders on Solana. Quote Lab is its React demo. It compares live DFlow AMM and Jupiter Metis quotes, applies a price policy using CoinGecko data, and verifies a LazorKit passkey signature before recording a simulated receipt.

[Open the hosted Quote Lab](https://lazorkit-long-tail.vercel.app/)

## Run the demo

Use Node 22 or later. To compare live quotes in a standalone checkout, run:

```sh
npm ci
npm run dev
```

Open [http://localhost:4177](http://localhost:4177). Live comparisons and paper passkeys are available from this single origin. For the optional sponsored devnet transfer, start the sibling local stack, copy the sample configuration, and restart the demo.

```sh
../local-stack/start.sh
cp apps/demo/.env.example apps/demo/.env.local
npm run dev
```

The local Kora paymaster listens on `8791`. Set `APP_ORIGIN` if you use a different demo origin. The app uses its own RP ID for both the paper passkey and the LazorKit embedded devnet wallet.

1. Choose **LULU · Lululemon**, select **5 USDC**, and select **Get live quotes**. The demo applies a **1.00% maximum premium** to both routes at every order size.
2. For an eligible comparison, select **Set up paper passkey**. The demo uses WebAuthn on its own origin and requests a fresh quote for this paper account. Check the route and minimum quantity, then select **Approve with passkey**. The server verifies the signed quote before recording a simulated receipt. The signing window is up to 90 seconds and requires a fresh reference price.
3. Switch to **980 USDC** and compare again. The route table shows the venues, expected and minimum quantities, worst-case unit price, and decision for both providers. After you compare a second size, the **Price impact** chart places the current and previous quotes against the same 1% ceiling. Recheck both sizes before recording because prices and liquidity are live.
4. For the optional paymaster test under **Developer tools**, select **Connect devnet wallet** to create or open a LazorKit embedded wallet. Fund the test vault with a small amount of devnet SOL. In this workspace, `../local-stack/fund.sh <vault-address> 0.001` uses the devnet test fee payer. **Run sponsored transfer** sends one lamport back to the paymaster. The demo reads the confirmed transaction and displays the verified fee payer, fee and Explorer link.

## How CoinGecko API is used

CoinGecko provides USD reference prices for both the output mint and USDC. For each route, the SDK divides the USD value of the same exact input by the provider's minimum output. It then compares that worst-case unit price with the reference. It selects the eligible route with the highest minimum output. The paper comparison uses swap quote amounts without network fees.

API keys stay on the demo server. With no keys, the demo uses the DFlow developer endpoint, Jupiter's keyless Metis quotes, and a batched GeckoTerminal snapshot from CoinGecko. If the reference pool's five-minute window is quiet, the SDK checks its latest trade for the mint and then looks for another active pool for the same mint. The trade reference requires evidence from the last 15 minutes.

When the USO trade reference is stale or unavailable, Quote Lab can use the spot price of its designated [Raydium USO/USDC pool](https://explorer.solana.com/address/GjkPpgKRki76BraFQJev5pWh7JE6cpRtnRUv8msL3vkH), converted to USD with CoinGecko's USDC reference. It checks the pool program, token pair, active liquidity and the timestamp of the confirmed Solana slot. A spot reference expires after 90 seconds. The comparison and receipt identify the source, and the same 1.00% policy applies to both routes.

## How Solana is used

The token mints and their Scaled UI Amount multipliers come from Solana mainnet, where both routers obtain their AMM quotes. Jupiter's quote request selects the Metis router. Both providers receive the same input and output mints, exact input amount, and 50 bps slippage setting. Passkey verification looks up the LazorKit vault authority on Solana devnet. The optional sponsored devnet transfer verifies Kora's fee payer against the confirmed Solana transaction.

The demo server's ledger is in memory and starts each vault at 1,000 paper USDC. A restart clears the trade history. Routes and reference prices use live data. Receipts, balances and equity fills are simulated.

The demo bundles its logos locally. Token and issuer marks come from the [xStocks asset metadata](https://docs.xstocks.fi/apis/openapi/assets/list_public_assets), [xStocks brand kit](https://docs.xstocks.fi/docs/media-and-brand-kit) and [Backpack asset catalog](https://eu.backpack.exchange/de/tokenized-stocks/assets). Integration marks come from [DFlow](https://dflow.net/), the [Jupiter developer docs](https://developers.jup.ag/docs/resources/brand-kit), the [CoinGecko and GeckoTerminal brand kit](https://brand.coingecko.com/resources/brand-kit) and the LazorKit workspace.

## Use the SDK

Select **Copy integration prompt** in the demo to pass the integration steps and reference file paths to a coding assistant. The optional **View TypeScript examples** panel includes the React hook and server code.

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

The demo implements the verifier in `apps/demo/server/api.ts` using LazorKit's `verifyWalletMessage`. Approval is tied to the quote and vault. Expiry, price rules, and paper cash are checked on the server. Repeated approvals return the existing receipt.

```sh
npm test
npm run build
npm run preview
npm pack -w @lazorkit/long-tail
```

For a local production-bundle preview, set `apps/demo/.env.local` before building. Preview uses the demo server's market API, devnet RPC and paymaster proxy. Its loopback defaults are for local development.

## Deploy to Vercel

Deploy from the repository root. `vercel.json` builds the npm workspace and serves the quote and approval API through a Node.js function. On Vercel, the default production RP ID is the production hostname. For a custom domain, set `APP_ORIGIN` to the public HTTPS origin before registering passkeys. Keep that hostname stable across deployments.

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

- [Demo start and supported assets](docs/screenshots/demo-start.png)
- [Three verified paper receipts](docs/screenshots/three-passkey-receipts.png)

In a separate sponsored transfer test, a test vault returned one lamport to the devnet paymaster. The [finalized devnet transaction](https://explorer.solana.com/tx/3RZxRuLiUWLuv1hbT7V6SXCamnKu3A79eG91iVuNnmHMQY5w8npdhgJCtxD2xseVHdX1Br2stqiqfRcJfZH6Src3?cluster=devnet) shows 10,000 lamports in network fees, paid by the configured Kora fee payer.

## Long Tail submission scope

The new feature is the SDK and demo in this directory, built from 3 December 2026. LazorKit provides the pre-existing passkey and paymaster infrastructure. DFlow supplies AMM quotes for Solana tokenized assets. CoinGecko is a required input to quote validation. Demo data credits are shown on the quote and in the footer.
