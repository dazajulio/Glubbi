'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import {
  Bell,
  Store,
  Wallet,
  Power,
  CheckCircle2,
  Clock,
  ChefHat,
  PackageCheck,
  XCircle,
  Search,
  LogOut,
  RefreshCw,
  Volume2,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { formatPrice } from '@/lib/utils';

interface MerchantInfo {
  id: string;
  slug: string;
  name: string;
  logo_url?: string | null;
  is_active: boolean;
  is_shift_active: boolean;
  billing_model: string;
  commission_rate: number;
  commission_debt: number;
  max_debt_limit: number;
  currency: string;
}

interface OrderItem {
  product_name: string;
  quantity: number;
  subtotal: number;
}

interface LiveOrder {
  id: string;
  order_number?: number | null;
  status: string;
  total_amount: number;
  payment_method?: string | null;
  payment_status?: string | null;
  table_id?: string | null;
  notes?: string | null;
  created_at: string;
  order_items?: OrderItem[];
}

interface QuickProduct {
  id: string;
  name: string;
  base_price: number;
  is_available: boolean;
  image_url?: string | null;
}

const SESSION_KEY = 'glubbi_empresas_session_v1';

function playCashRegisterChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [880, 1174.66, 1567.98];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.08);
      gain.gain.setValueAtTime(0.25, now + i * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.08 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.08);
      osc.stop(now + i * 0.08 + 0.38);
    });
  } catch {
    // ignore audio autoplay restrictions
  }
}

