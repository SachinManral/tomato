import { Zap, Clock3, Loader2, AlertCircle, TrendingUp, Search, PackageCheck, Bike, MapPin, XCircle } from 'lucide-react';
import { useEnv } from '../../lib/env-context';

export default function DispatchPage() {
  const { actor, disconnect, environment, apiBaseUrl } = useEnv();
  const isConnected = actor !== null;

  const offerWindow = 30;
  const offlineThreshold = 60;

  return (
    <section
      className="min-h-screen bg-background p-6 md:p-8 lg:p-12"
      aria-label="Dispatch - operations view"
    >
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <header className="mb-8">
          <h1 className="text-5xl font-bold text-primary margin-0">
            Dispatch Operations
          </h1>
          <p className="text-text-secondary margin-4">
            Asynchronous order assignment to eligible riders.
          </p>
        </header>

        {/* System Rules */}
        <section className="mb-6 p-4 rounded bg-surface-alt border border-border">
          <h3 className="text-sm font-medium text-primary mb-2">System Rules</h3>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2 lg:grid-cols-4">
            <div className="p-3 rounded bg-border border-border text-xs">
              <div className="font-medium text-primary">Offer Window</div>
              <div className="text-primary font-semibold">{offerWindow}s</div>
              <p className="text-text-secondary text-xs">after offer creation</p>
            </div>
            <div className="p-3 rounded bg-border border-border text-xs">
              <div className="font-medium text-primary">Rider Offline</div>
              <div className="text-primary font-semibold">{offlineThreshold}s</div>
              <p className="text-text-secondary text-xs">without GPS ping</p>
            </div>
            <div className="p-3 rounded bg-border border-border text-xs">
              <div className="font-medium text-primary">Status Path</div>
              <div className="text-primary font-semibold">
                PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED
              </div>
            </div>
            <div className="p-3 rounded bg-border border-border text-xs">
              <div className="font-medium text-primary">Cancellation</div>
              <div className="text-primary font-semibold">
                Restaurant or admin only, while PENDING
              </div>
            </div>
          </div>
        </section>

        {!isConnected || !actor ? (
          <div className="mb-8 p-6 rounded bg-surface-alt border border-border">
            <h3 className="text-sm font-medium text-primary mb-3">API Connection</h3>
            <p className="text-text-secondary mb-4">
              Connect to the backend to view live dispatch operations and rider data.
            </p>
            <div className="space-y-3">
              <label className="flex flex-col gap-2">
                <span className="text-sm">API Base URL</span>
                <input
                  type="text"
                  value={apiBaseUrl || 'http://localhost:4000'}
                  onChange={(e) => {}}
                  className="w-full rounded border-border px-3 py-2 focus:border-accent focus:outline-none text-sm"
                />
              </label>
              <label className="flex flex-col gap-2">
                <span className="text-sm">Actor Role</span>
                <select
                  className="mt-1 rounded border-border px-3 py-2 focus:border-accent focus:outline-none text-sm"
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
                  className="mt-1 rounded border-border px-3 py-2 focus:border-accent focus:outline-none text-sm"
                  disabled={isConnected}
                />
              </label>
              <label className="flex flex-col gap-2">
                <span className="text-sm">Bearer Token</span>
                <input
                  type="password"
                  className="mt-1 rounded border-border px-3 py-2 focus:border-accent focus:outline-none text-sm"
                  disabled={isConnected}
                />
              </label>
              <div className="flex gap-2">
                <button
                  onClick={() => disconnect()}
                  className="primary px-4 py-2"
                  disabled={!isConnected}
                >
                  Connect as Rider
                </button>
                <button
                  onClick={() => disconnect()}
                  className="secondary px-4 py-2"
                  disabled={!isConnected}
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
          </div>
        ) : (
          <section className="mb-8">
            {/* Active Order */}
            <article className="card light p-6 mb-6">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div>
                  <h3 className="text-sm font-medium text-primary mb-2">Active Order</h3>
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <dt className="text-text-secondary uppercase text-xs mb-1">Order ID</dt>
                      <dd className="font-mono break-all">—</dd>
                    </div>
                    <div>
                      <dt className="text-text-secondary uppercase text-xs mb-1">Status</dt>
                      <dd>
                        <span className="status-badge placed">PLACED</span>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-text-secondary uppercase text-xs mb-1">Total</dt>
                      <dd className="font-mono">—</dd>
                    </div>
                  </dl>
                </div>
                <div>
                  <button className="w-full py-2 rounded bg-border text-sm text-primary hover:bg-border-hover transition-colors">
                    Close
                  </button>
                </div>
              </div>
            </article>

            {/* Dispatch Workflow Summary */}
            <section className="space-y-4">
              <section>
                <h4 className="text-sm font-medium text-primary mb-2">Workflow</h4>
                <ol className="list-decimal list-inside space-y-1 text-xs text-text-secondary">
                  <li>
                    <strong>READY transition</strong> publishes a dispatch event via the transactional outbox.
                  </li>
                  <li>
                    <strong>Dispatch worker</strong> queries eligible riders within the configured radius.
                  </li>
                  <li>
                    <strong>Offer creation</strong> — one pending offer per order, valid for {offerWindow}s.
                  </li>
                  <li>
                    <strong>Rider acceptance</strong> — rider accepts offer before expiry; offer ownership is verified.
                  </li>
                  <li>
                    <strong>Next candidate</strong> — if offer expires or is rejected, the next eligible rider is attempted.
                  </li>
                </ol>
              </section>

              <section>
                <h4 className="text-sm font-medium text-primary mb-2">Offer Expiry Progression</h4>
                <p className="text-xs text-text-secondary">
                  When an offer expires, capacity is released exactly once and the next eligible rider is attempted.
                  The delayed queue job is a wake-up mechanism, not the authority — acceptance always checks durable state.
                </p>
              </section>

              <section>
                <h4 className="text-sm font-medium text-primary mb-2">Rider Capacity</h4>
                <p className="text-xs text-text-secondary">
                  A rider cannot receive multiple outstanding offers that collectively exceed capacity.
                </p>
              </section>
            </section>
          </section>
        )}

        {/* API Unavailable State */}
        {!isConnected || !actor ? (
          <div className="mt-8 p-6 rounded bg-surface-alt border border-border">
            <h3 className="text-primary mb-3">API Not Connected</h3>
            <p className="text-text-secondary mb-4">
              Connect to the backend API to view live dispatch operations, rider offers, and active orders.
            </p>
            <p className="text-text-secondary">
              The dispatch workflow is: READY → dispatch worker → offer → rider acceptance → next candidate when necessary.
            </p>
            <p className="text-text-secondary text-sm">
              Offer window: 30 seconds. Rider offline threshold: 60 seconds without GPS ping.
            </p>
          </div>
        ) : null}
      </div>
    </section>
  );
}