import { createWallet } from "./wallet.js";

const wallet = createWallet({ seed: "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about" });

export const payout = (address, amount) => wallet.send(address, amount);
