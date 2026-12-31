import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { GLUBBI_ID } from '@/lib/supabase/client';
// import { stripe } from '@/lib/stripe'; // In a real app we'd use stripe

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { items, restaurantId, tableId, customer, paymentMethod, total, deliveryFee = 0, fromGlubbi = false } = body;

    const supabaseAdmin = createAdminClient();
    const targetRestaurantId = restaurantId || GLUBBI_ID;
    const commissionBase = Math.max(0, Number(total || 0) - Number(deliveryFee || 0));

    // 0. Check restaurant billing model & commission debt limit (safe if columns not yet migrated)
    let commissionRate = 0;
    let commissionAmount = 0;
    try {
      const { data: restData } = await supabaseAdmin
        .from('restaurants')
        .select('is_active, billing_model, commission_rate, commission_debt, max_debt_limit')
        .eq('id', targetRestaurantId)
        .maybeSingle() as any;

      if (restData) {
        if (restData.is_active === false) {
          return NextResponse.json(
            { success: false, error: 'Este comercio no está disponible en este momento.' },
            { status: 403 }
          );
        }
        const model = restData.billing_model || 'commission';
        const isOnlineOrder = tableId === 'delivery' || tableId === 'takeaway';
        const appliesCommission = model === 'commission' && isOnlineOrder;

        if (appliesCommission) {
          const debt = Number(restData.commission_debt || 0);
          const limit = Number(restData.max_debt_limit ?? 25);
          if (limit > 0 && debt >= limit) {
            return NextResponse.json(
              { success: false, error: 'El comercio ha alcanzado temporalmente su límite operativo. Contacta al local.' },
              { status: 403 }
            );
          }
          commissionRate = Number(restData.commission_rate ?? 10);
          commissionAmount = Number(((commissionBase * commissionRate) / 100).toFixed(2));
        }
      }
    } catch (_) {
      // Fallback gracefully if migration columns are pending
    }

    // 1. Upsert customer
    let customerId = null;
    if (customer && customer.email) {
      const { data: custData, error: custErr } = await supabaseAdmin
        .from('customers')
        .upsert({
          restaurant_id: targetRestaurantId,
          email: customer.email,
          name: customer.name,
          phone: customer.phone,
          last_visit_at: new Date().toISOString()
        } as any, { onConflict: 'restaurant_id, email' })
        .select('id')
        .single() as any;
        
      if (custData) {
        customerId = custData.id;
      }
    }

    // 2. Create Order
    // Generate simple order number
    const orderNumber = Math.floor(100 + Math.random() * 900).toString();

    const { data: order, error: orderError } = await supabaseAdmin
      .from('orders')
      .insert({
        restaurant_id: targetRestaurantId,
        table_id: tableId,
        customer_id: customerId,
        order_number: parseInt(orderNumber),
        status: 'pending',
        total_amount: total,
        payment_status: paymentMethod === 'cash' ? 'pending' : 'paid',
        payment_method: paymentMethod,
        notes: customer && customer.name ? `[Cliente: ${customer.name}]` : null
      } as any)
      .select('id, order_number')
      .single() as any;

    if (orderError) throw orderError;

    // 3. Create Order Items
    const orderItems = items.map((item: any) => ({
      order_id: order.id,
      product_id: item.product.id,
      quantity: item.quantity,
      unit_price: item.unitPrice,
      subtotal: item.subtotal,
      modifiers_snapshot: item.selectedModifiers || []
    }));

    const { error: itemsError } = await supabaseAdmin
      .from('order_items')
      .insert(orderItems as any);

    if (itemsError) throw itemsError;

    // Notificación Push FCM para Glubbi Empresas (best-effort)
    try {
      const origin = new URL(request.url).origin;
      fetch(`${origin}/api/empresas/notify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          restaurantId: targetRestaurantId,
          orderId: order.id,
          orderNumber: order.order_number,
          totalAmount: total,
          channelLabel: tableId === 'delivery' ? 'Delivery' : tableId === 'takeaway' ? 'Para Llevar' : 'En Mesa QR',
        }),
      }).catch(() => {});
    } catch {
      // ignore push errors
    }

    // Simulate Stripe payment intent creation if needed
    let clientSecret = null;
    if (paymentMethod === 'stripe') {
      // In real implementation:
      // const paymentIntent = await stripe.paymentIntents.create({
      //   amount: Math.round(total * 100),
      //   currency: 'usd',
      //   metadata: { orderId: order.id }
      // });
      // clientSecret = paymentIntent.client_secret;
      
      clientSecret = 'dummy_client_secret_for_demo';
    }

    return NextResponse.json({ 
      success: true, 
      orderId: order.id, 
      orderNumber: order.order_number,
      commissionRate,
      commissionAmount,
      clientSecret 
    });

  } catch (error: any) {
    console.error('Checkout error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}
