export type DateRangePreset =
  | 'today'
  | 'yesterday'
  | 'last_7_days'
  | 'this_month'
  | 'last_month'
  | 'custom';

export interface ReportOrderItem {
  product_name: string;
  quantity: number;
  subtotal: number;
}

export interface ReportCustomer {
  id: string;
  name: string;
  email?: string | null;
  phone?: string | null;
}

export interface ReportOrder {
  id: string;
  order_number?: number | null;
  total_amount: number;
  delivery_fee_amount?: number | null;
  order_source?: string | null;
  status: string;
  payment_method?: string | null;
  payment_status?: string | null;
  table_id?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at?: string | null;
  customer_id?: string | null;
  customer?: ReportCustomer | null;
  order_items: ReportOrderItem[];
}

export interface BillingSummary {
  billingModel?: 'commission' | 'hybrid_pro' | 'subscription';
  isCommissionModel: boolean;
  commissionRate: number;
  commissionDebt: number;
  maxDebtLimit: number;
}

export interface BreakdownItem {
  label: string;
  amount: number;
  count: number;
  percentage: number;
  color: string;
}

export interface TimeSeriesPoint {
  key: string;
  label: string;
  sales: number;
  orders: number;
  commission: number;
}

export interface ProductRankingItem {
  name: string;
  quantity: number;
  revenue: number;
}

export interface TopCustomerItem {
  key: string;
  name: string;
  email?: string | null;
  ordersCount: number;
  totalSpent: number;
}

export interface ReportMetrics {
  grossSales: number;
  commissionTotal: number;
  netRevenue: number;
  completedCount: number;
  cancelledCount: number;
  pendingCount: number;
  cancellationRate: number;
  averageTicket: number;
  salesDeltaPct: number | null;
  ordersDeltaPct: number | null;
  paymentBreakdown: BreakdownItem[];
  channelBreakdown: BreakdownItem[];
  timeSeries: TimeSeriesPoint[];
  peakHours: { hourLabel: string; orders: number; sales: number }[];
  topProducts: ProductRankingItem[];
  lowRotationProducts: string[];
  uniqueCustomers: number;
  returningCustomers: number;
  topCustomers: TopCustomerItem[];
  avgPrepMinutes: number | null;
}

const COMPLETED_STATUSES = new Set(['delivered', 'ready', 'completed']);

export function isCompletedOrder(order: ReportOrder): boolean {
  if (order.status === 'cancelled') return false;
  return COMPLETED_STATUSES.has(order.status) || order.payment_status === 'paid';
}

export function isGlubbiAppOrder(order: ReportOrder): boolean {
  return order.order_source === 'glubbi' || (order.notes || '').includes('[Canal: App Glubbi]');
}

export function getOrderCommissionBase(order: ReportOrder): number {
  const total = Number(order.total_amount) || 0;
  let delivery = Number(order.delivery_fee_amount) || 0;
  if (delivery <= 0 && order.notes) {
    const match = order.notes.match(/\[Delivery:\s*\$?([\d.]+)\]/i);
    if (match) delivery = parseFloat(match[1]) || 0;
  }
  return Math.max(0, total - delivery);
}

export function getOrderCommission(order: ReportOrder, billing: BillingSummary): number {
  const model = billing.billingModel || (billing.isCommissionModel ? 'commission' : 'subscription');
  if (model === 'subscription' || model === 'hybrid_pro') return 0;
  // Consumo en Mesa (QR / Mesero) siempre es 0% de comisión
  if (normalizeChannel(order).label === 'En Mesa (QR)') return 0;
  const base = getOrderCommissionBase(order);
  return Number(((base * billing.commissionRate) / 100).toFixed(2));
}

export function getDateRangeBounds(
  preset: DateRangePreset,
  customStart?: string,
  customEnd?: string
): { start: Date; end: Date; prevStart: Date; prevEnd: Date; isSingleDay: boolean } {
  const now = new Date();
  let start = new Date(now);
  let end = new Date(now);

  if (preset === 'today') {
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);
  } else if (preset === 'yesterday') {
    start.setDate(start.getDate() - 1);
    start.setHours(0, 0, 0, 0);
    end = new Date(start);
    end.setHours(23, 59, 59, 999);
  } else if (preset === 'last_7_days') {
    start.setDate(start.getDate() - 6);
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);
  } else if (preset === 'this_month') {
    start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);
  } else if (preset === 'last_month') {
    start = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
    end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
  } else if (preset === 'custom' && customStart && customEnd) {
    start = new Date(`${customStart}T00:00:00`);
    end = new Date(`${customEnd}T23:59:59.999`);
  } else {
    start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);
  }

  const durationMs = Math.max(end.getTime() - start.getTime(), 1);
  const prevEnd = new Date(start.getTime() - 1);
  const prevStart = new Date(prevEnd.getTime() - durationMs);
  const isSingleDay = start.toDateString() === end.toDateString();

  return { start, end, prevStart, prevEnd, isSingleDay };
}

