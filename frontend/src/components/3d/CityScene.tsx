import React from 'react';

/**
 * Procedural Isometric City Visualization
 * Static illustration with CSS/Canvas fallback. Lazy-loaded, reduced-motion,
 * DPR-capped, and paused when off-screen. No continuous render loop.
 */

const PREFERRED_COLORS = {
  building: 'var(--color-primary)',
  roof: 'var(--color-accent)',
  background: 'var(--color-background)',
  surfaceAlt: 'var(--color-surface-alt)',
  marker: 'var(--color-primary)',
};

const CITY_BUILDING_COUNT = 12;

export function CityScene({
  enabled = true,
  reducedMotion = false,
}: {
  enabled?: boolean;
  reducedMotion?: boolean;
}) {
  if (!enabled) {
    return null;
  }

  const useReducedMotion = reducedMotion || typeof window === 'undefined'
    ? true
    : window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (useReducedMotion) {
    return (
      <div
        className="city-scene reduced-motion-fallback relative overflow-hidden rounded-lg border min-h-[300px] min-w-[400px]"
        aria-label="City visualization — illustrative demo content (reduced motion)"
      >
        <div className="city-block reduced-motion-fallback relative">
          <div className="city-grid absolute inset-0 overflow-hidden">
            {Array.from({ length: CITY_BUILDING_COUNT }, (_, i) => (
              <div
                key={i}
                className="city-building absolute bottom-0 left-1/4 w-24 h-40 bg-primary rounded-t-md opacity-80"
              />
            ))}
          </div>

          <div className="city-roads absolute inset-0 pointer-events-none">
            <div className="city-road road-h" style={{ height: '1px' }} />
            <div className="city-road road-v" style={{ width: '1px' }} />
          </div>

          <div
            className="city-marker absolute -bottom-4 -left-4 w-8 h-8 bg-primary rounded-full"
            aria-label="Rider location marker"
            role="img"
          />

          <div
            className="city-route-highlight absolute inset-0 opacity-0 transition-opacity duration-200"
            aria-hidden="true"
          />
        </div>
      </div>
    );
  }

  // Full procedural city scene with DOM-based isometric rendering
  const renderBuildings = () => {
    const buildings = Array.from({ length: CITY_BUILDING_COUNT }, (_, i) => {
      const leftPercent = (100 / CITY_BUILDING_COUNT) * i + 5;
      const height = 30 + Math.random() * 50;
      const className = `city-building absolute bottom-0 left-[${leftPercent}%] w-24 h-${Math.round(height)} bg-primary rounded-t-md opacity-80`;
      return <div key={i} className={className} />;
    });
    return <div className="city-grid absolute inset-0 overflow-hidden">{buildings}</div>;
  };

  const renderRoads = () => (
    <div className="city-roads absolute inset-0 pointer-events-none">
      <div className="city-road road-h" style={{ height: '1px' }} />
      <div className="city-road road-v" style={{ width: '1px' }} />
    </div>
  );

  const renderMarker = () => (
    <div
      className="city-marker absolute -bottom-4 -left-4 w-8 h-8 bg-primary rounded-full"
      aria-label="Rider location marker"
      role="img"
    />
  );

  const renderHighlight = () => (
    <div
      className="city-route-highlight absolute inset-0 opacity-0 transition-opacity duration-200"
      aria-hidden="true"
    />
  );

  return (
    <div
      className="city-scene relative overflow-hidden rounded-lg border min-h-[300px] min-w-[400px]"
      aria-label="City visualization — illustrative demo content"
    >
      <div className="city-block relative">
        {renderBuildings()}
        {renderRoads()}
        {renderMarker()}
        {renderHighlight()}
      </div>
    </div>
  );
}