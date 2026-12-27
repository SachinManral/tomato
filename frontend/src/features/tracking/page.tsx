import {
  MapPin,
  Loader2,
  AlertCircle,
  CheckCircle,
  XCircle,
  Clock,
} from 'lucide-react';
import { useEnv } from '../../lib/env-context';
import { useApiConnection } from '../../lib/api';
import type { OrderStatus } from '../../types/domain';

export default function TrackingPage() {
  const { actor, isConnected, disconnect } = useApiConnection();
  const { environment } = useEnv();

  const [orderId, setOrderId] = React.useState<string>('');
  const [order, setOrder] = React.useState<any>(null);
  const [loadingOrder, setLoadingOrder] = React.useState(false);
  const [orderError, setOrderError] = React.useState<string | null>(null);
  const [sseReady, setSseReady] = React.useState(false);

  const connectApi = React.useCallback((role: string, id: string, token: string) => {
    useApiConnection({ baseUrl: apiBaseUrl, actorRole: role, actorId: id, token });
  }, [apiBaseUrl]);

  // Look up order
  const handleLookupOrder = React.useCallback(async () => {
    if (!orderId.trim()) {
      setOrderError('Please enter an order ID');
      return;
    }
    setLoadingOrder(true);
    setOrderError(null);
    setOrder(null);
    setSseReady(false);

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
    setSseReady(true);
  }, [orderId, apiBaseUrl, actor?.token]);

  return (
    <section
      className="min-h-screen bg-background p-6 md:p-8 lg:p-12"
      aria-label="Tracking - order tracking"
    >
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <header className="mb-8">
          <h1 className="text-5xl font-bold text-primary margin-0">
            Order Tracking
          </h1>
          <p className="text-text-secondary margin-4">
            Real-time order status and location updates.
          </p>
        </header>

        {/* API Connection Panel */}
        {!isConnected || !actor ? (
          <section className="mb-8 p-6 rounded bg-surface-alt border border-border">
            <h3 className="text-sm font-medium text-primary mb-3">API Connection</h3>
            <p className="text-text-secondary mb-4">
              Connect to the backend API to look up orders and view tracking information.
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

        {/* Order Lookup */}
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
            <section className="mt-6 p-4 rounded bg-surface-alt border border-border">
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
              </dl>
            </section>
          )}

          {!hasValidOrder && (
            <p className="mt-3 text-sm text-text-secondary">
              Enter an order ID above to retrieve its tracking information.
            </p>
          )}

          {order && !order.id && (
            <p className="mt-3 text-sm text-text-secondary">
              No order found with that ID.
            </p>
          )}
        </section>

        {/* Tracking Interface */}
        {hasValidOrder && order && (
          <section className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {/* Current Status */}
            <section className="p-6 rounded bg-surface-alt border border-border">
              <h3 className="text-sm font-medium text-primary mb-3">Current Status</h3>
              <p className="text-4xl font-bold text-primary">{order.status}</p>
              <p className="text-text-secondary text-sm mt-1">
                {order.payment_status ? `Payment: ${order.payment_status}` : ''}
              </p>
              <p className="text-text-secondary text-sm mt-2">
                Order ID: {order.id}
              </p>
            </section>

            {/* SSE Status (placeholder - not yet implemented) */}
            <section className="p-6 rounded bg-surface-alt border border-border">
              <h3 className="text-sm font-medium text-primary mb-3">Live Tracking (SSE)</h3>
              <p className="text-text-secondary">
                The SSE tracking stream (`/api/orders/:id/track`) is not yet implemented.
                When implemented, it will provide:
              </p>
              <ul className="list-disc list-inside text-sm text-text-secondary space-y-1">
                <li>Real-time status updates</li>
                <li>Rider location with grounded ETA</li>
                <li>Reconnect support via Last-Event-ID</li>
                <li>Heartbeat comments</li>
                <li>Disconnect cleanup</li>
              </ul>
              <p className="text-text-secondary text-sm">
                Tracking state is currently viewed through the order details above.
              </p>
            </section>

            {/* Order Timeline */}
            <section className="p-6 rounded bg-surface-alt border border-border">
              <h3 className="text-sm font-medium text-primary mb-3">Status Timeline</h3>
              <p className="text-xs text-text-secondary">
                Main forward path: <code>PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED</code>
              </p>
              <div className="mt-3 space-y-1">
                <div className={`status-badge ${order.status.toLowerCase()}`} mr-2>
                  {order.status}
                </div>
              </div>
              <p className="text-xs text-text-secondary">
                Cancellation rules are permission-aware and explicit. Only the owning restaurant
                or an admin may cancel while payment is PENDING.
              </p>
            </section>
          </section>
        )}

        {/* API Unavailable State */}
        {!isConnected || !actor ? (
          <div className="mt-8 p-6 rounded bg-surface-alt border border-border">
            <h3 className="text-primary mb-3">API Not Connected</h3>
            <p className="text-text-secondary mb-4">
              Connect to the backend API to look up orders and view tracking information.
            </p>
            <p className="text-text-secondary">
              The SSE tracking route (`/api/orders/:id/track`) is not yet implemented.
              When Phase 8 is deployed, customers will receive realtime status and location
              updates with grounded ETA, reconnect support and disconnect cleanup.
            </p>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function hasValidOrder(order: any) {
  return order && order.id && order.status;
}