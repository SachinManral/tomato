import {
  Bike,
  Loader2,
  AlertCircle,
  CheckCircle,
  XCircle,
  MapPin,
} from 'lucide-react';
import { useEnv } from '../../lib/env-context';
import { useApiConnection } from '../../lib/api';
import type { OrderStatus } from '../../types/domain';

export default function RidersPage() {
  const { actor, isConnected, disconnect } = useApiConnection();
  const { environment } = useEnv();

  const [riderId, setRiderId] = React.useState<string>('');
  const [riderLocation, setRiderLocation] = React.useState<any>(null);
  const [loadingLocation, setLoadingLocation] = React.useState(false);
  const [locationError, setLocationError] = React.useState<string | null>(null);

  const [pendingOffers, setPendingOffers] = React.useState<any[]>([]);
  const [loadingOffers, setLoadingOffers] = React.useState(false);
  const [offersError, setOffersError] = React.useState<string | null>(null);

  const connectApi = React.useCallback((role: string, id: string, token: string) => {
    useApiConnection({ baseUrl: apiBaseUrl, actorRole: role, actorId: id, token });
  }, [apiBaseUrl]);

  // Update rider location
  const handleUpdateLocation = React.useCallback(async (body: {
    lat: number;
    lng: number;
    heading?: number;
    speed_mps?: number;
    recorded_at?: string;
  }) => {
    if (!riderId || !isConnected || !actor) return;
    setLoadingLocation(true);
    setLocationError(null);

    const result = await fetch(
      `${apiBaseUrl}/api/riders/${riderId}/location`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${actor.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        cache: 'no-store',
      }
    );

    setLoadingLocation(false);

    if (!result.ok) {
      const errorData = await result.json().catch(() => ({}));
      setLocationError(errorData.error?.message || `Location update failed (${result.status})`);
      return;
    }

    const data = await result.json();
    setRiderLocation(data);
  }, [riderId, actor?.token, isConnected]);

  // Load pending offers
  React.useEffect(() => {
    if (!isConnected || !actor || actor.role !== 'rider') return;
    setLoadingOffers(true);
    setOffersError(null);

    const loadOffers = async () => {
      const result = await fetch(
        `${apiBaseUrl}/api/riders/${riderId}/offers`,
        {
          headers: {
            'Authorization': `Bearer ${actor.token}`,
            'Content-Type': 'application/json',
          },
          cache: 'no-store',
        }
      );

      setLoadingOffers(false);

      if (!result.ok) {
        const errorData = await result.json().catch(() => ({}));
        setOffersError(errorData.error?.message || `Failed to load offers (${result.status})`);
        return;
      }

      const data = await result.json();
      setPendingOffers(data.offers || []);
    };

    loadOffers();
  }, [isConnected, actor, riderId, pendingOffers]);

  // Watch for location changes
  React.useEffect(() => {
    if (riderLocation) {
      setRiderLocation(prev => ({
        ...prev,
        lastUpdate: new Date().toLocaleTimeString(),
        ...riderLocation,
      }));
    }
  }, [riderLocation]);

  return (
    <section
      className="min-h-screen bg-background p-6 md:p-8 lg:p-12"
      aria-label="Riders - rider tools"
    >
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <header className="mb-8">
          <h1 className="text-5xl font-bold text-primary margin-0">
            Rider Tools
          </h1>
          <p className="text-text-secondary margin-4">
            Rider location ingestion, offer management and availability.
          </p>
        </header>

        {/* API Connection Panel */}
        {!isConnected || !actor ? (
          <section className="mb-8 p-6 rounded bg-surface-alt border border-border">
            <h3 className="text-sm font-medium text-primary mb-3">API Connection</h3>
            <p className="text-text-secondary mb-4">
              Connect to the backend API to manage rider location and view pending offers.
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
                  <option value="rider">Rider</option>
                  <option value="admin">Admin</option>
                </select>
              </label>
              <label className="flex flex-col gap-2">
                <span className="text-sm">Rider ID</span>
                <input
                  type="text"
                  value={riderId || 'rider-1'}
                  onChange={(e) => setRiderId(e.target.value)}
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
                  onClick={() => connectApi('rider', 'rider-1', 'Bearer test-token-rider')}
                  className="primary px-4 py-2"
                  disabled={isConnected}
                >
                  Connect as Rider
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
        ) : (
          <section className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {/* Rider Location */}
            <section className="p-6 rounded bg-surface-alt border border-border">
              <h3 className="text-sm font-medium text-primary mb-3">Rider Location</h3>
              {!riderId ? (
                <p className="text-text-secondary">Enter a rider ID to begin.</p>
              ) : (
                <div>
                  {riderLocation ? (
                    <div className="space-y-3">
                      <p className="flex items-center gap-2">
                        <dotSvg "dot online" />
                        <span>
                          Last seen:{' '}
                          {riderLocation.last_seen_at ? new Date(riderLocation.last_seen_at).toLocaleString() : '—'}
                        </span>
                      </p>
                      {riderLocation.location_recorded_at && (
                        <p className="flex items-center gap-2">
                          <dotSvg "dot online" />
                          <span>
                            Location recorded:{' '}
                            {new Date(riderLocation.location_recorded_at).toLocaleTimeString()}
                          </span>
                        </p>
                      )}
                      <p className="text-xs text-text-secondary">
                        {riderLocation.accepted ? 'Accepted' : 'Pending'}
                      </p>
                    </div>
                  ) : (
                    <p className="text-text-secondary">
                      No location data yet. Use the form below to upload a GPS sample.
                    </p>
                  )}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const body = {
                        lat: 28.47 + (Math.random() - 0.5) * 0.1,
                        lng: 77.50 + (Math.random() - 0.5) * 0.1,
                        heading: Math.floor(Math.random() * 360),
                        speed_mps: (Math.random() * 5 + 1).toFixed(1),
                      };
                      handleUpdateLocation(body);
                    }}
                  >
                    <div className="grid grid-cols-1 gap-2 mb-3">
                      <div>
                        <label className="block text-xs text-text-secondary mb-1">Latitude</label>
                        <input
                          type="number"
                          step="0.0001"
                          min="-90"
                          max="90"
                          value={riderLocation?.lat?.toFixed(4) || ''}
                          onChange={(e) => {}}
                          className="rounded border-border px-2 py-1 text-sm focus:border-primary focus:outline-none w-full"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-text-secondary mb-1">Longitude</label>
                        <input
                          type="number"
                          step="0.0001"
                          min="-180"
                          max="180"
                          value={riderLocation?.lng?.toFixed(4) || ''}
                          onChange={(e) => {}}
                          className="rounded border-border px-2 py-1 text-sm focus:border-primary focus:outline-none w-full"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 mb-3">
                      <div>
                        <label className="block text-xs text-text-secondary mb-1">Heading</label>
                        <input
                          type="number"
                          min="0"
                          max="359"
                          value={riderLocation?.heading?.toString() || ''}
                          onChange={(e) => {}}
                          className="rounded border-border px-2 py-1 text-sm focus:border-primary focus:outline-none w-full"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-text-secondary mb-1">Speed (m/s)</label>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.1"
                          value={riderLocation?.speed_mps?.toString() || ''}
                          onChange={(e) => {}}
                          className="rounded border-border px-2 py-1 text-sm focus:border-primary focus:outline-none w-full"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      className="primary w-full py-2 rounded text-sm font-medium"
                    >
                      Upload Location
                    </form>
                    </button>
                  </form>
                  </div>
                ) : (
                  <p className="text-text-secondary">
                    Enter a rider ID to begin.
                  </p>
                )}
              )}
            </section>

            {/* Pending Offers */}
            <section className="p-6 rounded bg-surface-alt border border-border">
              <h3 className="text-sm font-medium text-primary mb-3">Pending Offers</h3>
              {pendingOffers.length === 0 ? (
                <p className="text-text-secondary">No pending offers.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {pendingOffers.map((offer: any, index: number) => (
                    <li key={offer.offer_id} className="p-3 rounded bg-border border-border">
                      <div className="font-mono break-all">{offer.offer_id}</div>
                      <div className="font-mono break-all">{offer.order_id}</div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* System Status */}
            <section className="p-6 rounded bg-surface-alt border border-border">
              <h3 className="text-sm font-medium text-primary mb-3">System Status</h3>
              <div className="space-y-2 text-sm">
                <p className="flex items-center gap-2">
                  <dotSvg "dot online" />
                  <span>Rider Service</span>
                </p>
                <p className="flex items-center gap-2">
                  <dotSvg "dot online" />
                  <span>Offer Manager</span>
                </p>
                <p className="flex items-center gap-2">
                  <dotSvg "dot online" />
                  <span>Capacity Enforcer</span>
                </p>
              </div>
            </section>
          </section>
        )}

        {/* API Unavailable State */}
        {!isConnected || !actor ? (
          <div className="mt-8 p-6 rounded bg-surface-alt border border-border">
            <h3 className="text-primary mb-3">API Not Connected</h3>
            <p className="text-text-secondary mb-4">
              Connect to the backend API to manage rider location and view pending offers.
            </p>
            <p className="text-text-secondary">
              Available APIs:
            </p>
            <ul className="list-disc list-inside text-sm text-text-secondary space-y-1">
              <li>
                <code>/api/riders/:id/location</code> — POST GPS ping (202 accepted)
              </li>
              <li>
                <code>/api/riders/:id/offers</code> — GET pending offers for rider
              </li>
            </ul>
            <p className="text-text-secondary text-sm">
              Rider presence: 5-second GPS pings, 60-second offline threshold.
            </p>
          </div>
        ) : null}
      </div>
    </section>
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