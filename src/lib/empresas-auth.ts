import { createAdminClient } from '@/lib/supabase/admin';

export async function verifyMerchantPin(restaurantId: string, pin: string) {
  if (!restaurantId || !pin) return null;
  const supabaseAdmin = createAdminClient();
  const { data: rest } = await supabaseAdmin
    .from('restaurants')
    .select('*')
    .eq('id', restaurantId)
    .maybeSingle() as any;

  if (!rest) return null;

  const valid =
    (rest.admin_pin && pin === String(rest.admin_pin)) ||
    (rest.super_admin_password && pin === String(rest.super_admin_password));

  return valid ? rest : null;
}
