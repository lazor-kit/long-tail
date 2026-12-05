# Long Tail quickstart

This project uses the bundled Long Tail TypeScript SDK. Run it in an empty folder with Node.js 22 or later. The default sample uses fixed market data and real passkey verification for paper orders.

## Get your first quote

```sh
npm install
npm run quote
```

`quote.mjs` uses `createMarketClient` or the sample market and calls `desk.getComparison()` without a wallet. The sample returns both routes, the reference price, the selected provider, and `quote: null`. A wallet is required to issue a signable quote.

## Add passkey approval

```sh
npm run dev
```

Open [http://localhost:4188](http://localhost:4188) in a browser with passkey support. Keep `localhost` as the relying-party hostname.

1. Select **Compare routes** with 5 USDC.
2. Select **Set up paper passkey**. The server registers a credential for `localhost` and issues a fresh, account-bound quote.
3. Select **Approve with passkey**. The browser signs the quote challenge and the server verifies it before returning a simulated receipt.
4. Try 980 USDC to see both sample routes exceed the 1% price limit.

`client.js` shows the browser flow. `server/api.ts` connects the endpoints to the SDK and `server/paper-passkeys.ts` verifies WebAuthn on the server. The local server keeps accounts, quotes and receipts in memory for the running session. The passkey flow uses the browser’s WebAuthn credential and requires no devnet funding.

For an existing LazorKit embedded wallet, pass its vault address as `wallet`, sign `quote.approvalMessage` with `useWallet().signMessage`, and send the signature and credential ID to `/api/approvals`. The bundled server also supports verifying LazorKit wallet signatures on devnet.

## Switch to live market data

Run `npm run quote:live` for a live comparison in the terminal or `npm run dev:live` for live comparisons in the browser. Both compare DFlow and Jupiter with the server’s market reference. The same price and freshness checks apply, so live results can differ from the sample.

Set `DFLOW_API_KEY`, `JUPITER_API_KEY`, `COINGECKO_API_KEY`, `COINGECKO_PLAN`, or `MAINNET_RPC_URL` in the server environment when needed. Vite also reads `.env.local`. Keep provider keys in the server environment.