export function normalizePaymentMethod(raw?: string | null): { label: string; color: string } {
  const val = (raw || '').toLowerCase();
  if ((val.includes('pago') && val.includes('movil')) || val.includes('móvil')) {
    return { label: 'Pago Móvil', color: '#3B82F6' };
  }
  if (val.includes('zelle')) {
    return { label: 'Zelle', color: '#8B5CF6' };
  }
  if (
    val.includes('gpay') ||
    val.includes('google') ||
    val.includes('tdc') ||
    val.includes('tarj') ||
    val.includes('card') ||
    val.includes('stripe') ||
    val.includes('debito') ||
    val.includes('débito')
  ) {
    return { label: 'Tarjeta / GPay', color: '#10B981' };
  }
  if (val.includes('efectivo') || val.includes('cash') || val.includes('usd') || val.includes('bs')) {
    return { label: 'Efectivo', color: '#F59E0B' };
  }
  return { label: raw?.trim() || 'Por definir', color: '#64748B' };
}

export function normalizeChannel(order: ReportOrder): { label: string; color: string } {
  const table = (order.table_id || '').toLowerCase();
  const notes = (order.notes || '').toLowerCase();
  if (table === 'delivery' || notes.includes('delivery')) {
    return { label: 'Delivery', color: '#F97316' };
  }
  if (table === 'pickup' || table === 'takeaway' || notes.includes('retiro') || notes.includes('llevar')) {
    return { label: 'Para Llevar', color: '#06B6D4' };
  }
  return { label: 'En Mesa (QR)', color: '#6366F1' };
}

