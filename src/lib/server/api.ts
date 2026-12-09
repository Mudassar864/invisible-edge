import { NextRequest, NextResponse } from 'next/server';
import { UserDoc, getCurrentUser } from './auth';

export const json = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

export const fail = (error: string, status = 400) => json({ error }, status);

/**
 * Blocks cross-site form posts: state-changing requests must be JSON (which a plain
 * HTML form can't send) and, when the browser says where they come from, from this site.
 */
export function crossSite(req: NextRequest): boolean {
  if (req.method === 'GET' || req.method === 'HEAD') return false;
  const origin = req.headers.get('origin');
  if (origin) {
    const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
    try {
      if (new URL(origin).host !== host) return true;
    } catch {
      return true;
    }
  }
  const type = req.headers.get('content-type') || '';
  return req.method !== 'DELETE' && !type.includes('application/json');
}

export async function readJson(req: NextRequest): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    return body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  } catch {
    return {};
  }
}

type Guarded =
  | { user: UserDoc; error?: undefined }
  | { user?: undefined; error: NextResponse };

/** Signed-in user for an API route, or the error response to return. */
export async function requireUser(req: NextRequest, role?: 'admin'): Promise<Guarded> {
  if (crossSite(req)) return { error: fail('Cross-site request blocked.', 403) };
  const user = await getCurrentUser();
  if (!user) return { error: fail('Please sign in.', 401) };
  if (role === 'admin' && user.role !== 'admin') return { error: fail('Admins only.', 403) };
  return { user };
}
