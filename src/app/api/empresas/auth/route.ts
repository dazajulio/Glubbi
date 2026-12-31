import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const slug = String(body.slug || '').trim().toLowerCase();
    const pin = String(body.pin || '').trim();

    if (!slug || !pin) {
      return NextResponse.json(
        { success: false, error: 'Ingresa el identificador (slug) del comercio y tu PIN.' },
        { status: 400 }
      );
    }

    const supabaseAdmin = createAdminClient();
    const { data: rest, error } = await supabaseAdmin
      .from('restaurants')
      .select('id, slug, name, logo_url, is_active, is_shift_active, admin_pin, super_admin_password, billing_model, commission_rate, commission_debt, max_debt_limit, currency')
      .eq('slug', slug)
      .maybeSingle() as any;

    if (error || !rest) {
      return NextResponse.json(
        { success: false, error: 'No encontramos un comercio con ese identificador.' },
        { status: 404 }
      );
    }

    const validPin =
      (rest.admin_pin && pin === String(rest.admin_pin)) ||
      (rest.super_admin_password && pin === String(rest.super_admin_password));

    if (!validPin) {
      return NextResponse.json(
        { success: false, error: 'PIN incorrecto. Verifica e intenta de nuevo.' },
        { status: 401 }
      );
    }

    return NextResponse.json({
      success: true,
      restaurant: {
        id: rest.id,
        slug: rest.slug,
        name: rest.name,
        logo_url: rest.logo_url,
        is_active: rest.is_active !== false,
        is_shift_active: rest.is_shift_active !== false,
        billing_model: rest.billing_model || 'commission',
        commission_rate: Number(rest.commission_rate ?? 10),
        commission_debt: Number(rest.commission_debt ?? 0),
        max_debt_limit: Number(rest.max_debt_limit ?? 25),
        currency: rest.currency || 'USD',
      },
    });
  } catch (err: any) {
    console.error('Empresas auth error:', err);
    return NextResponse.json({ success: false, error: 'Error interno de autenticación.' }, { status: 500 });
  }
}
