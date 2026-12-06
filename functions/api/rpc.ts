// Proxy to Solana RPC: RPC_URL (a Pages secret, e.g. Helius) or the public mainnet endpoint.
// Only the two read-only methods the app uses are allowed.

interface Env {
  RPC_URL?: string;
}

const METHODS = new Set(['getSignaturesForAddress', 'getTransaction']);

export const onRequestPost: PagesFunction<Env> = async (ctx) => {
  const body = (await ctx.request.json().catch(() => null)) as { method?: string } | null;
  if (!body || Array.isArray(body) || !METHODS.has(body.method ?? '')) {
    return Response.json({ error: 'method not allowed' }, { status: 400 });
  }
  const res = await fetch(ctx.env.RPC_URL || 'https://api.mainnet-beta.solana.com', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return new Response(res.body, { status: res.status, headers: { 'content-type': 'application/json' } });
};
