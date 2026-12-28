import { Activity, ArrowUpRight, Bike, Clock3, MapPin, PackageCheck, Radio, Zap } from 'lucide-react';

const metrics = [
  { label: 'Orders today', value: '—', note: 'Connect API to load live data', icon: PackageCheck },
  { label: 'Riders online', value: '—', note: 'Presence window: 60 seconds', icon: Bike },
  { label: 'Awaiting dispatch', value: '—', note: 'Queue-backed assignment', icon: Clock3 },
  { label: 'Live deliveries', value: '—', note: 'Realtime stream status', icon: Radio },
];

export default function HomePage() {
  return (
    <main className="app-shell">
      <a href="#overview" className="skip-link">Skip to overview</a>

      <aside className="sidebar">
        <div className="brand-lockup">
          <span className="brand-mark">T</span>
          <span>tomato<span className="brand-muted">live</span></span>
        </div>
        <div className="workspace-label">WORKSPACE</div>
        <nav className="side-nav" aria-label="Main navigation">
          <a className="nav-item active" href="#overview"><Activity size={17} /> Overview</a>
          <a className="nav-item" href="#dispatch"><Zap size={17} /> Dispatch <span className="nav-dot" /></a>
          <a className="nav-item" href="#orders"><PackageCheck size={17} /> Orders</a>
          <a className="nav-item" href="#riders"><Bike size={17} /> Riders</a>
          <a className="nav-item" href="#tracking"><MapPin size={17} /> Live tracking</a>
        </nav>
        <div className="sidebar-bottom">
          <div className="avatar">TL</div>
          <div>
            <strong>Operations</strong>
            <small>Workspace preview</small>
          </div>
          <span className="online-indicator" />
        </div>
      </aside>

      <section className="main-panel" id="overview">
        <header className="topbar">
          <div className="breadcrumb">Workspace <span>/</span> Overview</div>
<div className="topbar-right">
            <span className="environment-chip"><i /> DEVELOPMENT</span>
            <div className="avatar small">OP</div>
</div>
        </header>

        <div className="content-wrap">
          <section className="welcome-row">
            <div>
              <div className="eyebrow">FRIDAY, DECEMBER 25, 2026 <span className="eyebrow-line" /></div>
              <h1>Dispatch overview<span className="title-period">.</span></h1>
              <p className="subheading">Your city, in motion. Monitor orders, riders and delivery performance.</p>
            </div>
          </section>

          <section className="metric-grid" aria-label="Operational metrics">
            {metrics.map(
              (
                { label, value, note, icon: Icon },
                index,
              ) => (
                <article
                  key={label}
                  className="metric-card"
                  aria-label={`${label} metric`}
                >
                  <div className="metric-top">
                    <span>{label}</span>
                    <Icon size={17} />
                  </div>
                  <div className="metric-value">{value}</div>
                  <div className="metric-note">{note}</div>
                </article>
              ),
            )}
          </section>

          <section className="section-heading" id="dispatch">
            <div>
              <div className="section-kicker">LIVE OPERATIONS</div>
              <h2>Dispatch command</h2>
            </div>
            <span className="preview-pill"><i /> API NOT CONNECTED</span>
          </section>

          <section className="operations-grid">
            <article className="map-card" id="tracking">
              <div className="card-header">
                <div>
                  <h3>City activity</h3>
                  <p>Rider locations and active delivery routes</p>
                </div>
                <button className="icon-button" aria-label="Open map details">
                  <ArrowUpRight size={16} />
                </button>
              </div>
              <div className="map-placeholder">
                <div className="map-grid" />
                <svg className="route-art" viewBox="0 0 720 360" role="img" aria-label="Illustrative route network, not live rider data">
                  <path d="M52 270 C150 250 132 180 240 194 S340 285 420 210 S548 88 668 120" />
                  <path d="M80 80 C180 120 220 40 310 90 S440 160 500 116 S610 40 680 62" className="route-secondary" />
                  <path d="M220 330 C260 250 340 290 400 220 S500 260 600 210" className="route-secondary" />
                </svg>
                <span className="map-pin pin-a">R</span>
                <span className="map-pin pin-b">R</span>
                <span className="map-pin pin-c">R</span>
                <span className="map-pin pin-d">T</span>
                <div className="map-label label-one">
                  <b>SECTOR 18</b>
                  <small>NO LIVE DATA</small>
                </div>
                <div className="map-label label-two">
                  <b>KNOWLEDGE PARK</b>
                  <small>AWAITING API</small>
                </div>
                <div className="map-legend">
                  <span><i className="legend-rider" /> Rider</span>
                  <span><i className="legend-order" /> Restaurant</span>
                  <span><i className="legend-route" /> Route</span>
                </div>
                <div className="map-watermark">ILLUSTRATIVE MAP</div>
              </div>
              <div className="map-footer">
                <span><i className="pulse-dot" /> Realtime connection pending</span>
                <span>Greater Noida · Demo view</span>
              </div>
            </article>

            <article className="queue-card" id="orders">
              <div className="card-header">
                <div>
                  <h3>Dispatch queue</h3>
                  <p>Orders ready for rider assignment</p>
                </div>
                <span className="queue-count">—</span>
              </div>
              <div className="empty-state">
                <div className="empty-icon">
                  <PackageCheck size={22} />
                </div>
                <h4>Waiting for live orders</h4>
                <p>Ready orders will appear here when the dispatch API is connected.</p>
                <span className="empty-state-note">QUEUE · NOT CONNECTED</span>
              </div>
              <div className="queue-footer">
                <span>Offer window</span>
                <strong>30 seconds</strong>
              </div>
            </article>
          </section>

          <section className="bottom-grid" id="riders">
            <article className="mini-panel">
              <div className="mini-panel-title">
                <div>
                  <h3>Rider availability</h3>
                  <p>Presence from 5-second GPS pings</p>
                </div>
                <Bike size={17} />
              </div>
              <div className="availability-track" />
              <div className="availability-meta">
                <span>Waiting for rider telemetry</span>
                <strong>60s offline threshold</strong>
              </div>
            </article>

            <article className="mini-panel status-panel">
              <div className="mini-panel-title">
                <div>
                  <h3>System status</h3>
                  <p>Service connectivity</p>
                </div>
                <Activity size={17} />
              </div>
              <div className="service-row">
                <span><i /> API service</span>
                <b>Not connected</b>
              </div>
              <div className="service-row">
                <span><i /> Dispatch worker</span>
                <b>Not connected</b>
              </div>
              <div className="service-row">
                <span><i /> Realtime gateway</span>
                <b>Not connected</b>
              </div>
            </article>
          </section>

          <footer className="page-footer">
            <span>TOMATO LIVE <b>·</b> OPERATIONS CONSOLE</span>
            <span>Backend-first build · UI scaffold</span>
          </footer>
        </div>
      </section>
    </main>
  );
}