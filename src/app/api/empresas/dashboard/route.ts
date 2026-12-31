import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { verifyMerchantPin } from '@/lib/empresas-auth';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { restaurantId, pin } = body;

    const rest = await verifyMerchantPin(String(restaurantId || ''), String(pin || ''));
    if (!rest) {
      return NextResponse.json({ success: false, error: 'No autorizado.' }, { status: 401 });
    }

    const supabaseAdmin = createAdminClient();
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const [ordersRes, productsRes] = await Promise.all([
      supabaseAdmin
        .from('orders')
        .select('id, order_number, status, total_amount, payment_method, payment_status, table_id, notes, created_at, order_items(product_name, quantity, subtotal)')
        .eq('restaurant_id', rest.id)
        .gte('created_at', startOfDay.toISOString())
        .order('created_at', { ascending: false })
        .limit(50),
      supabaseAdmin
        .from('products')
        .select('id, name, base_price, is_available, image_url')
        .eq('restaurant_id', rest.id)
        .order('name'),
    ]);

    return NextResponse.json({
      success: true,
      restaurant: {
        id: rest.id,
        slug: rest.slug,
        name: rest.name,
        logo_url: rest.logo_url,
        is_active: rest.is_active !== false,
        is_shift_active: rest.is_shift_active !== undefined ? rest.is_shift_active !== false : rest.is_active !== false,
        billing_model: rest.billing_model || 'commission',
        commission_rate: Number(rest.commission_rate ?? 10),
        commission_debt: Number(rest.commission_debt ?? 0),
        max_debt_limit: Number(rest.max_debt_limit ?? 25),
        currency: rest.currency || 'USD',
      },
      orders: ordersRes.data || [],
      products: productsRes.data || [],
    });
  } catch (err: any) {
    console.error('Empresas dashboard error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json();
    const { restaurantId, pin, action, orderId, status, productId, isAvailable, isShiftActive } = body;

    const rest = await verifyMerchantPin(String(restaurantId || ''), String(pin || ''));
    if (!rest) {
      return NextResponse.json({ success: false, error: 'No autorizado.' }, { status: 401 });
    }

    const supabaseAdmin = createAdminClient();

    if (action === 'update_order_status' && orderId && status) {
      const updatePayload: any = { status, updated_at: new Date().toISOString() };
      if (status === 'delivered') {
        updatePayload.payment_status = 'paid';
      }
      const { error } = await supabaseAdmin
        .from('orders')
        .update(updatePayload)
        .eq('id', orderId)
        .eq('restaurant_id', rest.id);
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    if (action === 'toggle_product' && productId) {
      const { error } = await supabaseAdmin
        .from('products')
        .update({ is_available: Boolean(isAvailable) } as any)
        .eq('id', productId)
        .eq('restaurant_id', rest.id);
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    if (action === 'toggle_shift') {
      const { error } = await supabaseAdmin
        .from('restaurants')
        .update({ is_active: Boolean(isShiftActive) } as any)
        .eq('id', rest.id);
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ success: false, error: 'Acción inválida.' }, { status: 400 });
  } catch (err: any) {
    console.error('Empresas patch error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