export default function GlubbiEmpresasPage() {
  const [slugInput, setSlugInput] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [authError, setAuthError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const [sessionPin, setSessionPin] = useState<string>('');
  const [merchant, setMerchant] = useState<MerchantInfo | null>(null);
  const [orders, setOrders] = useState<LiveOrder[]>([]);
  const [products, setProducts] = useState<QuickProduct[]>([]);
  const [activeTab, setActiveTab] = useState<'orders' | 'store' | 'cash'>('orders');
  const [productQuery, setProductQuery] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [pushStatus, setPushStatus] = useState<'idle' | 'active' | 'web' | 'denied'>('idle');
  const knownOrderIdsRef = useRef<Set<string>>(new Set());

  const loadDashboard = useCallback(
    async (restaurantId: string, pin: string, silent = false) => {
      if (!silent) setIsRefreshing(true);
      try {
        const res = await fetch('/api/empresas/dashboard', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ restaurantId, pin }),
        });
        const data = await res.json();
        if (res.ok && data.success) {
          setMerchant(data.restaurant);
          const nextOrders: LiveOrder[] = data.orders || [];
          const hasNewPending = nextOrders.some(
            (o) => o.status === 'pending' && knownOrderIdsRef.current.size > 0 && !knownOrderIdsRef.current.has(o.id)
          );
          if (hasNewPending) {
            playCashRegisterChime();
          }
          knownOrderIdsRef.current = new Set(nextOrders.map((o) => o.id));
          setOrders(nextOrders);
          setProducts(data.products || []);
        }
      } finally {
        if (!silent) setIsRefreshing(false);
      }
    },
    []
  );

  const registerNativePush = useCallback(async (restaurantId: string, pin: string) => {
    if (!Capacitor.isNativePlatform()) {
      setPushStatus('web');
      return;
    }
    try {
      await PushNotifications.createChannel({
        id: 'glubbi_orders_alarm',
        name: 'Pedidos Nuevos Glubbi',
        description: 'Alerta sonora inmediata cuando llega un nuevo pedido',
        importance: 5,
        visibility: 1,
        sound: 'caja',
        vibration: true,
      });

      let perm = await PushNotifications.checkPermissions();
      if (perm.receive === 'prompt') {
        perm = await PushNotifications.requestPermissions();
      }
      if (perm.receive !== 'granted') {
        setPushStatus('denied');
        return;
      }

      await PushNotifications.addListener('registration', async (token) => {
        await fetch('/api/empresas/push-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            restaurantId,
            pin,
            fcmToken: token.value,
            platform: Capacitor.getPlatform(),
            deviceName: 'Glubbi Empresas Android',
          }),
        });
        setPushStatus('active');
      });

      await PushNotifications.addListener('pushNotificationReceived', () => {
        playCashRegisterChime();
        loadDashboard(restaurantId, pin, true);
      });

      await PushNotifications.register();
    } catch {
      setPushStatus('web');
    }
  }, [loadDashboard]);

  // Auto-restore saved session
  useEffect(() => {
    try {
      const saved = localStorage.getItem(SESSION_KEY);
      if (!saved) return;
      const parsed = JSON.parse(saved);
      if (parsed?.restaurantId && parsed?.pin) {
        setSessionPin(parsed.pin);
        loadDashboard(parsed.restaurantId, parsed.pin);
        registerNativePush(parsed.restaurantId, parsed.pin);
      }
    } catch {
      // ignore invalid storage
    }
  }, [loadDashboard, registerNativePush]);

  // Live polling every 12s while app is open
  useEffect(() => {
    if (!merchant?.id || !sessionPin) return;
    const interval = setInterval(() => {
      loadDashboard(merchant.id, sessionPin, true);
    }, 12000);
    return () => clearInterval(interval);
  }, [merchant?.id, sessionPin, loadDashboard]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setIsLoggingIn(true);
    try {
      const res = await fetch('/api/empresas/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: slugInput, pin: pinInput }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setAuthError(data.error || 'No se pudo iniciar sesión.');
        return;
      }
      localStorage.setItem(
        SESSION_KEY,
        JSON.stringify({ restaurantId: data.restaurant.id, slug: data.restaurant.slug, pin: pinInput })
      );
      setSessionPin(pinInput);
      setMerchant(data.restaurant);
      await loadDashboard(data.restaurant.id, pinInput);
      await registerNativePush(data.restaurant.id, pinInput);
    } catch {
      setAuthError('Error de conexión. Intenta de nuevo.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem(SESSION_KEY);
    setMerchant(null);
    setSessionPin('');
    setOrders([]);
    setProducts([]);
  };

  const handleOrderStatus = async (orderId: string, status: string) => {
    if (!merchant) return;
    setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status } : o)));
    await fetch('/api/empresas/dashboard', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        restaurantId: merchant.id,
        pin: sessionPin,
        action: 'update_order_status',
        orderId,
        status,
      }),
    });
  };

  const handleToggleShift = async () => {
    if (!merchant) return;
    const nextState = !merchant.is_shift_active;
    setMerchant({ ...merchant, is_shift_active: nextState });
    await fetch('/api/empresas/dashboard', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        restaurantId: merchant.id,
        pin: sessionPin,
        action: 'toggle_shift',
        isShiftActive: nextState,
      }),
    });
  };

  const handleToggleProduct = async (productId: string, currentAvailable: boolean) => {
    if (!merchant) return;
    const nextVal = !currentAvailable;
    setProducts((prev) => prev.map((p) => (p.id === productId ? { ...p, is_available: nextVal } : p)));
    await fetch('/api/empresas/dashboard', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        restaurantId: merchant.id,
        pin: sessionPin,
        action: 'toggle_product',
        productId,
        isAvailable: nextVal,
      }),
    });
  };

  if (!merchant) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl p-7 shadow-2xl space-y-6">
          <div className="text-center space-y-2">
            <div className="w-14 h-14 rounded-2xl bg-orange-500 flex items-center justify-center mx-auto shadow-lg shadow-orange-500/30">
              <Bell className="w-7 h-7 text-white" />
            </div>
            <h1 className="text-2xl font-black tracking-tight">Glubbi Empresas</h1>
            <p className="text-xs text-slate-400">
              Recibe alertas de tus pedidos al instante y controla tu tienda desde el teléfono.
            </p>
          </div>

          {authError && (
            <div className="bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-semibold p-3 rounded-xl text-center">
              {authError}
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                Identificador de tu tienda (Slug)
              </label>
              <input
                type="text"
                required
                value={slugInput}
                onChange={(e) => setSlugInput(e.target.value)}
                placeholder="ej. pescazul o sushi-tei-merida"
                className="w-full px-4 py-3.5 rounded-xl bg-slate-950 border border-slate-800 text-sm font-semibold text-white placeholder:text-slate-600 focus:border-orange-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                PIN de Gerente
              </label>
              <input
                type="password"
                inputMode="numeric"
                required
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder="••••"
                className="w-full px-4 py-3.5 rounded-xl bg-slate-950 border border-slate-800 text-sm font-bold tracking-widest text-white placeholder:text-slate-600 focus:border-orange-500 outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={isLoggingIn}
              className="w-full py-3.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-extrabold text-sm shadow-lg shadow-orange-500/25 transition active:scale-[0.98] disabled:opacity-60 cursor-pointer"
            >
              {isLoggingIn ? 'Verificando...' : 'Entrar a mi Comercio'}
            </button>
          </form>

          <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
            <span>Conexión segura directa a tu panel Glubbi</span>
          </div>
        </div>
      </div>
    );
  }

  const pendingOrders = orders.filter((o) => o.status === 'pending' || o.status === 'preparing' || o.status === 'ready');
  const completedToday = orders.filter((o) => o.status === 'delivered' || o.payment_status === 'paid');
  const salesToday = completedToday.reduce((sum, o) => sum + (Number(o.total_amount) || 0), 0);
  const filteredProducts = products.filter((p) =>
    p.name.toLowerCase().includes(productQuery.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-[#F4F5F8] text-slate-900 pb-24">
      {/* Top App Header */}
      <header className="bg-slate-900 text-white px-4 py-4 sticky top-0 z-30 shadow-md">
        <div className="max-w-xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-orange-500 flex items-center justify-center overflow-hidden shrink-0">
              {merchant.logo_url ? (
                <img src={merchant.logo_url} alt={merchant.name} className="w-full h-full object-cover" />
              ) : (
                <ChefHat className="w-5 h-5 text-white" />
              )}
            </div>
            <div className="min-w-0">
              <h1 className="font-extrabold text-sm truncate">{merchant.name}</h1>
              <div className="flex items-center gap-1.5 text-[10px]">
                <span
                  className={`inline-block w-2 h-2 rounded-full ${
                    merchant.is_shift_active ? 'bg-emerald-400' : 'bg-rose-400'
                  }`}
                />
                <span className="text-slate-300 font-semibold">
                  {merchant.is_shift_active ? 'Tienda Abierta' : 'Tienda Pausada'}
                </span>
                {pushStatus === 'active' && (
                  <span className="text-emerald-400 font-bold">· Push FCM OK</span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => playCashRegisterChime()}
              title="Probar sonido de alerta"
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-orange-400 cursor-pointer"
            >
              <Volume2 className="w-4 h-4" />
            </button>
            <button
              onClick={() => loadDashboard(merchant.id, sessionPin)}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={handleLogout}
              className="p-2 rounded-xl bg-white/10 hover:bg-rose-500/30 text-slate-300 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-xl mx-auto p-4 space-y-4">
        {/* TAB 1: LIVE ORDERS */}
        {activeTab === 'orders' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <Bell className="w-4 h-4 text-orange-500" />
                Pedidos de Hoy ({orders.length})
              </h2>
              {pendingOrders.length > 0 && (
                <span className="text-[11px] font-extrabold bg-orange-100 text-orange-700 px-2.5 py-1 rounded-full">
                  {pendingOrders.length} activos
                </span>
              )}
            </div>

            {orders.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
                <Sparkles className="w-8 h-8 text-orange-400 mx-auto" />
                <p className="font-bold text-slate-800 text-sm">Aún no hay pedidos hoy</p>
                <p className="text-xs text-slate-500">
                  Cuando entre un pedido nuevo, recibirás la alerta al instante aquí y con sonido de caja.
                </p>
              </div>
            ) : (
              orders.map((order) => (
                <div
                  key={order.id}
                  className={`bg-white rounded-2xl border p-4 shadow-sm space-y-3 ${
                    order.status === 'pending' ? 'border-orange-400 ring-2 ring-orange-500/15' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-sm font-black text-slate-900">
                        Pedido #{order.order_number || order.id.slice(0, 6)}
                      </span>
                      <span className="text-[11px] text-slate-400 ml-2">
                        {new Date(order.created_at).toLocaleTimeString('es-VE', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <span className="text-base font-black text-emerald-700">
                      {formatPrice(order.total_amount)}
                    </span>
                  </div>

                  {order.order_items && order.order_items.length > 0 && (
                    <div className="bg-slate-50 rounded-xl p-2.5 space-y-1 text-xs text-slate-700">
                      {order.order_items.map((item, idx) => (
                        <div key={idx} className="flex justify-between">
                          <span>
                            <strong>{item.quantity}x</strong> {item.product_name}
                          </span>
                          <span className="font-semibold">{formatPrice(item.subtotal)}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {order.notes && (
                    <p className="text-[11px] text-slate-600 bg-amber-50/70 border border-amber-100 rounded-lg p-2">
                      {order.notes}
                    </p>
                  )}

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {order.status === 'pending' && (
                      <>
                        <button
                          onClick={() => handleOrderStatus(order.id, 'preparing')}
                          className="py-2.5 rounded-xl bg-orange-500 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Clock className="w-3.5 h-3.5" /> Aceptar / Preparar
                        </button>
                        <button
                          onClick={() => handleOrderStatus(order.id, 'cancelled')}
                          className="py-2.5 rounded-xl bg-rose-50 text-rose-600 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" /> Cancelar
                        </button>
                      </>
                    )}
                    {order.status === 'preparing' && (
                      <button
                        onClick={() => handleOrderStatus(order.id, 'ready')}
                        className="col-span-2 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <PackageCheck className="w-4 h-4" /> Marcar Listo para Entregar
                      </button>
                    )}
                    {order.status === 'ready' && (
                      <button
                        onClick={() => handleOrderStatus(order.id, 'delivered')}
                        className="col-span-2 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" /> Confirmar Entregado y Pagado
                      </button>
                    )}
                    {(order.status === 'delivered' || order.status === 'cancelled') && (
                      <div className="col-span-2 text-center text-[11px] font-bold uppercase tracking-wider text-slate-400 py-1">
                        {order.status === 'delivered' ? '✓ Entregado' : '✕ Cancelado'}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* TAB 2: STORE & STOCK */}
        {activeTab === 'store' && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex items-center justify-between gap-4">
              <div>
                <h2 className="font-extrabold text-slate-900 text-sm">Estado de la Tienda</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {merchant.is_shift_active
                    ? 'Recibiendo pedidos normalmente.'
                    : 'Pausada manualmente desde Glubbi Empresas.'}
                </p>
              </div>
              <button
                onClick={handleToggleShift}
                className={`px-4 py-3 rounded-xl font-extrabold text-xs flex items-center gap-1.5 shrink-0 cursor-pointer transition ${
                  merchant.is_shift_active
                    ? 'bg-emerald-600 text-white'
                    : 'bg-rose-600 text-white'
                }`}
              >
                <Power className="w-4 h-4" />
                {merchant.is_shift_active ? 'Abierta' : 'Pausada'}
              </button>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={productQuery}
                  onChange={(e) => setProductQuery(e.target.value)}
                  placeholder="Buscar producto para agotar o activar..."
                  className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-orange-500"
                />
              </div>

              <div className="divide-y divide-slate-100 max-h-[55vh] overflow-y-auto">
                {filteredProducts.map((p) => (
                  <div key={p.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-800 text-xs truncate">{p.name}</p>
                      <p className="text-[11px] text-slate-400">{formatPrice(p.base_price)}</p>
                    </div>
                    <button
                      onClick={() => handleToggleProduct(p.id, p.is_available)}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-bold shrink-0 cursor-pointer ${
                        p.is_available
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-slate-100 text-slate-500 border border-slate-200'
                      }`}
                    >
                      {p.is_available ? 'Disponible' : 'Agotado'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: CASH TODAY */}
        {activeTab === 'cash' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                <span className="text-[11px] font-bold text-slate-400 uppercase">Ventas de Hoy</span>
                <p className="text-2xl font-black text-slate-900 mt-1">{formatPrice(salesToday)}</p>
                <span className="text-[11px] text-emerald-600 font-semibold">
                  {completedToday.length} completados
                </span>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                <span className="text-[11px] font-bold text-slate-400 uppercase">Cupo Operativo</span>
                <p className="text-2xl font-black text-slate-900 mt-1">
                  ${merchant.commission_debt.toFixed(2)}
                </p>
                <span className="text-[11px] text-slate-500">
                  de ${merchant.max_debt_limit.toFixed(2)} máx.
                </span>
              </div>
            </div>

            <div className="bg-slate-900 text-white rounded-2xl p-5 space-y-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-orange-400">
                Modalidad Activa
              </span>
              <p className="text-sm font-extrabold">
                {merchant.billing_model === 'hybrid_pro'
                  ? 'Plan Pro ($49/mes · 0% en todos los canales)'
                  : `Plan Socio ($0/mes · 0% Mesa QR · ${merchant.commission_rate}% Online)`}
              </p>
            </div>
          </div>
        )}
      </main>

      {/* Bottom Mobile Navigation */}
      <nav className="fixed bottom-0 inset-x-0 bg-white border-t border-slate-200 z-30">
        <div className="max-w-xl mx-auto grid grid-cols-3">
          <button
            onClick={() => setActiveTab('orders')}
            className={`py-3 flex flex-col items-center gap-1 text-[11px] font-bold cursor-pointer ${
              activeTab === 'orders' ? 'text-orange-600' : 'text-slate-400'
            }`}
          >
            <Bell className="w-5 h-5" />
            Pedidos
          </button>
          <button
            onClick={() => setActiveTab('store')}
            className={`py-3 flex flex-col items-center gap-1 text-[11px] font-bold cursor-pointer ${
              activeTab === 'store' ? 'text-orange-600' : 'text-slate-400'
            }`}
          >
            <Store className="w-5 h-5" />
            Tienda
          </button>
          <button
            onClick={() => setActiveTab('cash')}
            className={`py-3 flex flex-col items-center gap-1 text-[11px] font-bold cursor-pointer ${
              activeTab === 'cash' ? 'text-orange-600' : 'text-slate-400'
            }`}
          >
            <Wallet className="w-5 h-5" />
            Caja Hoy
          </button>
        </div>
      </nav>
    </div>
  );
}
