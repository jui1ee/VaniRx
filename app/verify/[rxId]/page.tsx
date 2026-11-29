import VerifyClient from "./VerifyClient";

/**
 * Standalone pharmacist verification route.
 *
 * `force-dynamic` is essential here: Next.js 15 must never serve a cached
 * prescription state, otherwise a locked (DISPENSED) prescription could still
 * be served as ACTIVE from the cache.
 */
export const dynamic = "force-dynamic";

/** Route context for Next.js 15 dynamic segments. */
interface PageProps {
  params: Promise<{ rxId: string }>;
}

/** Server component that resolves the params and renders the client view. */
export default async function VerifyPage({ params }: PageProps) {
  const { rxId } = await params;
  return <VerifyClient rxId={rxId} />;
}
