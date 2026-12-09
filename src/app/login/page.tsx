import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import AuthForm from '@/components/auth/AuthForm';
import { adminExists, getCurrentUser } from '@/lib/server/auth';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Sign in — Invisible Edge' };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string }>;
}) {
  if (await getCurrentUser()) redirect('/');
  const setup = !(await adminExists());
  const { mode } = await searchParams;
  return <AuthForm setup={setup} initialMode={mode === 'signup' ? 'signup' : 'signin'} />;
}
