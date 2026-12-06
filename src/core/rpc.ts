// Minimal Solana JSON-RPC client: the two read-only calls the report needs.

import type { RpcTransaction } from './types';

export interface SigInfo {
  signature: string;
  blockTime: number | null;
  err: unknown;
}

export class SolanaRpc {
  private last = 0;
  constructor(private url: string, private minGapMs = 150) {}

  private async call<T>(method: string, params: unknown[]): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const wait = this.last + this.minGapMs - Date.now();
      this.last = Math.max(Date.now(), this.last + this.minGapMs);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      const res = await fetch(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      if ((res.status === 429 || res.status >= 500) && attempt < 5) {
        await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
        continue;
      }
      const j: any = await res.json();
      if (j.error) {
        if (attempt < 3 && /rate|limit|busy/i.test(j.error.message)) {
          await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
          continue;
        }
        throw new Error(`${method}: ${j.error.message}`);
      }
      return j.result as T;
    }
  }

  signatures(address: string, limit: number, before?: string): Promise<SigInfo[]> {
    return this.call('getSignaturesForAddress', [address, { limit, ...(before ? { before } : {}) }]);
  }

  transaction(signature: string): Promise<RpcTransaction | null> {
    return this.call('getTransaction', [
      signature,
      { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'confirmed' },
    ]);
  }
}
