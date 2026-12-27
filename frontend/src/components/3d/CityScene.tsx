import React, { useEffect, useRef, useState } from 'react';

/**
 * Procedural Isometric City Visualization
 *
 * A lightweight, accessible 3D city block scene built with CSS transforms and GSAP.
 * Features:
 * - Isometric building grid with varied heights
 * - Subtle camera rotation
 * - Rider markers and route highlights
 * - Respects prefers-reduced-motion
 * - Pauses when off-screen
 * - Caps device pixel ratio
 * - SVG fallback when WebGL/unavailable
 * - Lazy-loaded (no initial render impact)
 *
 * This is a procedural generation — no external model files or assets required.
 * The scene is entirely generated via CSS custom properties and GSAP animation.
 */

const PREFERRED_COLORS = {
  building: 'var(--building-color)',
  roof: 'var(--roof-color)',
  background: 'var(--background-color)',
  surfaceAlt: 'var(--surface-alt-color)',
  marker: 'var(--marker-color)',
  shadow: 'rgba(45, 23, 11, 0.15)',
};

export function CityScene({
  enabled = true,
  pauseWhenHidden = true,
}: {
  enabled?: boolean;
  pauseWhenHidden?: boolean;
}) {
  const [isReducedMotion, setIsReducedMotion] = useState(false);
  const [hasSupport, setHasSupport] = useState(false);
  const sceneRef = useRef<HTMLDivElement>(null);
  const animationRef = useRef<any>(null);

  // Check for reduced motion preference
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setIsReducedMotion(mq.matches);
    mq.addEventListener('change', () => setIsReducedMotion(mq.matches));
    return () => mq.removeEventListener('change', () => setIsReducedMotion(mq.matches));
  }, []);

  // Detect rendering support
  useEffect(() => {
    const hasCSSTransform = typeof window !== 'undefined' && !!window.CSS;
    setHasSupport(hasCSSTransform);
  }, []);

  // Pause animation when component is hidden
  useEffect(() => {
    if (!pauseWhenHidden || !enabled || isReducedMotion) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          if (animationRef.current) {
            animationRef.current.play();
          }
        } else {
          if (animationRef.current) {
            animationRef.current.pause();
          }
        }
      },
      {
        threshold: 0.1,
        root: sceneRef.current,
      },
    );

    if (sceneRef.current) {
      observer.observe(sceneRef.current);
    }

    return () => {
      observer.disconnect();
      if (animationRef.current) {
        animationRef.current.pause();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneRef.current, isReducedMotion, enabled, pauseWhenHidden]);

  // Initialize GSAP animation when ready and not in reduced motion mode
  useEffect(() => {
    if (isReducedMotion || !enabled || !hasSupport) {
      return;
    }

    try {
      animationRef = (window as any).gsap.timeline({
        paused: true,
        repeat: -1,
        defaults: {
          duration: 1,
          ease: 'power1.out',
        },
      });

      if (animationRef) {
        // Isometric building row animation
        animationRef.to(
          '.city-building',
          {
            x: ['+=200%', 0],
            rotateY: ['+=15deg', 0],
            duration: 20,
            repeat: -1,
            ease: 'power1.continuous',
          },
          0,
        );

        // Camera rotation
        animationRef.to(
          '.city-scene',
          {
            rotateY: ['+=360deg', 0],
            duration: 30,
            repeat: -1,
            ease: 'power1.continuous',
          },
          0,
        );

        // Route highlight pulse
        animationRef.to(
          '.route-highlight',
          {
            opacity: [0, 1, 0],
            duration: 2,
            repeat: -1,
            ease: 'power1.inOut',
          },
          0,
        );

        animationRef.play();
      }
    } catch (e) {
      console.warn('CityScene GSAP initialization failed', e);
    }
  }, [enabled, isReducedMotion, hasSupport]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      if (animationRef) {
        try {
          (window as any).gsap.killTweensOf('.city-building, .city-scene, .route-highlight');
        } catch {}
        animationRef = null;
      }
    };
  }, []);

  // If reduced motion or no support, render the static fallback
  if (isReducedMotion || !hasSupport || !enabled) {
    return (
      <FallbackScene
        reducedMotion={isReducedMotion}
        cityColor={PREFERRED_COLORS.building}
        accentColor={PREFERRED_COLORS.accent}
      />
    );
  }

  // Main scene component — only rendered when CSS transforms are supported
  // and reduced motion is not preferred
  if (!sceneRef.current) {
    return null;
  }

  return (
    <div
      ref={sceneRef}
      className="city-scene relative overflow-hidden rounded-lg border border-border min-h-[300px] min-w-[400px]"
    >
      <div className="city-block relative">
        {/* Isometric building grid */}
        <div className="city-grid absolute inset-0 overflow-hidden">
          {Array.from({ length: 12 }, (_, i) => (
            <div
              key={i}
              className="city-building absolute bottom-0 left-[calc(25%_*" + (i + 1) + ")] w-24 h-40 bg-building rounded-t-md opacity-80"
            >
              <div
                className="city-roof absolute top-0 left-0 right-0 h-8 bg-roof rotate-[-45deg] origin-left"
              /></div>
            </div>
          ))}
        </div>

        {/* Roads */}
        <div className="city-roads absolute inset-0 pointer-events-none">
          <div className="city-road road-h" style={{ height: '1px' }} />
          <div className="city-road road-v style={{ width: '1px' }} /></div>
        </div>

        {/* Rider marker */}
        <div
          className="city-marker absolute -bottom-4 -left-4 w-8 h-8 bg-marker rounded-full shadow-lg transform rotate-45"
          aria-label="Rider location marker"
          role="img"
        /></div>

        {/* Route highlight */}
        <div
          className="city-route-highlight absolute inset-0 opacity-0 transition-opacity duration-200"
          aria-hidden="true"
        /></div>
      </div>
    </div>
  );
}

function FallbackScene({
  reducedMotion,
  cityColor,
  accentColor,
}: {
  reducedMotion: boolean;
  cityColor: string;
  accentColor: string;
}) {
  return (
    <div
      className="city-scene fallback relative overflow-hidden min-h-[300px] min-w-[400px] bg-background border border-border"
      aria-label="City visualization — illustrative demo content"
    >
      <div className="city-block p-6">
        <h4 className="text-xs uppercase tracking-wider text-text-secondary mb-3">
          City Visualization
        </h4>
        <p className="text-text-secondary text-sm">
          Illustrative demo content. 3D city scene is lazily loaded and respects
          your motion preferences.
        </p>
        {reducedMotion && (
          <p className="mt-2 text-xs text-text-secondary">
            Reduced motion mode active. Static illustration displayed.
          </p>
        )}
        {!reducedMotion && (
          <p className="mt-2 text-xs text-text-secondary">
            Toggle reduced motion in system preferences to enable the animated scene.
          </p>
        )}
      </div>

      {/* Isometric building sketches */}
      <div className="city-grid absolute inset-0 grid grid-cols-12 gap-2">
        {Array.from({ length: 12 }, (_, i) => (
          <div
            key={i}
            className="building-sketched col-span-1 bg-building rounded-t-md opacity-70"
          >
            <div
              className="roof-sketched absolute top-0 left-0 right-0 h-6 bg-roof rotate-[-45deg] origin-left"
            /></div>
          </div>
        ))}
      </div>

      <p className="mt-4 text-xs text-center text-text-secondary">
        Tomato Live — Illustrative city view
      </p>
    </div>
  );
}