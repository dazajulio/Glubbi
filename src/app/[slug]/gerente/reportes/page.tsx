'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { formatPrice } from '@/lib/utils';
import {
  FileText,
  Download,
  Calendar,
  TrendingUp,
  TrendingDown,
  ShoppingBag,
  Users,
  DollarSign,
  Percent,
  Wallet,
  Clock,
  Flame,
  CreditCard,
  Share2,
  Printer,
  Copy,
  Check,
  AlertTriangle,
  X,
  ArrowUpRight,
} from 'lucide-react';
import {
  type DateRangePreset,
  type ReportOrder,
  type BillingSummary,
  getDateRangeBounds,
  computeReportMetrics,
  normalizePaymentMethod,
  normalizeChannel,
  isCompletedOrder,
  getOrderCommission,
  buildClosingWhatsappText,
} from '@/modules/gerente/utils/report-analytics';

const PRESET_LABELS: Record<DateRangePreset, string> = {
  today: 'Hoy',
  yesterday: 'Ayer',
  last_7_days: 'Últimos 7 días',
  this_month: 'Este mes',
  last_month: 'Mes pasado',
  custom: 'Personalizado',
};

function DeltaBadge({ delta }: { delta: number | null }) {
  if (delta === null) {
    return <span className="text-[11px] font-medium text-slate-400">Sin base previa</span>;
  }
  const positive = delta >= 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[11px] font-bold px-2 py-0.5 rounded-full ${
        positive ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
      }`}
    >
      {positive ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
      {positive ? '+' : ''}
      {delta}% vs. anterior
    </span>
  );
}

export default function ReportesPage() {
  const pathname = usePathname();
  const slugFromUrl = pathname?.split('/')?.[1] || '';
  const supabase = useMemo(() => createClient(), []);

  const [restaurantId, setRestaurantId] = useState<string | null>(null);
  const [restaurantName, setRestaurantName] = useState<string>('Mi Comercio');
  const [billing, setBilling] = useState<BillingSummary>({
    isCommissionModel: false,
    commissionRate: 10,
    commissionDebt: 0,
    maxDebtLimit: 25,
  });

  const [dateFilter, setDateFilter] = useState<DateRangePreset>('this_month');
  const [customStart, setCustomStart] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [customEnd, setCustomEnd] = useState<string>(() => new Date().toISOString().slice(0, 10));

  const [currentOrders, setCurrentOrders] = useState<ReportOrder[]>([]);
  const [previousOrders, setPreviousOrders] = useState<ReportOrder[]>([]);
  const [availableProductNames, setAvailableProductNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  const [showClosingModal, setShowClosingModal] = useState(false);
  const [copiedClosing, setCopiedClosing] = useState(false);

  // 1. Load restaurant metadata + billing model + available products
  useEffect(() => {
    if (!slugFromUrl) return;
    let cancelled = false;

    async function loadMeta() {
      const { data: rest } = await supabase
        .from('restaurants')
        .select('*')
        .eq('slug', slugFromUrl)
        .single();

      if (cancelled || !rest) return;
      const r = rest as any;
      setRestaurantId(r.id);
      setRestaurantName(r.name || 'Mi Comercio');

      const isCgmMember = Boolean(
        r.is_cgm_member || r.subscription_type === 'camara_gastronomica'
      );
      const isHybridPro =
        !isCgmMember &&
        (r.billing_model === 'hybrid_pro' || r.subscription_type === 'hybrid_pro');
      const isCommission =
        !isCgmMember &&
        !isHybridPro &&
        r.billing_model !== 'subscription' &&
        r.billing_model !== 'fixed';

      setBilling({
        billingModel: isHybridPro ? 'hybrid_pro' : (isCommission ? 'commission' : 'subscription'),
        isCommissionModel: isCommission || isHybridPro,
        commissionRate: Number(r.commission_rate ?? 10),
        commissionDebt: Number(r.commission_debt ?? 0),
        maxDebtLimit: Number(r.max_debt_limit ?? 25),
      });

      const { data: prods } = await supabase
        .from('products')
        .select('name')
        .eq('restaurant_id', r.id)
        .eq('is_available', true);

      if (!cancelled && prods) {
        setAvailableProductNames(prods.map((p: any) => p.name).filter(Boolean));
      }
    }

    loadMeta();
    return () => {
      cancelled = true;
    };
  }, [slugFromUrl, supabase]);

  // 2. Load orders for current and previous period
  const bounds = useMemo(
    () => getDateRangeBounds(dateFilter, customStart, customEnd),
    [dateFilter, customStart, customEnd]
  );

  useEffect(() => {
    if (!restaurantId) return;
    let cancelled = false;

    async function fetchOrders() {
      setLoading(true);
      const selectCols = `
        id,
        order_number,
        total_amount,
        status,
        payment_method,
        payment_status,
        table_id,
        notes,
        created_at,
        updated_at,
        customer_id,
        customer:customers (
          id,
          name,
          email,
          phone
        ),
        order_items (
          product_name,
          quantity,
          subtotal
        )
      `;

      const [currRes, prevRes] = await Promise.all([
        supabase
          .from('orders')
          .select(selectCols)
          .eq('restaurant_id', restaurantId)
          .gte('created_at', bounds.start.toISOString())
          .lte('created_at', bounds.end.toISOString())
          .order('created_at', { ascending: false }),
        supabase
          .from('orders')
          .select(selectCols)
          .eq('restaurant_id', restaurantId)
          .gte('created_at', bounds.prevStart.toISOString())
          .lte('created_at', bounds.prevEnd.toISOString()),
      ]);

      if (!cancelled) {
        setCurrentOrders((currRes.data as unknown as ReportOrder[]) || []);
        setPreviousOrders((prevRes.data as unknown as ReportOrder[]) || []);
        setLoading(false);
      }
    }

    fetchOrders();
    return () => {
      cancelled = true;
    };
  }, [restaurantId, bounds, supabase]);

  const metrics = useMemo(
    () =>
      computeReportMetrics(
        currentOrders,
        previousOrders,
        billing,
        availableProductNames,
        bounds.isSingleDay
      ),
    [currentOrders, previousOrders, billing, availableProductNames, bounds.isSingleDay]
  );

  const periodLabel = useMemo(() => {
    if (dateFilter === 'custom') return `${customStart} al ${customEnd}`;
    return PRESET_LABELS[dateFilter];
  }, [dateFilter, customStart, customEnd]);

  const handleExportCSV = () => {
    const completed = currentOrders.filter(isCompletedOrder);
    if (completed.length === 0) return;

    const rate = billing.isCommissionModel ? billing.commissionRate : 0;
    const headers = [
      'Fecha',
      'Hora',
      'Pedido',
      'Canal',
      'Metodo de Pago',
      'Cliente',
      'Total Bruto (USD)',
      'Comision Glubbi (USD)',
      'Neto Comercio (USD)',
      'Estado',
    ];

    const rows = completed.map((o) => {
      const d = new Date(o.created_at);
      const total = Number(o.total_amount) || 0;
      const comm = getOrderCommission(o, billing);
      const net = Number((total - comm).toFixed(2));
      const channel = normalizeChannel(o).label;
      const pay = normalizePaymentMethod(o.payment_method).label;
      return [
        d.toLocaleDateString('es-VE'),
        d.toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' }),
        `#${o.order_number || o.id.slice(0, 6)}`,
        channel,
        pay,
        `"${(o.customer?.name || 'Cliente Anónimo').replace(/"/g, '""')}"`,
        total.toFixed(2),
        comm.toFixed(2),
        net.toFixed(2),
        o.status,
      ].join(',');
    });

    const csvContent = 'data:text/csv;charset=utf-8,\uFEFF' + [headers.join(','), ...rows].join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `glubbi_reporte_${slugFromUrl}_${dateFilter}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const closingText = useMemo(
    () => buildClosingWhatsappText(restaurantName, periodLabel, metrics, billing),
    [restaurantName, periodLabel, metrics, billing]
  );

  const handleCopyClosing = async () => {
    try {
      await navigator.clipboard.writeText(closingText);
      setCopiedClosing(true);
      setTimeout(() => setCopiedClosing(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  const maxChartSales = Math.max(...metrics.timeSeries.map((p) => p.sales), 1);
  const debtRatio =
    billing.maxDebtLimit > 0
      ? Math.min(100, Math.round((billing.commissionDebt / billing.maxDebtLimit) * 100))
      : 0;

  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto space-y-6 pb-20">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-orange-600 bg-orange-50 px-2.5 py-1 rounded-full mb-2">
            <TrendingUp className="w-3.5 h-3.5" /> Inteligencia de Negocio
          </span>
          <h1 className="text-2xl md:text-3xl font-extrabold text-slate-900 flex items-center gap-2.5">
            <FileText className="w-7 h-7 text-orange-500 shrink-0" />
            Centro de Reportes &amp; Finanzas
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Ventas brutas, comisiones, cuadre de caja por método de pago y rentabilidad de <strong className="text-slate-700">{restaurantName}</strong>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => setShowClosingModal(true)}
            className="flex items-center gap-2 bg-slate-900 hover:bg-slate-800 text-white px-4 py-2.5 rounded-xl text-sm font-bold transition shadow-sm cursor-pointer"
          >
            <Share2 className="w-4 h-4 text-orange-400" />
            Cierre de Caja
          </button>
          <button
            onClick={handleExportCSV}
            disabled={loading || metrics.completedCount === 0}
            className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white px-4 py-2.5 rounded-xl text-sm font-bold transition shadow-sm cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Exportar CSV
          </button>
        </div>
      </div>

      {/* Date Range Filters */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(Object.keys(PRESET_LABELS) as DateRangePreset[]).map((preset) => (
            <button
              key={preset}
              onClick={() => setDateFilter(preset)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                dateFilter === preset
                  ? 'bg-orange-500 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {PRESET_LABELS[preset]}
            </button>
          ))}
        </div>

        {dateFilter === 'custom' ? (
          <div className="flex items-center gap-2 text-xs">
            <Calendar className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className="border border-slate-200 rounded-lg px-2.5 py-1.5 font-semibold text-slate-700"
            />
            <span className="text-slate-400 font-bold">a</span>
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="border border-slate-200 rounded-lg px-2.5 py-1.5 font-semibold text-slate-700"
            />
          </div>
        ) : (
          <div className="text-xs text-slate-500 font-medium px-2">
            Mostrando: <span className="font-bold text-slate-800">{periodLabel}</span>
          </div>
        )}
      </div>

      {/* Commission / Billing Status Bar */}
      <div
        className={`rounded-2xl border p-4 md:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 ${
          billing.isCommissionModel
            ? debtRatio >= 80
              ? 'bg-amber-50 border-amber-200'
              : 'bg-white border-slate-200 shadow-sm'
            : 'bg-emerald-50/70 border-emerald-200'
        }`}
      >
        <div className="flex items-start gap-3.5">
          <div
            className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
              billing.isCommissionModel ? 'bg-orange-100 text-orange-600' : 'bg-emerald-100 text-emerald-600'
            }`}
          >
            <Wallet className="w-5 h-5" />
          </div>
          <div>
            {billing.isCommissionModel ? (
              <>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="font-extrabold text-slate-900 text-sm md:text-base">
                    {billing.billingModel === 'hybrid_pro'
                      ? `Plan Pro / Corporativo ($49/mes · 0% enlace directo · ${billing.commissionRate}% App Glubbi)`
                      : `Plan Socio Inicial ($0/mes · ${billing.commissionRate}% por pedido sin delivery)`}
                  </h2>
                  {debtRatio >= 80 && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold bg-amber-200 text-amber-900 px-2 py-0.5 rounded-full">
                      <AlertTriangle className="w-3 h-3" /> Cerca del límite operativo
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-600 mt-0.5">
                  Saldo acumulado por liquidar:{' '}
                  <strong className="text-slate-900">${billing.commissionDebt.toFixed(2)}</strong> de{' '}
                  <strong>${billing.maxDebtLimit.toFixed(2)}</strong> de cupo operativo.
                </p>
                <div className="w-full max-w-sm h-2 bg-slate-200 rounded-full overflow-hidden mt-2">
                  <div
                    className={`h-full rounded-full transition-all ${
                      debtRatio >= 80 ? 'bg-amber-500' : 'bg-orange-500'
                    }`}
                    style={{ width: `${debtRatio}%` }}
                  />
                </div>
              </>
            ) : (
              <>
                <h2 className="font-extrabold text-emerald-950 text-sm md:text-base">
                  Plan Activo sin Comisión por Pedido (0%)
                </h2>
                <p className="text-xs text-emerald-800 mt-0.5">
                  El 100% de tus ventas brutas queda neto para tu comercio en este período.
                </p>
              </>
            )}
          </div>
        </div>

        <Link
          href={`/${slugFromUrl}/gerente/suscripcion`}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition shrink-0"
        >
          {billing.isCommissionModel ? 'Liquidar Saldo' : 'Ver Plan / Suscripción'}
          <ArrowUpRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-32 bg-white rounded-2xl border border-slate-200 animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          {/* 4 Main KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Ventas Brutas</span>
                <div className="w-9 h-9 rounded-xl bg-orange-50 text-orange-600 flex items-center justify-center">
                  <DollarSign className="w-5 h-5" />
                </div>
              </div>
              <div className="text-2xl md:text-3xl font-black text-slate-900 mb-2">
                {formatPrice(metrics.grossSales)}
              </div>
              <DeltaBadge delta={metrics.salesDeltaPct} />
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Comisión Glubbi</span>
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center">
                  <Percent className="w-5 h-5" />
                </div>
              </div>
              <div className="text-2xl md:text-3xl font-black text-slate-900 mb-2">
                {formatPrice(metrics.commissionTotal)}
              </div>
              <span className="text-[11px] font-semibold text-slate-500">
                {billing.isCommissionModel
                  ? `Tasa aplicada: ${billing.commissionRate}% por pedido`
                  : '0% (Plan / Convenio activo)'}
              </span>
            </div>

            <div className="bg-gradient-to-br from-emerald-600 to-emerald-700 rounded-2xl p-5 shadow-sm text-white">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-emerald-100">
                  Neto para tu Local
                </span>
                <div className="w-9 h-9 rounded-xl bg-white/15 text-white flex items-center justify-center">
                  <Wallet className="w-5 h-5" />
                </div>
              </div>
              <div className="text-2xl md:text-3xl font-black mb-2">
                {formatPrice(metrics.netRevenue)}
              </div>
              <span className="text-[11px] font-medium text-emerald-100">
                Libre de comisiones de plataforma
              </span>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Pedidos &amp; Ticket
                </span>
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                  <ShoppingBag className="w-5 h-5" />
                </div>
              </div>
              <div className="flex items-baseline gap-2 mb-2">
                <span className="text-2xl md:text-3xl font-black text-slate-900">
                  {metrics.completedCount}
                </span>
                <span className="text-xs font-bold text-slate-500">
                  · Prom {formatPrice(metrics.averageTicket)}
                </span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <DeltaBadge delta={metrics.ordersDeltaPct} />
                {metrics.cancelledCount > 0 && (
                  <span className="text-[11px] font-bold text-rose-600">
                    {metrics.cancelledCount} cancel. ({metrics.cancellationRate}%)
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Trend Chart + Quick Operational Stats */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
              <div className="flex items-center justify-between mb-5">
                <div>
                  <h2 className="text-lg font-extrabold text-slate-900">Tendencia de Ventas</h2>
                  <p className="text-xs text-slate-500">
                    {bounds.isSingleDay ? 'Distribución por hora del día' : 'Evolución diaria en el período'}
                  </p>
                </div>
                <span className="text-xs font-bold text-slate-500 bg-slate-100 px-3 py-1 rounded-full">
                  {metrics.timeSeries.length} {bounds.isSingleDay ? 'horas activas' : 'días con ventas'}
                </span>
              </div>

              {metrics.timeSeries.length === 0 ? (
                <div className="h-52 flex items-center justify-center text-sm text-slate-400">
                  No hay ventas completadas en este período.
                </div>
              ) : (
                <div className="h-56 flex items-end gap-2 overflow-x-auto pb-2 pt-6">
                  {metrics.timeSeries.map((pt) => {
                    const heightPct = Math.max(8, Math.round((pt.sales / maxChartSales) * 100));
                    return (
                      <div
                        key={pt.key}
                        className="flex-1 min-w-[38px] flex flex-col items-center gap-1.5 group"
                      >
                        <div className="text-[10px] font-bold text-slate-700 opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap">
                          {formatPrice(pt.sales)}
                        </div>
                        <div className="w-full max-w-[36px] h-40 bg-slate-100 rounded-t-xl flex items-end overflow-hidden">
                          <div
                            className="w-full bg-gradient-to-t from-orange-500 to-amber-400 rounded-t-xl transition-all duration-300 group-hover:from-orange-600 group-hover:to-orange-400"
                            style={{ height: `${heightPct}%` }}
                            title={`${pt.label}: ${formatPrice(pt.sales)} (${pt.orders} pedidos)`}
                          />
                        </div>
                        <span className="text-[10px] font-semibold text-slate-500 whitespace-nowrap">
                          {pt.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Operational Snapshot */}
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm flex flex-col justify-between space-y-5">
              <div>
                <h2 className="text-lg font-extrabold text-slate-900 mb-1">Pulso Operativo</h2>
                <p className="text-xs text-slate-500">Eficiencia de cocina y horarios pico</p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500 mb-1">
                    <Clock className="w-3.5 h-3.5 text-orange-500" /> Tiempo KDS
                  </div>
                  <div className="text-xl font-black text-slate-900">
                    {metrics.avgPrepMinutes !== null ? `${metrics.avgPrepMinutes} min` : '—'}
                  </div>
                  <div className="text-[10px] text-slate-400">Promedio entrega</div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500 mb-1">
                    <Users className="w-3.5 h-3.5 text-blue-500" /> Recurrencia
                  </div>
                  <div className="text-xl font-black text-slate-900">
                    {metrics.uniqueCustomers > 0
                      ? `${Math.round((metrics.returningCustomers / metrics.uniqueCustomers) * 100)}%`
                      : '0%'}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {metrics.returningCustomers} de {metrics.uniqueCustomers} clientes
                  </div>
                </div>
              </div>

              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2.5 flex items-center gap-1.5">
                  <Flame className="w-3.5 h-3.5 text-orange-500" /> Top Horas Pico
                </h3>
                {metrics.peakHours.length === 0 ? (
                  <p className="text-xs text-slate-400">Sin datos suficientes aún.</p>
                ) : (
                  <div className="space-y-2">
                    {metrics.peakHours.map((h) => (
                      <div key={h.hourLabel} className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-700">{h.hourLabel}</span>
                        <span className="text-slate-500">
                          {h.orders} ped. · <strong className="text-slate-900">{formatPrice(h.sales)}</strong>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Payment Methods & Sales Channels */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
                  <CreditCard className="w-5 h-5 text-blue-500" /> Cuadre por Método de Pago
                </h2>
                <span className="text-xs font-bold text-slate-400">{formatPrice(metrics.grossSales)}</span>
              </div>

              {metrics.paymentBreakdown.length === 0 ? (
                <p className="text-sm text-slate-400 py-8 text-center">No hay pagos registrados en este período.</p>
              ) : (
                <div className="space-y-4">
                  {metrics.paymentBreakdown.map((item) => (
                    <div key={item.label}>
                      <div className="flex items-center justify-between text-sm mb-1.5">
                        <span className="font-bold text-slate-800">
                          {item.label}{' '}
                          <span className="text-xs font-medium text-slate-400">({item.count} ped.)</span>
                        </span>
                        <span className="font-extrabold text-slate-900">
                          {formatPrice(item.amount)}{' '}
                          <span className="text-xs font-semibold text-slate-400">({item.percentage}%)</span>
                        </span>
                      </div>
                      <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${item.percentage}%`, backgroundColor: item.color }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
                  <ShoppingBag className="w-5 h-5 text-orange-500" /> Ventas por Canal
                </h2>
                <span className="text-xs font-bold text-slate-400">{metrics.completedCount} pedidos</span>
              </div>

              {metrics.channelBreakdown.length === 0 ? (
                <p className="text-sm text-slate-400 py-8 text-center">Sin canales activos en este período.</p>
              ) : (
                <div className="space-y-4">
                  {metrics.channelBreakdown.map((item) => (
                    <div key={item.label}>
                      <div className="flex items-center justify-between text-sm mb-1.5">
                        <span className="font-bold text-slate-800">
                          {item.label}{' '}
                          <span className="text-xs font-medium text-slate-400">({item.count} ped.)</span>
                        </span>
                        <span className="font-extrabold text-slate-900">
                          {formatPrice(item.amount)}{' '}
                          <span className="text-xs font-semibold text-slate-400">({item.percentage}%)</span>
                        </span>
                      </div>
                      <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${item.percentage}%`, backgroundColor: item.color }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Menu Intelligence & VIP Customers */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Top 10 Products */}
            <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
              <h2 className="text-lg font-extrabold text-slate-900 mb-4">Top 10 Productos Estrella</h2>
              {metrics.topProducts.length === 0 ? (
                <p className="text-sm text-slate-400 py-8 text-center">No hay ventas de productos en este rango.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {metrics.topProducts.map((prod, idx) => (
                    <div key={prod.name} className="py-3 flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-black shrink-0 ${
                            idx === 0
                              ? 'bg-amber-100 text-amber-700'
                              : idx === 1
                              ? 'bg-slate-200 text-slate-700'
                              : idx === 2
                              ? 'bg-orange-100 text-orange-700'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 text-sm truncate">{prod.name}</p>
                          <p className="text-xs text-slate-500">{prod.quantity} unidades vendidas</p>
                        </div>
                      </div>
                      <span className="font-extrabold text-slate-900 text-sm shrink-0">
                        {formatPrice(prod.revenue)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* VIP Customers & Low Rotation */}
            <div className="space-y-6">
              <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
                <h2 className="text-lg font-extrabold text-slate-900 mb-3 flex items-center gap-2">
                  <Users className="w-5 h-5 text-emerald-500" /> Clientes VIP
                </h2>
                {metrics.topCustomers.length === 0 ? (
                  <p className="text-xs text-slate-400">Sin clientes identificados aún.</p>
                ) : (
                  <div className="space-y-3">
                    {metrics.topCustomers.map((c) => (
                      <div key={c.key} className="flex items-center justify-between text-xs border-b border-slate-100 pb-2 last:border-0">
                        <div className="min-w-0">
                          <p className="font-bold text-slate-800 truncate">{c.name}</p>
                          <p className="text-slate-400">{c.ordersCount} pedidos</p>
                        </div>
                        <span className="font-extrabold text-emerald-700 shrink-0">
                          {formatPrice(c.totalSpent)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
                <h2 className="text-sm font-extrabold text-slate-900 mb-1">Productos sin Rotación</h2>
                <p className="text-xs text-slate-500 mb-3">
                  Activos en tu menú sin ventas en este período (ideales para promos):
                </p>
                {metrics.lowRotationProducts.length === 0 ? (
                  <p className="text-xs text-emerald-600 font-semibold">¡Todo tu menú activo tuvo rotación!</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {metrics.lowRotationProducts.map((name) => (
                      <span
                        key={name}
                        className="text-[11px] font-semibold bg-slate-100 text-slate-600 px-2.5 py-1 rounded-lg"
                      >
                        {name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Cash Closing Modal */}
      {showClosingModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-slate-900">Resumen de Cierre de Caja</h3>
              <button
                onClick={() => setShowClosingModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <pre className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-800 whitespace-pre-wrap font-sans leading-relaxed max-h-80 overflow-y-auto">
              {closingText}
            </pre>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
              <button
                onClick={handleCopyClosing}
                className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
              >
                {copiedClosing ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                {copiedClosing ? 'Copiado' : 'Copiar Texto'}
              </button>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(closingText)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
              >
                <Share2 className="w-4 h-4" />
                Enviar WhatsApp
              </a>
              <button
                onClick={() => window.print()}
                className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                Imprimir
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
