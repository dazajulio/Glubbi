'use client';

import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';

export default function LegacyReportsRedirect() {
  const router = useRouter();
  const params = useParams();
  const slug = typeof params?.slug === 'string' ? params.slug : '';

  useEffect(() => {
    if (slug) {
      router.replace(`/${slug}/gerente/reportes`);
    }
  }, [slug, router]);

  return null;
}
