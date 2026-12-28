import React from 'react';
import { Activity, Bike, Clock3, MapPin, PackageCheck, Radio, Zap } from 'lucide-react';
import { useEnv, ActorRole } from '../../lib/env-context';
import { CityScene } from '../../components/3d/CityScene';

export default function OverviewPage() {
  const { actor, environment, disconnect } = useEnv();
  const isConnected = actor !== null;
  const [role, setRole] = React.useState<ActorRole>('customer');

  const metrics = [
    { label: 'Orders today', value: '—', note: 'Connect API to load live data', icon: PackageCheck },
    { label: 'Riders online', value: '—', note: 'Presence window: 60 seconds', icon: Bike },
    { label: 'Awaiting dispatch', value: '—', note: 'Queue-backed assignment', icon: Clock3 },
    { label: 'Live deliveries', value: '—', note: 'Realtime stream status', icon: Radio },
  ];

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
              <span
                className="inline-flex items-center gap-1 px-2 py-1 text-xs uppercase rounded
                  bg-surface-alt text-dim"
              >
                {environment.toUpperCase()}
              </span>
            </div>
          </div>
        </header>

        {/* Connection Status */}
        <div className="mb-6 p-4 rounded bg-surface-alt border border-border">
          <div className="flex items-start gap-3">
            <span
              className="dot online"
              style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#F3B259' }}
            />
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
                <label className="block text-sm font-medium text-primary mb-2">
                  Order ID
                </label>
                <input
                  placeholder="Enter order ID..."
                  className="w-full rounded border-border px-3 py-2 focus:border-accent focus:outline-none"
                />
              </div>
              <div>
                <button className="primary w-full py-2 px-4 font-medium">
                  Look Up Order
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* City Visualization */}
        <section className="mb-8">
          <CityScene enabled={true} reducedMotion={!isConnected} />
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
                Rider {role === 'rider' ? 'own session' : 'not connected'}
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
              <span
                className="flex items-center gap-2"
                style={{ color: '#F3B259' }}
              >
                <span
                  className="dot online"
                  style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#F3B259' }}
                />
                <span>API Service</span>
              </span>
              <span
                className="flex items-center gap-2"
                style={{ color: '#F3B259' }}
              >
                <span
                  className="dot online"
                  style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#F3B259' }}
                />
                <span>Dispatch Worker</span>
              </span>
              <span
                className="flex items-center gap-2"
                style={{ color: '#F3B259' }}
              >
                <span
                  className="dot online"
                  style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#F3B259' }}
                />
                <span>Realtime Gateway</span>
              </span>
            </div>
          </section>
        </section>
      </div>
    </section>
  );
}