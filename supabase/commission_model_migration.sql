-- ============================================================================
-- GLUBBI — FASE 1: MODELO 100% COMISIÓN ($0/MES + % POR OPERACIÓN)
-- ============================================================================
-- Ejecutar en el SQL Editor de Supabase Dashboard (idempotente).
-- ============================================================================

-- 1. Nuevas columnas en public.restaurants
ALTER TABLE public.restaurants
  ADD COLUMN IF NOT EXISTS billing_model TEXT NOT NULL DEFAULT 'commission',
  ADD COLUMN IF NOT EXISTS commission_rate NUMERIC(5,2) NOT NULL DEFAULT 10.00,
  ADD COLUMN IF NOT EXISTS wallet_balance NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS commission_debt NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS max_debt_limit NUMERIC(12,2) NOT NULL DEFAULT 25.00;

-- 2. Nuevas columnas en public.orders
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS platform_commission_rate NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS platform_commission_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS delivery_fee_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS order_source TEXT NOT NULL DEFAULT 'direct',
  ADD COLUMN IF NOT EXISTS commission_settled BOOLEAN NOT NULL DEFAULT false;

-- 3. Libro contable de comisiones y recargas (wallet_transactions)
CREATE TABLE IF NOT EXISTS public.wallet_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN ('commission_debit', 'commission_reversal', 'recharge', 'settlement', 'bonus')),
  amount NUMERIC(12,2) NOT NULL,
  description TEXT,
  reference TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wallet_transactions_restaurant_id
  ON public.wallet_transactions (restaurant_id, created_at DESC);

ALTER TABLE public.wallet_transactions ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'wallet_transactions' AND policyname = 'Members can view own wallet transactions'
  ) THEN
    CREATE POLICY "Members can view own wallet transactions"
      ON public.wallet_transactions
      FOR SELECT
      USING (
        EXISTS (
          SELECT 1 FROM public.restaurant_members rm
          WHERE rm.restaurant_id = wallet_transactions.restaurant_id
            AND rm.user_id = auth.uid()
            AND rm.is_active = true
        )
      );
  END IF;
END $$;

-- 4. Trigger BEFORE INSERT en orders: calcula automáticamente la comisión de Glubbi (Mesa QR = 0%, Plan Pro = 0%, Plan Socio = 10% online sin delivery)
CREATE OR REPLACE FUNCTION public.calculate_order_commission_before_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_billing_model TEXT;
  v_commission_rate NUMERIC(5,2);
  v_commission_base NUMERIC(12,2);
  v_is_online_order BOOLEAN;
BEGIN
  SELECT billing_model, commission_rate
    INTO v_billing_model, v_commission_rate
  FROM public.restaurants
  WHERE id = NEW.restaurant_id;

  v_commission_base := GREATEST(0, COALESCE(NEW.total_amount, 0) - COALESCE(NEW.delivery_fee_amount, 0));
  v_is_online_order := (
    NEW.table_id IS NULL
    OR COALESCE(NEW.notes, '') ILIKE '%[Origen: Delivery]%'
    OR COALESCE(NEW.notes, '') ILIKE '%[Origen: Retiro en Local]%'
  );

  IF COALESCE(v_billing_model, 'commission') = 'commission'
     AND v_is_online_order
     AND COALESCE(v_commission_rate, 0) > 0 THEN
    NEW.platform_commission_rate := v_commission_rate;
    NEW.platform_commission_amount := ROUND((v_commission_base * v_commission_rate / 100.0), 2);
  ELSE
    NEW.platform_commission_rate := 0.00;
    NEW.platform_commission_amount := 0.00;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_calculate_commission ON public.orders;
CREATE TRIGGER trg_orders_calculate_commission
  BEFORE INSERT ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.calculate_order_commission_before_insert();

-- 5. Trigger AFTER INSERT en orders: registra el débito en wallet_transactions y actualiza commission_debt
CREATE OR REPLACE FUNCTION public.record_order_commission_after_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF COALESCE(NEW.platform_commission_amount, 0) > 0 THEN
    INSERT INTO public.wallet_transactions (restaurant_id, order_id, type, amount, description)
    VALUES (
      NEW.restaurant_id,
      NEW.id,
      'commission_debit',
      NEW.platform_commission_amount,
      'Comisión (' || NEW.platform_commission_rate || '%) por orden #' || COALESCE(NEW.order_number::TEXT, LEFT(NEW.id::TEXT, 8))
    );

    UPDATE public.restaurants
    SET commission_debt = COALESCE(commission_debt, 0) + NEW.platform_commission_amount
    WHERE id = NEW.restaurant_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_record_commission ON public.orders;
CREATE TRIGGER trg_orders_record_commission
  AFTER INSERT ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.record_order_commission_after_insert();

-- 6. Trigger AFTER UPDATE en orders: reversa la comisión si la orden pasa de pending a cancelled
CREATE OR REPLACE FUNCTION public.reverse_order_commission_on_cancel()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF OLD.status = 'pending' AND NEW.status = 'cancelled' AND COALESCE(NEW.platform_commission_amount, 0) > 0 THEN
    INSERT INTO public.wallet_transactions (restaurant_id, order_id, type, amount, description)
    VALUES (
      NEW.restaurant_id,
      NEW.id,
      'commission_reversal',
      NEW.platform_commission_amount,
      'Reverso de comisión por cancelación de orden #' || COALESCE(NEW.order_number::TEXT, LEFT(NEW.id::TEXT, 8))
    );

    UPDATE public.restaurants
    SET commission_debt = GREATEST(0, COALESCE(commission_debt, 0) - NEW.platform_commission_amount)
    WHERE id = NEW.restaurant_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_reverse_commission_on_cancel ON public.orders;
CREATE TRIGGER trg_orders_reverse_commission_on_cancel
  AFTER UPDATE OF status ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.reverse_order_commission_on_cancel();
