import {
  Search,
  Clock,
  MapPin,
  Shield,
  CheckCircle,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { useEnv } from '../../lib/env-context';
import { useApiConnection } from '../../lib/api';
import { OrderStatus } from '../../types/domain';

export default function OverviewPage() {
  const { actor, isConnected, disconnect } = useApiConnection();
  const { environment } = useEnv();

  const [orderId, setOrderId] = React.useState<string>('');
  const [order, setOrder] = React.useState<any>(null);
  const [loadingOrder, setLoadingOrder] = React.useState(false);
  const [orderError, setOrderError] = React.useState<string | null>(null);

  const [metrics, setMetrics] = React.useState<Array<{
    label: string;
    value: string;
    note: string;
    icon: React.ComponentType<{ size?: number }>;
  }>>([
    { label: 'Orders today', value: '—', note: 'Connect API to load live data', icon: CheckCircle },
    { label: 'Riders online', value: '—', note: 'Presence window: 60 seconds', icon: Bike },
    { label: 'Awaiting dispatch', value: '—', note: 'Queue-backed assignment', icon: Clock },
    { label: 'Live deliveries', value: '—', note: 'Realtime stream status', icon: AlertCircle },
  ]);

  const connectApi = React.useCallback((role: string, id: string, token: string) => {
    useApiConnection({ baseUrl: apiBaseUrl, actorRole: role, actorId: id, token });
  }, [apiBaseUrl]);

  if (!isConnected || !actor) {
    return (
      <section
        className="min-h-screen bg-background p-6 md:p-8 lg:p-12"
        aria-label="Overview - waiting for API connection"
      >
        <div className="max-w-2xl mx-auto text-center">
          <div className="mb-8">
            <Shield size={48} className="mx-auto mb-4 opacity-50" />
          </div>
          <h1 className="text-4xl font-bold text-primary margin-0">
            Tomato Live Operations Console
          </h1>
          <p className="text-text-secondary margin-4">
            <span className="text-dim">Development Mode</span>
          </p>
          <p className="text-text-secondary margin-8">
            Connect to the backend API to load live operational data.
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <button
              onClick={() =>
                connectApi('rider', 'rider-1', 'Bearer test-token-rider')
              }
              className="primary px-6 py-3"
            >
              Connect as Rider
            </button>
            <button
              onClick={() => connectApi('admin', 'admin-1', 'Bearer test-token-admin')}
              className="secondary px-6 py-3"
            >
              Connect as Admin
            </button>
          </div>
        </div>
      </section>
    );
  }

  // API is connected - show real operational data
  const hasValidOrder = orderId && order?.id;

  return (
    <section
      className="min-h-screen bg-background p-6 md:p-8 lg:p-12"
      aria-label="Overview - operations console"
    >
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <header className="mb-8">
          <div className="flex flex-col sm:flex-row justify-between items-start gap-4">
            <div>
              <h1 className="text-5xl font-bold text-primary margin-0">
                Dispatch Overview
              </h1>
              <p className="text-text-secondary margin-2">
                <span className="text-dim">Development Mode</span>
                Your city, in motion. Monitor orders, riders and delivery performance.
              </p>
            </div>
            <div className="flex items-center gap-3">
              < environmentBadge environment={environment} />
              <AvatarSmall />
            </div>
          </div>
        </header>

        {/* Connection Status */}
        <div className="mb-6 p-4 rounded bg-surface-alt border border-border">
          <div className="flex items-start gap-3">
            <dotSvg "dot online" />
            <div>
              <span className="font-medium">API Connected</span>
              <span className="text-text-secondary text-sm">
                Backend service is operational
              </span>
            </div>
          </div>
        </div>

        {/* Operational Metrics */}
        <section className="mb-8">
          <h2 className="text-xs uppercase tracking-wider text-text-secondary mb-3">
            Operational Metrics
          </h2>
          <div className="metric-grid">
            {metrics.map(
              (metric, index) => (
                <article
                  key={metric.label}
                  className="metric-card"
                  aria-label={`${metric.label} metric`}
                >
                  <div className="metric-top">
                    <span>{metric.label}</span>
                    <metric.icon size={14} />
                  </div>
                  <div className="metric-value">{metric.value}</div>
                  <div className="metric-note">{metric.note}</div>
                </article>
              ),
            )}
          </div>
        </section>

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
                  onClick={() => setLoadingOrder(true), setOrderError(null)}
                  className="primary w-full py-2 px-4 font-medium"
                >
                  Look Up Order
                </button>
              </div>
            </div>
          </div>

          {loadingOrder && (
            <div className="mt-4 text-sm text-text-secondary">
              Fetching order {orderId || '—'}...
            </div>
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
              Enter an order ID above to retrieve its details.
            </p>
          )}

          {(!order || !order.id) && (
            <p className="mt-3 text-sm text-text-secondary">
              No order data available. Use the lookup above.
            </p>
          )}
        </section>

        {/* City Visualization */}
        <section className="mb-8">
          <CityScene fallback={!isConnected} />
        </section>

        {/* Rider Offers and Status */}
        <section className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {/* Rider Availability */}
          <section className="p-6 rounded bg-surface-alt border border-border">
            <h3 className="text-sm font-medium text-primary mb-3">Rider Availability</h3>
            <div className="space-y-3">
              <p className="text-text-secondary">
                Presence from 5-second GPS pings
              </p>
              <p className="text-text-secondary text-sm">
                60 second offline threshold
              </p>
              <p className="text-text-secondary text-sm">
                Rider {actor?.role === 'rider' ? 'own session' : 'not connected'}
              </p>
            </div>
          </section>

          {/* Dispatch Queue */}
          <section className="p-6 rounded bg-surface-alt border border-border">
            <h3 className="text-sm font-medium text-primary mb-3">Dispatch Queue</h3>
            <div className="space-y-3">
              <p className="text-text-secondary">
                Orders ready for rider assignment
              </p>
              <p className="text-text-secondary text-sm">
                30-second offer window
              </p>
              <p className="text-text-secondary text-sm">
                Offers expire after 30s, then next candidate is attempted
              </p>
            </div>
          </section>

          {/* System Health */}
          <section className="p-6 rounded bg-surface-alt border border-border">
            <h3 className="text-sm font-medium text-primary mb-3">System Health</h3>
            <div className="space-y-3">
              <p className="flex items-center gap-2">
                <dotSvg "dot online" />
                <span>API Service</span>
              </p>
              <p className="flex items-center gap-2">
                <dotSvg "dot online" />
                <span>Dispatch Worker</span>
              </p>
              <p className="flex items-center gap-2">
                <dotSvg "dot online" />
                <span>Realtime Gateway</span>
              </p>
            </div>
          </section>
        </section>
      </div>
    </section>
  );
}

function environmentBadge({ environment }: { environment: Environment }) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-1 text-xs uppercase rounded 
        ${environment === 'development' ? 'bg-surface-alt text-dim' : 'bg-primary text-primary-foreground'}`}
    >
      {environment.toUpperCase()}
    </span>
  );
}

function dotSvg(className: string) {
  return (
    <svg
      className={className}
      width={8}
      height={8}
      role="img"
      aria-hidden="true"
    >
      <circle cx="4" cy="4" r="4" fill="currentColor" />
    </svg>
  );
}