function calcDeltaPct(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? 100 : null;
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

export function computeReportMetrics(
  currentOrders: ReportOrder[],
  previousOrders: ReportOrder[],
  billing: BillingSummary,
  availableProductNames: string[],
  isSingleDay: boolean
): ReportMetrics {
  const completed = currentOrders.filter(isCompletedOrder);
  const cancelled = currentOrders.filter((o) => o.status === 'cancelled');
  const pending = currentOrders.filter((o) => !isCompletedOrder(o) && o.status !== 'cancelled');

  const grossSales = completed.reduce((sum, o) => sum + (Number(o.total_amount) || 0), 0);
  const commissionTotal = Number(
    completed.reduce((sum, o) => sum + getOrderCommission(o, billing), 0).toFixed(2)
  );
  const netRevenue = Number((grossSales - commissionTotal).toFixed(2));

  const prevCompleted = previousOrders.filter(isCompletedOrder);
  const prevSales = prevCompleted.reduce((sum, o) => sum + (Number(o.total_amount) || 0), 0);

  const totalResolved = completed.length + cancelled.length;
  const cancellationRate = totalResolved > 0 ? Number(((cancelled.length / totalResolved) * 100).toFixed(1)) : 0;
  const averageTicket = completed.length > 0 ? Number((grossSales / completed.length).toFixed(2)) : 0;

  const paymentMap = new Map<string, { amount: number; count: number; color: string }>();
  const channelMap = new Map<string, { amount: number; count: number; color: string }>();
  const seriesMap = new Map<string, TimeSeriesPoint>();
  const hourBuckets = Array.from({ length: 24 }, (_, h) => ({
    hourLabel: `${String(h).padStart(2, '0')}:00`,
    orders: 0,
    sales: 0,
  }));

  const productMap = new Map<string, { quantity: number; revenue: number }>();
  const customerMap = new Map<string, TopCustomerItem>();
  let prepMinutesSum = 0;
  let prepSamples = 0;

  for (const order of completed) {
    const amount = Number(order.total_amount) || 0;
    const payInfo = normalizePaymentMethod(order.payment_method);
    const prevPay = paymentMap.get(payInfo.label) || { amount: 0, count: 0, color: payInfo.color };
    prevPay.amount += amount;
    prevPay.count += 1;
    paymentMap.set(payInfo.label, prevPay);

    const chanInfo = normalizeChannel(order);
    const prevChan = channelMap.get(chanInfo.label) || { amount: 0, count: 0, color: chanInfo.color };
    prevChan.amount += amount;
    prevChan.count += 1;
    channelMap.set(chanInfo.label, prevChan);

    const created = new Date(order.created_at);
    const hour = created.getHours();
    hourBuckets[hour].orders += 1;
    hourBuckets[hour].sales += amount;

    const bucketKey = isSingleDay
      ? `${String(hour).padStart(2, '0')}:00`
      : created.toISOString().slice(0, 10);
    const bucketLabel = isSingleDay
      ? `${String(hour).padStart(2, '0')}h`
      : created.toLocaleDateString('es-VE', { day: '2-digit', month: 'short' });

    const existingPoint = seriesMap.get(bucketKey) || {
      key: bucketKey,
      label: bucketLabel,
      sales: 0,
      orders: 0,
      commission: 0,
    };
    existingPoint.sales += amount;
    existingPoint.orders += 1;
    existingPoint.commission += getOrderCommission(order, billing);
    seriesMap.set(bucketKey, existingPoint);

    for (const item of order.order_items || []) {
      const pName = item.product_name || 'Producto';
      const prevProd = productMap.get(pName) || { quantity: 0, revenue: 0 };
      prevProd.quantity += Number(item.quantity) || 0;
      prevProd.revenue += Number(item.subtotal) || 0;
      productMap.set(pName, prevProd);
    }

    const custKey = order.customer?.email || order.customer?.id || order.customer_id;
    if (custKey) {
      const prevCust = customerMap.get(custKey) || {
        key: custKey,
        name: order.customer?.name || 'Cliente',
        email: order.customer?.email,
        ordersCount: 0,
        totalSpent: 0,
      };
      prevCust.ordersCount += 1;
      prevCust.totalSpent += amount;
      customerMap.set(custKey, prevCust);
    }

    if (order.updated_at && order.status === 'delivered') {
      const diffMin = (new Date(order.updated_at).getTime() - created.getTime()) / 60000;
      if (diffMin > 0 && diffMin < 180) {
        prepMinutesSum += diffMin;
        prepSamples += 1;
      }
    }
  }

  const toBreakdownList = (m: Map<string, { amount: number; count: number; color: string }>): BreakdownItem[] =>
    Array.from(m.entries())
      .map(([label, v]) => ({
        label,
        amount: Number(v.amount.toFixed(2)),
        count: v.count,
        percentage: grossSales > 0 ? Number(((v.amount / grossSales) * 100).toFixed(1)) : 0,
        color: v.color,
      }))
      .sort((a, b) => b.amount - a.amount);

  const timeSeries = Array.from(seriesMap.values()).sort((a, b) => a.key.localeCompare(b.key));
  const peakHours = hourBuckets
    .filter((h) => h.orders > 0)
    .sort((a, b) => b.orders - a.orders || b.sales - a.sales)
    .slice(0, 5);

  const topProducts = Array.from(productMap.entries())
    .map(([name, v]) => ({ name, quantity: v.quantity, revenue: Number(v.revenue.toFixed(2)) }))
    .sort((a, b) => b.revenue - a.revenue || b.quantity - a.quantity)
    .slice(0, 10);

  const soldNames = new Set(Array.from(productMap.keys()).map((n) => n.toLowerCase()));
  const lowRotationProducts = availableProductNames
    .filter((name) => !soldNames.has(name.toLowerCase()))
    .slice(0, 8);

  const allCustomers = Array.from(customerMap.values());
  const returningCustomers = allCustomers.filter((c) => c.ordersCount >= 2).length;
  const topCustomers = allCustomers
    .sort((a, b) => b.totalSpent - a.totalSpent)
    .slice(0, 5);

  return {
    grossSales: Number(grossSales.toFixed(2)),
    commissionTotal,
    netRevenue,
    completedCount: completed.length,
    cancelledCount: cancelled.length,
    pendingCount: pending.length,
    cancellationRate,
    averageTicket,
    salesDeltaPct: calcDeltaPct(grossSales, prevSales),
    ordersDeltaPct: calcDeltaPct(completed.length, prevCompleted.length),
    paymentBreakdown: toBreakdownList(paymentMap),
    channelBreakdown: toBreakdownList(channelMap),
    timeSeries,
    peakHours,
    topProducts,
    lowRotationProducts,
    uniqueCustomers: allCustomers.length,
    returningCustomers,
    topCustomers,
    avgPrepMinutes: prepSamples > 0 ? Math.round(prepMinutesSum / prepSamples) : null,
  };
}

export function buildClosingWhatsappText(
  restaurantName: string,
  periodLabel: string,
  metrics: ReportMetrics,
  billing: BillingSummary
): string {
  const lines = [
    `*CIERRE DE CAJA - ${restaurantName.toUpperCase()}*`,
    `Período: ${periodLabel}`,
    ``,
    `*Resumen Financiero*`,
    `• Ventas Brutas: $${metrics.grossSales.toFixed(2)}`,
    billing.billingModel === 'hybrid_pro'
      ? `• Comisión Glubbi: $0.00 (Plan Pro · 0% en todos los canales)`
      : billing.isCommissionModel
      ? `• Comisión Glubbi (${billing.commissionRate}% online sin delivery): -$${metrics.commissionTotal.toFixed(2)}`
      : `• Comisión Glubbi: $0.00 (Plan Activo)`,
    `• *Neto Comercio: $${metrics.netRevenue.toFixed(2)}*`,
    `• Pedidos completados: ${metrics.completedCount} (Ticket prom: $${metrics.averageTicket.toFixed(2)})`,
    ``,
    `*Métodos de Pago*`,
    ...(metrics.paymentBreakdown.length > 0
      ? metrics.paymentBreakdown.map((p) => `• ${p.label}: $${p.amount.toFixed(2)} (${p.count})`)
      : ['• Sin movimientos registrados']),
    ``,
    `*Canales de Venta*`,
    ...(metrics.channelBreakdown.length > 0
      ? metrics.channelBreakdown.map((c) => `• ${c.label}: $${c.amount.toFixed(2)} (${c.count})`)
      : ['• Sin movimientos registrados']),
  ];
  return lines.join('\n');
}
