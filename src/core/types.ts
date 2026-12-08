// Shapes of the Solana RPC data we read (jsonParsed encoding) and of our results.

export interface RpcTokenBalance {
  accountIndex: number;
  mint: string;
  owner?: string;
  uiTokenAmount: { amount: string; decimals: number; uiAmountString?: string };
}

export interface RpcInstruction {
  programId: string;
  program?: string;
  parsed?: { type?: string; info?: Record<string, unknown> } | string;
  data?: string;
  accounts?: string[];
}

export interface RpcTransaction {
  slot: number;
  blockTime: number | null;
  version?: number | 'legacy';
  transaction: {
    signatures: string[];
    message: {
      accountKeys: { pubkey: string; signer: boolean; writable: boolean }[];
      instructions: RpcInstruction[];
    };
  };
  meta: {
    err: unknown;
    fee: number;
    preBalances: number[];
    postBalances: number[];
    preTokenBalances?: RpcTokenBalance[];
    postTokenBalances?: RpcTokenBalance[];
    innerInstructions?: { index: number; instructions: RpcInstruction[] }[];
    logMessages?: string[];
    computeUnitsConsumed?: number;
  } | null;
}

/** One side of a swap, in token units (not raw). */
export interface Leg {
  mint: string;
  amount: number;
  decimals: number;
}

export interface Swap {
  signature: string;
  slot: number;
  blockTime: number;
  wallet: string;
  sold: Leg;
  bought: Leg;
  /** True when the wallet paid the transaction fee. */
  feePayer: boolean;
  /** Fees in lamports. All zero when the wallet did not pay. */
  baseFeeLamports: number;
  priorityFeeLamports: number;
  /** SOL sent to Jito tip accounts. */
  tipLamports: number;
  /** Other SOL that left the wallet and is not part of the swap (app or bot fees). */
  otherSolLamports: number;
  /** Refundable rent for token accounts opened (+) or closed (-) in this tx. Not a cost. */
  rentLamports: number;
  /** Named programs, in call order: aggregator or app first, then DEXes. */
  route: string[];
  /** Top-level program that started the swap (the app or aggregator), if known. */
  via: string | null;
  /** State of the single pool that filled the swap, read from this transaction, when it can be proven. */
  pool?: PoolState;
}

/**
 * Reserves of the pool just before the swap, from the transaction's own balances.
 * Only set for constant-product pools (Pump.fun bonding curve, PumpSwap, Raydium AMM/CPMM)
 * after checking that the pool's in and out amounts follow x·y = k.
 */
export interface PoolState {
  kind: 'curve' | 'amm';
  /** The pool account (bonding curve, or the owner of the pool's token vaults). */
  account: string;
  dex: string;
  /** The token priced (not SOL or USDC) and the token it is quoted in. */
  mint: string;
  quote: string;
  /** Reserves used for the price, in token units (virtual reserves for a bonding curve). */
  preToken: number;
  preQuote: number;
  /** Real quote-token liquidity in the pool before the swap. */
  realQuote: number;
}

export type SkipReason =
  | 'failed'
  | 'no-swap'
  | 'multi-asset'
  | 'swap-and-send'
  | 'no-meta';
