import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { verifyMerchantPin } from '@/lib/empresas-auth';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { restaurantId, pin, fcmToken, deviceName, platform = 'android' } = body;

    if (!restaurantId || !pin || !fcmToken) {
      return NextResponse.json(
        { success: false, error: 'restaurantId, pin y fcmToken son requeridos.' },
        { status: 400 }
      );
    }

    const rest = await verifyMerchantPin(String(restaurantId), String(pin));
    if (!rest) {
      return NextResponse.json({ success: false, error: 'No autorizado.' }, { status: 401 });
    }

    const supabaseAdmin = createAdminClient();
    const { error } = await supabaseAdmin
      .from('merchant_push_tokens')
      .upsert(
        {
          restaurant_id: rest.id,
          fcm_token: String(fcmToken),
          device_name: deviceName ? String(deviceName).slice(0, 100) : 'Dispositivo Móvil',
          platform: String(platform),
          is_active: true,
          last_seen_at: new Date().toISOString(),
        } as any,
        { onConflict: 'restaurant_id, fcm_token' }
      );

    if (error) throw error;
    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('Push token register error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const body = await request.json();
    const { restaurantId, pin, fcmToken } = body;

    const rest = await verifyMerchantPin(String(restaurantId || ''), String(pin || ''));
    if (!rest) {
      return NextResponse.json({ success: false, error: 'No autorizado.' }, { status: 401 });
    }

    const supabaseAdmin = createAdminClient();
    await supabaseAdmin
      .from('merchant_push_tokens')
      .update({ is_active: false } as any)
      .eq('restaurant_id', rest.id)
      .eq('fcm_token', String(fcmToken || ''));

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
