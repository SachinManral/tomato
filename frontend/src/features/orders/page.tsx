import { PackageCheck, Clock, Loader2, AlertCircle, XCircle, CheckCircle, Calendar, MapPin, LucideIcon } from 'lucide-react';
import { useEnv } from '../../lib/env-context';
import { useApiConnection } from '../../lib/api';
import type { OrderStatus } from '../../types/domain';

export default function OrdersPage() {
  const { actor, isConnected, disconnect } = useApiConnection();
  const { environment } = useEnv();

  const [orderId, setOrderId] = React.useState<string>('');
  const [order, setOrder] = React.useState<any>(null);
  const [loadingOrder, setLoadingOrder] = React.useState(false);
  const [orderError, setOrderError] = React.useState<string | null>(null);
  const [statusTransition, setStatusTransition] = React.useState<'PLACED' | 'ACCEPTED' | 'READY' | 'PICKED_UP' | 'DELIVERED' | 'CANCELLED'>('PLACED');
  const [transitionLoading, setTransitionLoading] = React.useState(false);

  const connectApi = React.useCallback((role: string, id: string, token: string) => {
    useApiConnection({ baseUrl: apiBaseUrl, actorRole: role, actorId: id, token });
  }, [apiBaseUrl]);

  // Look up order by ID
  const handleLookupOrder = React.useCallback(async () => {
    if (!orderId.trim()) {
      setOrderError('Please enter an order ID');
      return;
    }
    setLoadingOrder(true);
    setOrderError(null);
    setOrder(null);

    const result = await fetch(
      `${apiBaseUrl}/api/orders/${orderId}`,
      {
        headers: {
          'Authorization': `Bearer ${actor?.token || ''}`,
          'Content-Type': 'application/json',
        },
        cache: 'no-store',
      }
    );

    setLoadingOrder(false);

    if (!result.ok) {
      const errorData = await result.json().catch(() => ({}));
      setOrderError(errorData.error?.message || `Order not found (${result.status})`);
      return;
    }

    const data = await result.json();
    setOrder(data);
  }, [orderId, apiBaseUrl, actor?.token]);

  // Handle status transition
  const handleTransition = React.useCallback(async () => {
    if (!orderId || !order || !actor) return;
    setTransitionLoading(true);
    setOrderError(null);

    const result = await fetch(
      `${apiBaseUrl}/api/orders/${orderId}/status`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${actor.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ newStatus: statusTransition }),
        cache: 'no-store',
      }
    );

    setTransitionLoading(false);

    if (!result.ok) {
      const errorData = await result.json().catch(() => ({}));
      setOrderError(errorData.error?.message || `Transition failed (${result.status})`);
      return;
    }

    const data = await result.json();
    setOrder(data);
    setStatusTransition(order.status as any);
  }, [orderId, actor?.token, statusTransition]);

  // Valid transitions based on current status
  const validTransitions = React.useMemo(() => {
    const status = order?.status;
    if (!status) return [];

    const transitions: Record<string, string[]> = {
      PLACED: ['ACCEPTED', 'CANCELLED'],
      ACCEPTED: ['READY', 'CANCELLED'],
      READY: ['PICKED_UP', 'CANCELLED'],
      PICKED_UP: ['DELIVERED'],
      DELIVERED: [],
      CANCELLED: [],
    };

    return transitions[status] || [];
  }, [order?.status]);

  return (
    <section
      className="min-h-screen bg-background p-6 md:p-8 lg:p-12"
      aria-label="Orders - order lookup"
    >
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <header className="mb-8">
          <h1 className="text-5xl font-bold text-primary margin-0">
            Order Lookup
          </h1>
          <p className="text-text-secondary margin-4">
            Retrieve order details and authorized status transitions.
          </p>
        </header>

        {/* API Connection Panel */}
        {!isConnected || !actor ? (
          <section className="mb-8 p-6 rounded bg-surface-alt border border-border">
            <h3 className="text-sm font-medium text-primary mb-3">API Connection</h3>
            <p className="text-text-secondary mb-4">
              Connect to the backend API to look up orders and perform status transitions.
            </p>
            <div className="space-y-3">
              <label className="flex flex-col gap-2">
                <span className="text-sm">API Base URL</span>
                <input
                  type="text"
                  value={apiBaseUrl || 'http://localhost:4000'}
                  onChange={(e) => {}}
                  className="border-rounded px-3 py-2 w-full focus:border-primary focus:outline-none text-sm"
                />
              </label>
              <label className="flex flex-col gap-2">
                <span className="text-sm">Actor Role</span>
                <select
                  className="mt-1 rounded border-border px-3 py-2 focus:border-primary focus:outline-none text-sm"
                  disabled={isConnected}
                >
                  <option value="customer">Customer</option>
                  <option value="restaurant">Restaurant</option>
                  <option value="rider">Rider</option>
                  <option value="admin">Admin</option>
                </select>
              </label>
              <label className="flex flex-col gap-2">
                <span className="text-sm">Actor ID</span>
                <input
                  type="text"
                  className="mt-1 rounded border-border px-3 py-2 focus:border-primary focus:outline-none text-sm"
                  disabled={isConnected}
                />
              </label>
              <label className="flex flex-col gap-2">
                <span className="text-sm">Bearer Token</span>
                <input
                  type="password"
                  className="mt-1 rounded border-border px-3 py-2 focus:border-primary focus:outline-none text-sm"
                  disabled={isConnected}
                />
              </label>
              <div className="flex gap-2">
                <button
                  onClick={() => connectApi('customer', 'cust-1', 'Bearer test-token-customer')}
                  className="primary px-4 py-2"
                  disabled={isConnected}
                >
                  Connect as Customer
                </button>
                <button
                  onClick={() => connectApi('admin', 'admin-1', 'Bearer test-token-admin')}
                  className="secondary px-4 py-2"
                  disabled={isConnected}
                >
                  Connect as Admin
                </button>
                <button
                  onClick={disconnect}
                  className="ghost px-4 py-2"
                  disabled={!isConnected}
                >
                  Disconnect
                </button>
              </div>
            </div>
          </section>
        ) : null}

        {/* Order Lookup Form */}
        <section className="mb-8">
          <div className="card light p-6 mb-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="block text-sm font-medium text-text-primary mb-2">
                  Order ID
                </label>
                <input
                  value={orderId}
                  onChange={(e) => setOrderId(e.target.value)}
                  placeholder="Enter order ID..."
                  className="w-full rounded border-border px-3 py-2 focus:border-primary focus:outline-none"
                />
              </div>
              <div>
                <button
                  onClick={handleLookupOrder}
                  disabled={loadingOrder || !orderId.trim()}
                  className="primary w-full py-2 px-4 font-medium"
                  >
                  {loadingOrder ? 'Loading…' : 'Look Up Order'}
                </button>
              </div>
            </div>
          </div>

          {loadingOrder && (
            <p className="mt-2 text-sm text-text-secondary">Fetching order {orderId || '—'}...</p>
          )}

          {orderError && (
            <p className="mt-2 text-sm text-red-600">{orderError}</p>
          )}

          {hasValidOrder && order && (
            <div className="mt-6 p-4 rounded bg-surface-alt border border-border">
              <h3 className="text-sm font-medium text-primary mb-3">Order Details</h3>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <dt className="text-text-secondary uppercase text-xs mb-1">Order ID</dt>
                  <dd className="font-mono break-all">{order.id}</dd>
                </div>
                <div>
                  <dt className="text-text-secondary uppercase text-xs mb-1">Status</dt>
                  <dd>
                    <span
                      className={`status-badge ${order.status.toLowerCase()}`}>
                      {order.status}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt className="text-text-secondary uppercase text-xs mb-1">Total</dt>
                  <dd className="font-mono">${order.total?.toFixed(2) || '—'}</dd>
                </div>
                <div>
                  <dt className="text-text-secondary uppercase text-xs mb-1">Payment Status</dt>
                  <dd>{order.payment_status || '—'}</dd>
                </div>
                <div>
                  <dt className="text-text-secondary uppercase text-xs mb-1">Created</dt>
                  <dd>
                    <time>{order.created_at ? new Date(order.created_at).toLocaleString() : '—'}</time>
                  </dd>
                </div>
                <div>
                  <dt className="text-text-secondary uppercase text-xs mb-1">Delivery Address</dt>
                  <dd>{order.delivery_address?.line1 || '—'}</dd>
                </div>
              </dl>
            </div>
          )}

          {!hasValidOrder && (
            <p className="mt-3 text-sm text-text-secondary">
              Enter an order ID above to retrieve its details.
            </p>
          )}

          {order && !order.id && (
            <p className="mt-3 text-sm text-text-secondary">
              No order found with that ID.
            </p>
          )}
        </section>

        {/* Status Transition Controls */}
        {order && order.status !== 'DELIVERED' && order.status !== 'CANCELLED' && (
          <section className="mb-8">
            <h2 className="text-sm font-medium text-primary mb-3">Status Transition</h2>
            <p className="text-text-secondary text-sm mb-4">
              The current order status is <strong>{order.status}</strong>. Allowed transitions:
            </p>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleTransition();
              }}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {validTransitions.map((transition: string) => (
                  <div key={transition}>
                    <label
                      className="flex items-center gap-2 rounded border-border px-3 py-2 cursor-pointer hover:bg-surface-alt transition-colors"
                      onClick={() => setStatusTransition(transition as any)}
                    >
                      <span className="text-sm font-medium text-text-secondary">
                        {transition}
                      </span>
                      {transition === (order.status as any) && (
                        <span className="ml-2 text-xs bg-surface-alt rounded px-1.5 py-0.5">
                          no-op
                        </span>
                      )}
                    </label>
                  </div>
                ))}
              </div>

              <div className="mt-4 flex gap-2">
                <button
                  type="submit"
                  disabled={transitionLoading}
                  className="primary flex-1 py-2 rounded text-sm font-medium"
                >
                  {transitionLoading ? 'Applying…' : 'Apply Transition'}
                </button>
                <button
                  type="button"
                  onClick={() => setStatusTransition(order.status as any)}
                  className="secondary flex-1 py-2 rounded text-sm font-medium"
                >
                  Revert
                </button>
              </div>
            </form>

            {transitionLoading && (
              <p className="mt-2 text-sm text-text-secondary">Applying status transition…</p>
            )}

            {orderError && (
              <p className="mt-2 text-sm text-red-600">{orderError}</p>
            )}
          </section>
        )}

        {/* SSE Tracking Note */}
        <section className="mt-8 p-6 rounded bg-surface-alt border border-border">
          <h3 className="text-sm font-medium text-primary mb-3">Tracking (SSE)</h3>
          <p className="text-text-secondary">
            The SSE tracking route (`/api/orders/:id/track`) is not yet implemented.
            When available, it will provide a realtime stream of order status updates
            with grounded ETA, reconnect support, and disconnect cleanup.
          </p>
          <p className="text-text-secondary text-sm">
            Tracking state is currently viewed through the order lookup interface.
          </p>
        </section>
      </div>
    </section>
  );
}

function hasValidOrder(order: any) {
  return order && order.id && order.status;
}