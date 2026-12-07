# Long Tail hackathon demo script

Target runtime **2:35**, including the clicks. Read the narration in English.

Before recording, set up and connect a paper passkey in Quote Lab. Keep at least 10 paper USDC available. Recheck that AAPLx at 10 USDC is eligible and both LULU routes at 980 USDC exceed the 1% limit. Open the devnet transaction in a second tab and locate the fee payer. [Quote Lab](https://lazorkit-long-tail.vercel.app/) · [Kora transaction on Solana Explorer](https://explorer.solana.com/tx/2pYWxXnJq27okBW3U4ZYQja4iH1F7Emh8Fw3HghPcFpp3ifBZ5YNUAs4EoHQ1e7uZXefF5m5vNk67FKmuGAnbnKd?cluster=devnet)

## 0:00–0:20 · Introduce Long Tail

**On screen** — Show the top of Quote Lab and **Start integrating**.

> Long Tail by LazorKit is a TypeScript SDK for adding tokenized stock routing to a Solana app. Developers keep their own interface. The SDK compares routes, checks prices, and ties an eligible order to a passkey approval. This is Quote Lab, our reference app.

## 0:20–1:05 · Approve AAPLx at 10 USDC

**On screen** — Select **Apple · AAPLx**, enter **10 USDC**, and click **Get live quotes**. Point to the linked reference price and both route rows. Click **Approve with passkey**, complete the prompt, and open **View simulated receipt**.

> I’m requesting a ten USDC quote for AAPLx from DFlow and Jupiter. We compare each route’s worst-case price, based on its minimum output, with this linked reference. Quote Lab explains why the selected route passes. The passkey confirms this quote, including its minimum output. Here’s the simulated receipt for that approval.

## 1:05–1:40 · Block LULU at 980 USDC

**On screen** — Switch to **LULU**, enter **980 USDC**, and click **Get live quotes**. Point to the **1.00%** line, each route’s premium, and **Order blocked**.

> Now I’m quoting nine hundred and eighty USDC for LULU with the same one percent limit. Both routes cross the line. Quote Lab shows each premium and blocks the order before requesting a signature. An integrating app gets that decision and both quotes from the SDK.

## 1:40–2:12 · Verify Kora on Solana Explorer

**On screen** — Switch to the prepared Explorer tab. Show **Devnet**, the confirmed result, the **Fee Payer** account, and the transaction fee.

> This separate transaction shows the LazorKit embedded wallet and Kora on Solana devnet. The wallet sent one lamport. On Explorer, Kora is the fee payer, and the confirmed transfer shows a network fee of ten thousand lamports. The devnet transaction gives reviewers an on-chain record of the fee sponsorship.

## 2:12–2:35 · Show the SDK quickstart

**On screen** — Return to Quote Lab and click **Start integrating**. Show **Download starter** and the two quickstart steps.

> Start integrating opens a downloadable quickstart. Developers can run their first comparison from an empty folder, then add passkey approval in the same starter. That’s Long Tail by LazorKit.
