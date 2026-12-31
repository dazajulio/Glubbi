import { ShieldCheck, Sparkles } from 'lucide-react';
import Link from 'next/link';

const PLANS = [
  {
    id: 'commission',
    badge: '$0 Costo Fijo',
    name: 'Plan Socio Inicial',
    price: '0',
    period: '/mes',
    subLabel: '0% en Mesa QR · 10% online (sin delivery)',
    tagline: 'Ideal para emprendedores y comercios que arrancan sin riesgo ni mensualidades.',
    cta: 'COMENZAR GRATIS',
    href: '/register',
    highlight: false,
    features: [
      '0% de comisión en consumo en Mesa (QR / Mesero)',
      '10% solo en pedidos online (Delivery/Retiro, sin envío)',
      'Kitchen Display System (KDS) en tiempo real',
      'Zonas de delivery propio en mapa (PostGIS)',
      'Pago Móvil (BCV), Zelle, TDC y Efectivo',
      'Reportes financieros y Cierre de Caja WhatsApp',
    ],
  },
  {
    id: 'hybrid_pro',
    badge: 'Más Rentable en Volumen',
    name: 'Plan Pro / Corporativo',
    price: '49',
    period: '/mes',
    subLabel: 'o $490/año (2 meses gratis) · 0% en TODO',
    tagline: 'Para restaurantes consolidados, cadenas y distribuidoras que protegen su margen.',
    cta: 'ELEGIR PLAN PRO',
    href: '/register?plan=pro',
    highlight: true,
    features: [
      '0% de comisión en TODOS los canales (Mesa, Directo y App)',
      'El 100% de tus ventas queda neto para tu negocio',
      'Todo el ecosistema KDS, CRM y Reportes ilimitados',
      'Agente de Crecimiento con IA (Upselling y Retención)',
      'Ideal para distribuidoras y alto volumen de ventas',
      'Soporte prioritario por WhatsApp y Email',
    ],
  },
];

export function Pricing() {
  return (
    <section id="precios" className="py-24 bg-slate-50 border-t border-slate-100">
      <div className="max-w-5xl mx-auto px-6">
        <div className="text-center mb-16">
          <div className="inline-flex items-center gap-2 bg-orange-50 text-orange-600 px-4 py-1.5 rounded-full text-xs font-bold mb-6 border border-orange-100 uppercase tracking-wider">
            <Sparkles className="w-3.5 h-3.5" />
            Modelo Híbrido Transparente
          </div>
          <h2 className="text-3xl md:text-5xl font-black text-slate-900 tracking-tight mb-4 leading-tight">
            Consumo en Mesa siempre 0%.
            <br />
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-orange-500 to-orange-600">
              Paga por pedido o tarifa fija Pro.
            </span>
          </h2>
          <p className="text-slate-600 text-lg max-w-2xl mx-auto">
            Empieza en $0/mes pagando 10% solo en pedidos online (sin delivery), o elige Plan Pro con 0% en todo.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-stretch">
          {PLANS.map((plan) => (
            <div key={plan.id} className="relative flex">
              {plan.highlight && (
                <div className="absolute -inset-1 bg-orange-500/15 rounded-3xl blur-lg pointer-events-none" />
              )}

              <div
                className={`relative w-full bg-white rounded-3xl p-8 md:p-10 text-center shadow-xl flex flex-col justify-between ${
                  plan.highlight
                    ? 'border-2 border-orange-500 shadow-orange-500/10'
                    : 'border border-slate-200 shadow-slate-200/50'
                }`}
              >
                <span
                  className={`absolute -top-3.5 left-1/2 -translate-x-1/2 text-white text-xs font-bold px-4 py-1.5 rounded-full shadow-md uppercase tracking-wider whitespace-nowrap ${
                    plan.highlight ? 'bg-orange-500 shadow-orange-500/20' : 'bg-emerald-600'
                  }`}
                >
                  {plan.badge}
                </span>

                <div>
                  <h3 className="text-2xl font-black text-slate-900 mb-2 mt-2">{plan.name}</h3>
                  <p className="text-slate-500 text-sm mb-6 min-h-[40px]">{plan.tagline}</p>

                  <div className="flex items-center justify-center gap-1 mb-3">
                    <span className="text-3xl text-slate-400 font-semibold">$</span>
                    <span className="text-6xl font-black text-slate-900 tracking-tight">{plan.price}</span>
                    <span className="text-slate-400 mt-4 font-medium">{plan.period}</span>
                  </div>

                  <div
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-extrabold mb-8 ${
                      plan.highlight
                        ? 'bg-orange-50 text-orange-700 border border-orange-200'
                        : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    }`}
                  >
                    {plan.subLabel}
                  </div>

                  <ul className="space-y-3.5 mb-10 text-left">
                    {plan.features.map((item) => (
                      <li key={item} className="flex items-start gap-3 text-slate-700 text-sm">
                        <ShieldCheck className="w-5 h-5 text-orange-500 shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <Link href={plan.href} className="w-full block">
                  <button
                    className={`w-full font-extrabold h-14 rounded-xl text-base transition-all shadow-md active:scale-[0.98] cursor-pointer ${
                      plan.highlight
                        ? 'bg-orange-500 hover:bg-orange-600 text-white shadow-orange-500/20'
                        : 'bg-slate-900 hover:bg-slate-800 text-white'
                    }`}
                  >
                    {plan.cta}
                  </button>
                </Link>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
