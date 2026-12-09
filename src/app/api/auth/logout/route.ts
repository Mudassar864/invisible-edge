import { NextRequest } from 'next/server';
import { destroySession } from '@/lib/server/auth';
import { crossSite, fail, json } from '@/lib/server/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (crossSite(req)) return fail('Cross-site request blocked.', 403);
  await destroySession();
  return json({ ok: true });
}
