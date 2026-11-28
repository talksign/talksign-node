// Minimal server-side proxy so a browser can use EchoStream without seeing your key.
// Run with: npx tsx examples/proxy-server.ts   (Node 18+, TALKSIGN_API_KEY set)
// Add your own user authentication and per-user limits before using this in production.
import { createServer } from 'node:http';

const TALKSIGN = process.env.TALKSIGN_BASE_URL ?? 'https://api.talksign.co';
const KEY = process.env.TALKSIGN_API_KEY!;
const ALLOWED = new Set(['/talksign/v1/speech-to-sign/realtime', '/talksign/v1/avatars']);

createServer(async (req, res) => {
  const path = (req.url ?? '').split('?')[0]!;
  if (!ALLOWED.has(path)) return res.writeHead(404).end();
  // TODO: check your own session cookie here and rate-limit per user.
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const upstream = await fetch(TALKSIGN + path.replace(/^\/talksign/, ''), {
    method: req.method,
    headers: {
      Authorization: `Bearer ${KEY}`,
      'Content-Type': req.headers['content-type'] ?? 'application/json',
      ...(req.headers['idempotency-key'] ? { 'Idempotency-Key': String(req.headers['idempotency-key']) } : {}),
    },
    body: req.method === 'GET' ? undefined : Buffer.concat(chunks),
  });
  res.writeHead(upstream.status, { 'Content-Type': upstream.headers.get('content-type') ?? 'application/json' });
  res.end(Buffer.from(await upstream.arrayBuffer()));
}).listen(8787, () => console.log('proxy on http://localhost:8787/talksign'));
