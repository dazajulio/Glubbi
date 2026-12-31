-- ============================================================================
-- GLUBBI EMPRESAS (FASE 2) — TOKENS PUSH FCM PARA COMERCIOS
-- Ejecutar en: https://supabase.com/dashboard/project/oxjbswrcdhlbifgsnhll/sql/new
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.merchant_push_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  fcm_token TEXT NOT NULL,
  device_name TEXT,
  platform TEXT NOT NULL DEFAULT 'android',
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, fcm_token)
);

CREATE INDEX IF NOT EXISTS idx_merchant_push_tokens_restaurant_active
  ON public.merchant_push_tokens (restaurant_id, is_active);

-- RLS habilitado desde el origen (acceso vía service_role desde /api/empresas/*)
ALTER TABLE public.merchant_push_tokens ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'merchant_push_tokens'
      AND policyname = 'Members can view own merchant push tokens'
  ) THEN
    CREATE POLICY "Members can view own merchant push tokens"
      ON public.merchant_push_tokens
      FOR SELECT
      TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.restaurant_members rm
          WHERE rm.restaurant_id = merchant_push_tokens.restaurant_id
            AND rm.user_id = auth.uid()
            AND rm.is_active = true
        )
      );
  END IF;
END $$;
