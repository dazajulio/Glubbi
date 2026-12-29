import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { buildCheckoutUrl } from '@/lib/lemonsqueezy';
import { resend } from '@/lib/resend';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

// Only initialize if env vars are present (fails open to prevent operational disruption)
const redis = process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
  ? new Redis({
      url: process.env.UPSTASH_REDIS_REST_URL,
      token: process.env.UPSTASH_REDIS_REST_TOKEN,
    })
  : null;

const ratelimit = redis
  ? new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(3, '1 m'), // 3 requests per minute per IP
    })
  : null;

function slugify(text: string): string {
  return text
    .toString()
    .toLowerCase()
    .normalize('NFD') // remove accents
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '-') // replace spaces with hyphens
    .replace(/[^\w\-]+/g, '') // remove all non-word chars
    .replace(/\-\-+/g, '-') // replace multiple hyphens with single hyphen
    .replace(/^-+/, '') // trim leading hyphen
    .replace(/-+$/, ''); // trim trailing hyphen
}

export async function POST(request: Request) {
  try {
    // 0. Rate Limiting (Mitigation A)
    if (ratelimit) {
      const ip = request.headers.get('x-forwarded-for') ?? '127.0.0.1';
      const { success } = await ratelimit.limit(ip);
      if (!success) {
        return NextResponse.json(
          { success: false, error: 'Demasiados intentos de registro. Por favor, intenta de nuevo en un minuto.' },
          { status: 429 }
        );
      }
    }

    const body = await request.json();
    const {
      restaurantName,
      contactName,
      email,
      password,
      phone,
      address,
      instagram,
      facebook,
      tiktok,
      glubbi_type,
      glubbi_category,
      manualPayment,
      paymentReference,
      couponId,
      billingCycle,
      referral_source,
      team_code,
      plan_type,
      registrationMode,
      is_cgm_member,
      cgm_member_code,
    } = body;

    const isAnnual = billingCycle === 'annual';
    const basePlanPrice = isAnnual ? 490.00 : 49.00;
    const renewalDays = isAnnual ? 365 : 30;
    const isCgm = Boolean(is_cgm_member || plan_type === 'cgm');
    const isHybridPro = !isCgm && (plan_type === 'hybrid_pro' || registrationMode === 'hybrid_pro');
    const isCommissionModel = !isCgm && !isHybridPro && (plan_type === 'commission' || registrationMode === 'commission');
    const cleanCgmCode = (cgm_member_code || '').trim().toUpperCase();

    // Validation
    if (!restaurantName || !contactName || !email || !password || !phone || !address) {
      return NextResponse.json(
        { success: false, error: 'Faltan campos requeridos.' },
        { status: 400 }
      );
    }

    if (isCgm && !cleanCgmCode) {
      return NextResponse.json(
        { success: false, error: 'Debes ingresar tu código de afiliado a la Cámara Gastronómica de Mérida.' },
        { status: 400 }
      );
    }

    const supabaseAdmin = createAdminClient();

    // 1. Pre-validate: Check if email exists by querying auth via listUsers (compatible with all Supabase versions)
    try {
      const { data: usersPage } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 });
      if (usersPage?.users) {
        const emailTaken = usersPage.users.some(
          (u: any) => u.email?.toLowerCase() === email.toLowerCase()
        );
        if (emailTaken) {
          return NextResponse.json(
            { success: false, error: 'Este correo electrónico ya está registrado. Si eres el propietario, intenta iniciar sesión o contacta a soporte@glubbi.app.' },
            { status: 400 }
          );
        }
      }
    } catch (_) {
      // If listUsers fails for any reason, continue — the createUser call below will catch duplicates
    }

    // 1.5 Pre-validate Coupon: If coupon is INICIOGLUBBI, ensure this email has not redeemed it before
    if (couponId) {
      try {
        const { data: cData } = await supabaseAdmin
          .from('coupons')
          .select('id, code, discount_percentage')
          .eq('id', couponId)
          .maybeSingle() as any;

        if (cData && cData.code === 'INICIOGLUBBI') {
          const { data: prevRedemption } = await supabaseAdmin
            .from('team_sales')
            .select('id')
            .eq('email', email.trim().toLowerCase())
            .eq('code_used', 'INICIOGLUBBI')
            .maybeSingle();

          if (prevRedemption) {
            return NextResponse.json(
              { success: false, error: 'El cupón de bienvenida INICIOGLUBBI ya fue utilizado por este correo electrónico previamente. Solo se permite 1 uso por nuevo registro.' },
              { status: 400 }
            );
          }
        }
      } catch (err) {
        console.error('Error pre-validating coupon email:', err);
      }
    }

    // 2. Generate unique slug
    let baseSlug = slugify(restaurantName);
    if (!baseSlug || baseSlug.length < 3) {
      baseSlug = 'restaurant';
    }

    // Ensure it matches the slug format: ^[a-z0-9][a-z0-9-]*[a-z0-9]$
    baseSlug = baseSlug.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');

    let slug = baseSlug;
    let isUnique = false;
    let counter = 0;

    while (!isUnique) {
      const checkSlug = counter === 0 ? slug : `${slug}-${counter}`;
      const { data } = await supabaseAdmin
        .from('restaurants')
        .select('id')
        .eq('slug', checkSlug)
        .maybeSingle() as any;

      if (!data) {
        slug = checkSlug;
        isUnique = true;
      } else if (isCommissionModel) {
        await resend.emails.send({
          from: 'Glubbi <onboarding@glubbi.app>',
          to: 'soporte@glubbi.app',
          subject: `🎉 Nuevo Registro Gratis ($0/mes · Comisión 10%) - ${restaurantName}`,
          html: `<p><strong>Local:</strong> ${restaurantName}</p><p><strong>Cliente:</strong> ${contactName}</p><p><strong>Email:</strong> ${email}</p><p><strong>Teléfono:</strong> ${phone}</p><p><strong>Modalidad:</strong> $0/mes + 10% comisión por venta concretada</p>`
        });

        await resend.emails.send({
          from: 'Glubbi Soporte <soporte@glubbi.app>',
          to: email,
          subject: `¡Tu tienda ya está activa en Glubbi, ${restaurantName}!`,
          html: `
            <div style="font-family: Arial, sans-serif; color: #333; max-width: 600px; margin: 0 auto; line-height: 1.6;">
              <h2 style="color: #FF6B00;">¡Hola ${contactName}!</h2>
              <p>Bienvenido al ecosistema Glubbi. Tu comercio <strong>${restaurantName}</strong> ha sido activado con éxito bajo nuestro plan <strong>$0/mes (sin mensualidades fijas)</strong>: solo pagas una comisión del <strong>10%</strong> por cada venta completada.</p>
              <p style="text-align: center; margin: 30px 0;">
                <a href="https://www.glubbi.app/${slug}/gerente" style="background-color: #FF6B00; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px; display: inline-block;">Acceder al Panel de Glubbi</a>
              </p>
              <p style="margin-top: 30px; font-size: 14px;">¡Muchos éxitos en tus ventas!<br><strong>El equipo de Glubbi</strong></p>
            </div>
          `
        });
      } else {
        counter++;
      }
    }

    // 3. Create user in Supabase Auth using Admin Client (bypassing confirmation)
    const { data: authUser, error: authError } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });

    if (authError) {
      console.error('Auth User creation error:', authError);
      // Normalize error message to always show friendly Spanish
      const isDuplicate = authError.message?.toLowerCase().includes('already registered') ||
                          authError.message?.toLowerCase().includes('already been registered') ||
                          authError.message?.toLowerCase().includes('email address is already');
      const friendlyError = isDuplicate
        ? 'Este correo electrónico ya está registrado. Intenta iniciar sesión o usa otro correo.'
        : `Error de Supabase Auth: ${authError.message}`; // Temporal para debug
      return NextResponse.json(
        { success: false, error: friendlyError },
        { status: 400 }
      );
    }

    const userId = authUser.user.id;

    // 3. Insert Restaurant (with multi-tier fallback for schema compatibility)
    let newRestaurantId = '';
    let insertedRest: any = null;

    // Payload 1: Full payload with all optional and recent columns
    const fullPayload = {
      name: restaurantName,
      slug,
      phone,
      address,
      contact_name: contactName,
      instagram: instagram || null,
      facebook: facebook || null,
      tiktok: tiktok || null,
      brand_color_primary: '#FF6B00',
      brand_color_secondary: '#1A1A2E',
      is_active: true,
      billing_model: isHybridPro ? 'hybrid_pro' : (isCommissionModel ? 'commission' : 'subscription'),
      commission_rate: (isCommissionModel || isHybridPro) ? 10.00 : 0.00,
      subscription_type: isCgm ? 'camara_gastronomica' : (isCommissionModel ? 'commission' : (isHybridPro ? 'hybrid_pro' : 'pago_movil')),
      subscription_status: 'active',
      subscription_renews_at: (isCgm || isCommissionModel) ? null : new Date(Date.now() + renewalDays * 24 * 60 * 60 * 1000).toISOString(),
      is_cgm_member: isCgm,
      cgm_member_code: isCgm ? cleanCgmCode : null,
      glubbi_type: glubbi_type || 'Restaurantes',
      glubbi_category: glubbi_category || 'Comida',
      payment_methods: (manualPayment || isCgm) && paymentReference ? [{
        id: isCgm ? 'convenio-cgm-registro' : 'manual-pm-registro',
        type: isCgm ? 'convenio_cgm' : 'pago_movil',
        reference: paymentReference
      }] : null
    };

    // Payload 2: Standard payload with core subscription columns
    const standardPayload = {
      name: restaurantName,
      slug,
      phone,
      address,
      brand_color_primary: '#FF6B00',
      brand_color_secondary: '#1A1A2E',
      is_active: true,
      billing_model: isHybridPro ? 'hybrid_pro' : (isCommissionModel ? 'commission' : 'subscription'),
      commission_rate: (isCommissionModel || isHybridPro) ? 10.00 : 0.00,
      subscription_type: isCgm ? 'camara_gastronomica' : (isCommissionModel ? 'commission' : (isHybridPro ? 'hybrid_pro' : 'pago_movil')),
      subscription_status: 'active',
      subscription_renews_at: (isCgm || isCommissionModel) ? null : new Date(Date.now() + renewalDays * 24 * 60 * 60 * 1000).toISOString(),
      is_cgm_member: isCgm,
      cgm_member_code: isCgm ? cleanCgmCode : null,
      payment_methods: (manualPayment || isCgm) && paymentReference ? [{
        id: isCgm ? 'convenio-cgm-registro' : 'manual-pm-registro',
        type: isCgm ? 'convenio_cgm' : 'pago_movil',
        reference: paymentReference
      }] : null
    };

    // Payload 3: Minimal essential payload (base table columns only)
    const minimalPayload = {
      name: restaurantName,
      slug,
      phone,
      address,
      brand_color_primary: '#FF6B00',
      brand_color_secondary: '#1A1A2E',
      is_active: true
    };

    // Attempt 1: Full payload
    const { data: resFull, error: errFull } = await supabaseAdmin
      .from('restaurants')
      .insert(fullPayload as any)
      .select()
      .single() as any;

    if (!errFull && resFull) {
      insertedRest = resFull;
      newRestaurantId = resFull.id;
    } else {
      console.warn('Full restaurant insert failed, trying standard payload:', errFull?.message);
      
      // Attempt 2: Standard payload
      const { data: resStd, error: errStd } = await supabaseAdmin
        .from('restaurants')
        .insert(standardPayload as any)
        .select()
        .single() as any;

      if (!errStd && resStd) {
        insertedRest = resStd;
        newRestaurantId = resStd.id;
      } else if (isCommissionModel) {
        await resend.emails.send({
          from: 'Glubbi <onboarding@glubbi.app>',
          to: 'soporte@glubbi.app',
          subject: `🎉 Nuevo Registro Gratis ($0/mes · Comisión 10%) - ${restaurantName}`,
          html: `<p><strong>Local:</strong> ${restaurantName}</p><p><strong>Cliente:</strong> ${contactName}</p><p><strong>Email:</strong> ${email}</p><p><strong>Teléfono:</strong> ${phone}</p><p><strong>Modalidad:</strong> $0/mes + 10% comisión por venta concretada</p>`
        });

        await resend.emails.send({
          from: 'Glubbi Soporte <soporte@glubbi.app>',
          to: email,
          subject: `¡Tu tienda ya está activa en Glubbi, ${restaurantName}!`,
          html: `
            <div style="font-family: Arial, sans-serif; color: #333; max-width: 600px; margin: 0 auto; line-height: 1.6;">
              <h2 style="color: #FF6B00;">¡Hola ${contactName}!</h2>
              <p>Bienvenido al ecosistema Glubbi. Tu comercio <strong>${restaurantName}</strong> ha sido activado con éxito bajo nuestro plan <strong>$0/mes (sin mensualidades fijas)</strong>: solo pagas una comisión del <strong>10%</strong> por cada venta completada.</p>
              <p style="text-align: center; margin: 30px 0;">
                <a href="https://www.glubbi.app/${slug}/gerente" style="background-color: #FF6B00; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px; display: inline-block;">Acceder al Panel de Glubbi</a>
              </p>
              <p style="margin-top: 30px; font-size: 14px;">¡Muchos éxitos en tus ventas!<br><strong>El equipo de Glubbi</strong></p>
            </div>
          `
        });
      } else {
        console.warn('Standard restaurant insert failed, trying minimal payload:', errStd?.message);
        
        // Attempt 3: Minimal payload
        const { data: resMin, error: errMin } = await supabaseAdmin
          .from('restaurants')
          .insert(minimalPayload as any)
          .select()
          .single() as any;

        if (errMin || !resMin) {
          console.error('All restaurant insert attempts failed:', errMin);
          // Clean up created auth user if restaurant creation fails completely
          await supabaseAdmin.auth.admin.deleteUser(userId);
          return NextResponse.json(
            { success: false, error: `Error al crear el restaurante en base de datos: ${errMin?.message || 'Error desconocido'}` },
            { status: 500 }
          );
        }

        insertedRest = resMin;
        newRestaurantId = resMin.id;
      }
    }

    // 4. Create Restaurant Member linkage
    const { error: memberError } = await supabaseAdmin
      .from('restaurant_members')
      .insert({
        restaurant_id: newRestaurantId,
        user_id: userId,
        role: 'owner',
        display_name: contactName,
        is_active: true,
      } as any);

    if (memberError) {
      console.error('Restaurant Member creation error:', memberError);
      // Clean up restaurant and auth user if linkage fails
      await supabaseAdmin.from('restaurants').delete().eq('id', newRestaurantId);
      await supabaseAdmin.auth.admin.deleteUser(userId);
      
      return NextResponse.json(
        { success: false, error: `Error al asociar el usuario al restaurante: ${memberError.message}` },
        { status: 500 }
      );
    }

    // 4.5 Register Coupon Redemption if exists
    if (couponId) {
      try {
        const { data: couponData } = await supabaseAdmin.from('coupons').select('id, discount_percentage, current_uses, max_uses').eq('id', couponId).single() as any;
        if (couponData && (!couponData.max_uses || couponData.current_uses < couponData.max_uses)) {
          const discountApplied = Number((basePlanPrice * (couponData.discount_percentage / 100)).toFixed(2));
          await supabaseAdmin.from('coupon_redemptions').insert({
            coupon_id: couponId,
            restaurant_id: newRestaurantId,
            discount_applied: discountApplied
          } as any);
          // Increment uses count
          await (supabaseAdmin.from('coupons') as any).update({
            current_uses: (couponData.current_uses || 0) + 1
          }).eq('id', couponId);
        }
      } catch (err) {
        console.error('Error redeeming coupon:', err);
      }
    }

    // 4.6 Record Team Sale / Referral Tracking
    try {
      let teamMemberName = null;
      let teamMemberId = null;

      const codeUpper = (team_code || '').trim().toUpperCase();
      if (codeUpper) {
        const { data: member } = await supabaseAdmin
          .from('team_members')
          .select('id, name')
          .eq('code', codeUpper)
          .maybeSingle() as any;

        if (member) {
          teamMemberId = member.id;
          teamMemberName = member.name;
        }
      }

      await supabaseAdmin.from('team_sales').insert({
        team_member_id: teamMemberId,
        team_member_name: teamMemberName || (codeUpper ? `Agente (${codeUpper})` : null),
        code_used: codeUpper || (isCgm ? `CGM:${cleanCgmCode}` : null),
        restaurant_name: restaurantName,
        restaurant_slug: slug,
        contact_name: contactName,
        email,
        payment_method: isCgm ? 'CONVENIO CGM' : (isCommissionModel ? 'COMISION 0/MES' : (manualPayment ? 'PAGO MOVIL' : 'LEMON')),
        amount: (isCgm || isCommissionModel) ? 0.00 : basePlanPrice,
        referral_source: isCgm ? 'Cámara Gastronómica de Mérida' : (referral_source || 'Desconocido'),
        status: 'completed'
      } as any);
    } catch (teamSaleErr) {
      console.error('Error inserting team sale:', teamSaleErr);
    }

    // 5. Construir URL de checkout de Lemon Squeezy con datos del restaurante (solo si no es pago manual, convenio CGM ni modelo $0/mes)
    if (!manualPayment && !isCgm && !isCommissionModel) {
      let checkoutUrl = '';

      if (isAnnual || process.env.NEXT_PUBLIC_LEMONSQUEEZY_CHECKOUT_URL) {
        checkoutUrl = buildCheckoutUrl({
          email,
          restaurantId: newRestaurantId,
          slug,
          billingCycle: isAnnual ? 'annual' : 'monthly',
        });
      } else if (isCommissionModel) {
        await resend.emails.send({
          from: 'Glubbi <onboarding@glubbi.app>',
          to: 'soporte@glubbi.app',
          subject: `🎉 Nuevo Registro Gratis ($0/mes · Comisión 10%) - ${restaurantName}`,
          html: `<p><strong>Local:</strong> ${restaurantName}</p><p><strong>Cliente:</strong> ${contactName}</p><p><strong>Email:</strong> ${email}</p><p><strong>Teléfono:</strong> ${phone}</p><p><strong>Modalidad:</strong> $0/mes + 10% comisión por venta concretada</p>`
        });

        await resend.emails.send({
          from: 'Glubbi Soporte <soporte@glubbi.app>',
          to: email,
          subject: `¡Tu tienda ya está activa en Glubbi, ${restaurantName}!`,
          html: `
            <div style="font-family: Arial, sans-serif; color: #333; max-width: 600px; margin: 0 auto; line-height: 1.6;">
              <h2 style="color: #FF6B00;">¡Hola ${contactName}!</h2>
              <p>Bienvenido al ecosistema Glubbi. Tu comercio <strong>${restaurantName}</strong> ha sido activado con éxito bajo nuestro plan <strong>$0/mes (sin mensualidades fijas)</strong>: solo pagas una comisión del <strong>10%</strong> por cada venta completada.</p>
              <p style="text-align: center; margin: 30px 0;">
                <a href="https://www.glubbi.app/${slug}/gerente" style="background-color: #FF6B00; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px; display: inline-block;">Acceder al Panel de Glubbi</a>
              </p>
              <p style="margin-top: 30px; font-size: 14px;">¡Muchos éxitos en tus ventas!<br><strong>El equipo de Glubbi</strong></p>
            </div>
          `
        });
      } else {
        // If env var is missing, return error before sending email
        // We don't delete the user here, but we should inform them to use Pago Movil or contact support
        return NextResponse.json({
          success: false,
          error: 'El pago con tarjeta no está disponible en este momento por falta de configuración. Por favor, selecciona Pago Móvil o contacta a soporte.'
        }, { status: 400 });
      }

      // 6. Send Internal Admin Email (Lemon Squeezy)
      try {
        await resend.emails.send({
          from: 'Glubbi <onboarding@glubbi.app>',
          to: 'soporte@glubbi.app',
          subject: `🚀 Nuevo Registro SaaS (Lemon) - ${restaurantName}`,
          html: `<p><strong>Local:</strong> ${restaurantName}</p><p><strong>Cliente:</strong> ${contactName}</p><p><strong>Email:</strong> ${email}</p><p><strong>Teléfono:</strong> ${phone}</p><p><strong>Método de Pago:</strong> Tarjeta (Lemon Squeezy)</p>`
        });

        // Send Welcome Email to Customer
        await resend.emails.send({
          from: 'Glubbi Soporte <soporte@glubbi.app>',
          to: email,
          subject: `Bienvenido a Glubbi, ${restaurantName}`,
          html: `
            <div style="font-family: Arial, sans-serif; color: #333; max-width: 600px; margin: 0 auto; line-height: 1.6;">
              <h2 style="color: #FF6B00;">¡Hola ${contactName}!</h2>
              <p>Bienvenido al ecosistema Glubbi. Tu restaurante <strong>${restaurantName}</strong> ha sido registrado exitosamente en nuestra plataforma.</p>
              <p>Puedes acceder a tu panel administrativo oficial de forma segura desde el siguiente botón:</p>
              <p style="text-align: center; margin: 30px 0;">
                <a href="https://www.glubbi.app/${slug}/gerente" style="background-color: #FF6B00; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px; display: inline-block;">Acceder al Panel de Glubbi</a>
              </p>
              <hr style="border: none; border-top: 1px solid #eee; margin: 30px 0;">
              <div style="background-color: #f9fafb; padding: 15px; border-radius: 8px; font-size: 13px; color: #555;">
                <h3 style="margin-top: 0; color: #333; font-size: 14px;">📄 Acuerdo de Uso y Términos del Servicio</h3>
                <p>Por motivos de transparencia y seguridad jurídica, hemos adjuntado nuestro Acuerdo de Uso Oficial aplicable a todos los comercios afiliados.</p>
                <p><strong>Cláusula Legal:</strong> <i>La recepción de este correo electrónico, sumado a tu primer inicio de sesión (Log In) y el uso continuo de la plataforma, constituye una firma digital vinculante y la aceptación total e irrevocable de todos los términos, condiciones y políticas descritas en nuestro Acuerdo de Uso.</i></p>
                <p style="text-align: center; margin-top: 15px;">
                  <a href="https://www.glubbi.app/legal/acuerdo-de-uso" target="_blank" style="color: #FF6B00; font-weight: bold; text-decoration: underline;">Leer el Acuerdo de Uso Legal</a>
                </p>
              </div>
              <p style="margin-top: 30px; font-size: 14px;">¡Muchos éxitos en tus ventas!<br><strong>El equipo de Glubbi</strong></p>
            </div>
          `
        });
      } catch (emailErr) {
        console.error('Error sending emails:', emailErr);
      }

      return NextResponse.json({
        success: true,
        slug,
        checkoutUrl,
        restaurantId: newRestaurantId
      });
    }

    // 6. Send Internal Admin Email & Customer Email (Manual Payment or CGM)
    try {
      if (isCgm) {
        await resend.emails.send({
          from: 'Glubbi <onboarding@glubbi.app>',
          to: 'soporte@glubbi.app',
          subject: `🏛️ Nuevo Registro SaaS (Convenio Cámara Gastronómica) - ${restaurantName}`,
          html: `<p><strong>Local:</strong> ${restaurantName}</p><p><strong>Cliente:</strong> ${contactName}</p><p><strong>Email:</strong> ${email}</p><p><strong>Teléfono:</strong> ${phone}</p><p><strong>Afiliación:</strong> Cámara Gastronómica de Mérida</p><p><strong>Código de Afiliado CGM:</strong> ${cleanCgmCode}</p>`
        });

        await resend.emails.send({
          from: 'Glubbi Soporte <soporte@glubbi.app>',
          to: email,
          subject: `Bienvenido a Glubbi por Convenio Cámara Gastronómica, ${restaurantName}`,
          html: `
            <div style="font-family: Arial, sans-serif; color: #333; max-width: 600px; margin: 0 auto; line-height: 1.6;">
              <h2 style="color: #FF6B00;">¡Hola ${contactName}!</h2>
              <p>Bienvenido al ecosistema Glubbi. Tu restaurante <strong>${restaurantName}</strong> ha sido registrado exitosamente bajo el convenio institucional con la <strong>Cámara Gastronómica de Mérida</strong>.</p>
              <div style="background-color: #ecfdf5; border: 1px solid #a7f3d0; padding: 12px 16px; border-radius: 8px; margin: 15px 0;">
                <p style="margin: 0; color: #065f46; font-weight: bold;">🏛️ Beneficio de Afiliación Activo</p>
                <p style="margin: 5px 0 0 0; color: #047857; font-size: 13px;">Código de Afiliado registrado: <strong>${cleanCgmCode}</strong>. Tu suscripción mensual está 100% bonificada por convenio mientras mantengas tu membresía activa.</p>
              </div>
              <p>Puedes acceder a tu panel administrativo oficial de forma segura desde el siguiente botón:</p>
              <p style="text-align: center; margin: 30px 0;">
                <a href="https://www.glubbi.app/${slug}/gerente" style="background-color: #FF6B00; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px; display: inline-block;">Acceder al Panel de Glubbi</a>
              </p>
              <hr style="border: none; border-top: 1px solid #eee; margin: 30px 0;">
              <div style="background-color: #f9fafb; padding: 15px; border-radius: 8px; font-size: 13px; color: #555;">
                <h3 style="margin-top: 0; color: #333; font-size: 14px;">📄 Acuerdo de Uso y Términos del Servicio</h3>
                <p>Por motivos de transparencia y seguridad jurídica, hemos adjuntado nuestro Acuerdo de Uso Oficial aplicable a todos los comercios afiliados.</p>
                <p><strong>Cláusula Legal:</strong> <i>La recepción de este correo electrónico, sumado a tu primer inicio de sesión (Log In) y el uso continuo de la plataforma, constituye una firma digital vinculante y la aceptación total e irrevocable de todos los términos, condiciones y políticas descritas en nuestro Acuerdo de Uso.</i></p>
                <p style="text-align: center; margin-top: 15px;">
                  <a href="https://www.glubbi.app/legal/acuerdo-de-uso" target="_blank" style="color: #FF6B00; font-weight: bold; text-decoration: underline;">Leer el Acuerdo de Uso Legal</a>
                </p>
              </div>
              <p style="margin-top: 30px; font-size: 14px;">¡Muchos éxitos en tus ventas!<br><strong>El equipo de Glubbi</strong></p>
            </div>
          `
        });
      } else if (isCommissionModel) {
        await resend.emails.send({
          from: 'Glubbi <onboarding@glubbi.app>',
          to: 'soporte@glubbi.app',
          subject: `🎉 Nuevo Registro Gratis ($0/mes · Comisión 10%) - ${restaurantName}`,
          html: `<p><strong>Local:</strong> ${restaurantName}</p><p><strong>Cliente:</strong> ${contactName}</p><p><strong>Email:</strong> ${email}</p><p><strong>Teléfono:</strong> ${phone}</p><p><strong>Modalidad:</strong> $0/mes + 10% comisión por venta concretada</p>`
        });

        await resend.emails.send({
          from: 'Glubbi Soporte <soporte@glubbi.app>',
          to: email,
          subject: `¡Tu tienda ya está activa en Glubbi, ${restaurantName}!`,
          html: `
            <div style="font-family: Arial, sans-serif; color: #333; max-width: 600px; margin: 0 auto; line-height: 1.6;">
              <h2 style="color: #FF6B00;">¡Hola ${contactName}!</h2>
              <p>Bienvenido al ecosistema Glubbi. Tu comercio <strong>${restaurantName}</strong> ha sido activado con éxito bajo nuestro plan <strong>$0/mes (sin mensualidades fijas)</strong>: solo pagas una comisión del <strong>10%</strong> por cada venta completada.</p>
              <p style="text-align: center; margin: 30px 0;">
                <a href="https://www.glubbi.app/${slug}/gerente" style="background-color: #FF6B00; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px; display: inline-block;">Acceder al Panel de Glubbi</a>
              </p>
              <p style="margin-top: 30px; font-size: 14px;">¡Muchos éxitos en tus ventas!<br><strong>El equipo de Glubbi</strong></p>
            </div>
          `
        });
      } else {
        await resend.emails.send({
          from: 'Glubbi <onboarding@glubbi.app>',
          to: 'soporte@glubbi.app',
          subject: `💰 Nuevo Registro SaaS (Pago Móvil) - ${restaurantName}`,
          html: `<p><strong>Local:</strong> ${restaurantName}</p><p><strong>Cliente:</strong> ${contactName}</p><p><strong>Email:</strong> ${email}</p><p><strong>Teléfono:</strong> ${phone}</p><p><strong>Método de Pago:</strong> Pago Móvil (Validar manual)</p><p><strong>Detalles Pago:</strong> ${paymentReference}</p>`
        });

        // Send Welcome Email to Customer
        await resend.emails.send({
          from: 'Glubbi Soporte <soporte@glubbi.app>',
          to: email,
          subject: `Bienvenido a Glubbi, ${restaurantName}`,
          html: `
            <div style="font-family: Arial, sans-serif; color: #333; max-width: 600px; margin: 0 auto; line-height: 1.6;">
              <h2 style="color: #FF6B00;">¡Hola ${contactName}!</h2>
              <p>Bienvenido al ecosistema Glubbi. Tu restaurante <strong>${restaurantName}</strong> ha sido registrado exitosamente en nuestra plataforma.</p>
              <p>Puedes acceder a tu panel administrativo oficial de forma segura desde el siguiente botón:</p>
              <p style="text-align: center; margin: 30px 0;">
                <a href="https://www.glubbi.app/${slug}/gerente" style="background-color: #FF6B00; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px; display: inline-block;">Acceder al Panel de Glubbi</a>
              </p>
              <p style="font-size: 13px; color: #666; background-color: #fff3e0; padding: 10px; border-left: 3px solid #FF6B00;">
                <strong>Plan Pro / Corporativo (${isAnnual ? 'Anual - $490/año' : 'Mensual - $49/mes'}):</strong> Tu suscripción está activa con 0% de comisión en tu enlace directo y QR. Nuestro equipo validará el reporte de pago en breve.
              </p>
              <hr style="border: none; border-top: 1px solid #eee; margin: 30px 0;">
              <div style="background-color: #f9fafb; padding: 15px; border-radius: 8px; font-size: 13px; color: #555;">
                <h3 style="margin-top: 0; color: #333; font-size: 14px;">📄 Acuerdo de Uso y Términos del Servicio</h3>
                <p>Por motivos de transparencia y seguridad jurídica, hemos adjuntado nuestro Acuerdo de Uso Oficial aplicable a todos los comercios afiliados.</p>
                <p><strong>Cláusula Legal:</strong> <i>La recepción de este correo electrónico, sumado a tu primer inicio de sesión (Log In) y el uso continuo de la plataforma, constituye una firma digital vinculante y la aceptación total e irrevocable de todos los términos, condiciones y políticas descritas en nuestro Acuerdo de Uso.</i></p>
                <p style="text-align: center; margin-top: 15px;">
                  <a href="https://www.glubbi.app/legal/acuerdo-de-uso" target="_blank" style="color: #FF6B00; font-weight: bold; text-decoration: underline;">Leer el Acuerdo de Uso Legal</a>
                </p>
              </div>
              <p style="margin-top: 30px; font-size: 14px;">¡Muchos éxitos en tus ventas!<br><strong>El equipo de Glubbi</strong></p>
            </div>
          `
        });
      }
    } catch (emailErr) {
      console.error('Error sending emails:', emailErr);
    }

    // Manual payment => return success immediately without checkout URL
    return NextResponse.json({
      success: true,
      slug,
      restaurantId: newRestaurantId
    });

  } catch (error: any) {
    console.error('Registration API error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Error interno del servidor.' },
      { status: 500 }
    );
  }
}
