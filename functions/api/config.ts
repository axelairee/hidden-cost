// Tells the browser which Coingecko tier the server uses (so it can pace calls)
// and which Solana RPC to read from. No secrets are returned.

import { cgTarget, type CgEnv } from '../../src/server/cgFetch';

interface Env extends CgEnv {
  RPC_URL?: string;
}

export const onRequestGet: PagesFunction<Env> = async (ctx) => {
  const tier = cgTarget(ctx.env).tier;
  return Response.json({
    cgTier: tier,
    // The browser always reads Solana through /api/rpc: the public endpoint refuses browser
    // origins, and a private RPC key (RPC_URL) must stay on the server.
    rpc: '/api/rpc',
    privateRpc: Boolean(ctx.env.RPC_URL),
  });
};
