import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

function base64Url(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getFirebaseAccessToken(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })
  );

  const signingInput = `${header}.${claim}`;
  const sign = crypto.createSign('RSA-SHA256');
  sign.update(signingInput);
  sign.end();
  const signature = base64Url(sign.sign(sa.private_key));
  const jwt = `${signingInput}.${signature}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });

  const tokenJson = await tokenRes.json();
  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new Error(`FCM OAuth error: ${JSON.stringify(tokenJson)}`);
  }
  return tokenJson.access_token;
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { restaurantId, orderId, orderNumber, totalAmount, channelLabel } = body;

    if (!restaurantId) {
      return NextResponse.json({ success: false, error: 'restaurantId requerido.' }, { status: 400 });
    }

    const rawSa = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (!rawSa) {
      return NextResponse.json({
        success: true,
        skipped: true,
        reason: 'FIREBASE_SERVICE_ACCOUNT_JSON not configured yet',
      });
    }

    const sa: ServiceAccount = JSON.parse(rawSa);
    const supabaseAdmin = createAdminClient();

    const { data: tokens, error } = await supabaseAdmin
      .from('merchant_push_tokens')
      .select('id, fcm_token')
      .eq('restaurant_id', restaurantId)
      .eq('is_active', true);

    if (error || !tokens || tokens.length === 0) {
      return NextResponse.json({ success: true, sent: 0 });
    }

    const accessToken = await getFirebaseAccessToken(sa);
    const fcmUrl = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;
    const totalStr = Number(totalAmount || 0).toFixed(2);
    const orderTag = orderNumber ? `#${orderNumber}` : '';

    let sent = 0;
    const staleIds: string[] = [];

    await Promise.all(
      tokens.map(async (row: any) => {
        const res = await fetch(fcmUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              token: row.fcm_token,
              notification: {
                title: `🔔 Nuevo Pedido ${orderTag} · $${totalStr}`,
                body: `${channelLabel || 'Pedido online'} recibido. Toca para gestionar en Glubbi Empresas.`,
              },
              android: {
                priority: 'HIGH',
                notification: {
                  channel_id: 'glubbi_orders_alarm',
                  sound: 'caja',
                  default_vibrate_timings: true,
                  notification_priority: 'PRIORITY_MAX',
                },
              },
              data: {
                type: 'new_order',
                orderId: String(orderId || ''),
                restaurantId: String(restaurantId),
              },
            },
          }),
        });

        if (res.ok) {
          sent += 1;
        } else {
          const errJson = await res.json().catch(() => ({}));
          const status = errJson?.error?.status;
          if (status === 'NOT_FOUND' || status === 'INVALID_ARGUMENT') {
            staleIds.push(row.id);
          }
        }
      })
    );

    if (staleIds.length > 0) {
      await supabaseAdmin
        .from('merchant_push_tokens')
        .update({ is_active: false } as any)
        .in('id', staleIds);
    }

    return NextResponse.json({ success: true, sent, deactivated: staleIds.length });
  } catch (err: any) {
    console.error('FCM notify error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
