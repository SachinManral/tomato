import { Bike, Loader2, AlertCircle, CheckCircle, XCircle, MapPin } from 'lucide-react';
import React from 'react';
import { useEnv, ActorRole } from '../../lib/env-context';

export default function RidersPage() {
  const { actor, disconnect, environment, apiBaseUrl } = useEnv();
  const isConnected = actor !== null;
  const [role, setRole] = React.useState<ActorRole>('rider');

  const [riderId, setRiderId] = React.useState<string>('');
  const [showForm, setShowForm] = React.useState(false);

  const handleUpdateLocation = React.useCallback(async (lat: number, lng: number) => {
    if (!riderId || !isConnected || !actor) return;
    console.log('Rider location updated:', lat, lng);
  }, [riderId, isConnected, actor]);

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
                  className="w-full rounded border-border px-3 py-2 focus:border-accent focus:outline-none text-sm"
                />
              </label>
              <label className="flex flex-col gap-2">
                <span className="text-sm">Actor Role</span>
                <select
                  className="mt-1 rounded border-border px-3 py-2 focus:border-accent focus:outline-none text-sm"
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
                  onClick={disconnect}
                  className="primary px-4 py-2"
                  disabled={!isConnected}
                >
                  Connect as Rider
                </button>
                <button
                  onClick={disconnect}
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
          </section>
        ) : (
          <section className="p-6 rounded bg-surface-alt border border-border">
            <h3 className="text-sm font-medium text-primary mb-3">Rider Location</h3>
            <p className="text-text-secondary">
              Rider {role === 'rider' ? 'own session' : 'not connected'}
            </p>
            {showForm ? (
              <div>
                <p>
                  <button
                    onClick={() => {
                      handleUpdateLocation(28.47, 77.50);
                      setShowForm(false);
                    }}
                    className="primary px-4 py-2">
                    Upload Location
                  </button>
                  <button onClick={() => setShowForm(false)} className="secondary px-4 py-2">
                    Cancel
                  </button>
                </p>
              </div>
            ) : (
              <p className="text-text-secondary mt-2">
                Enter a rider ID above to begin tracking.
              </p>
            )}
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
                <code>/api/riders/:id/location</code> â€” POST GPS ping (202 accepted)
              </li>
              <li>
                <code>/api/riders/:id/offers</code> â€” GET pending offers for rider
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
