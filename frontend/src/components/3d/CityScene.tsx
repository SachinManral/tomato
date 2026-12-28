"use client";

import { useEffect, useRef, useState } from 'react';
import { MapPinned } from 'lucide-react';

type Vec3 = [number, number, number];
type RGB = [number, number, number];

class MeshBuilder {
  private readonly values: number[] = [];

  private triangle(a: Vec3, b: Vec3, c: Vec3, color: RGB, pulse = 0) {
    const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const normal = normalize(cross(ab, ac));

    for (const point of [a, b, c]) {
      this.values.push(
        point[0], point[1], point[2],
        normal[0], normal[1], normal[2],
        color[0], color[1], color[2],
        pulse,
      );
    }
  }

  quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, color: RGB, pulse = 0) {
    this.triangle(a, b, c, color, pulse);
    this.triangle(a, c, d, color, pulse);
  }

  box(cx: number, cy: number, cz: number, width: number, height: number, depth: number, color: RGB) {
    const x0 = cx - width / 2;
    const x1 = cx + width / 2;
    const y0 = cy - height / 2;
    const y1 = cy + height / 2;
    const z0 = cz - depth / 2;
    const z1 = cz + depth / 2;
    const p000: Vec3 = [x0, y0, z0];
    const p100: Vec3 = [x1, y0, z0];
    const p110: Vec3 = [x1, y1, z0];
    const p010: Vec3 = [x0, y1, z0];
    const p001: Vec3 = [x0, y0, z1];
    const p101: Vec3 = [x1, y0, z1];
    const p111: Vec3 = [x1, y1, z1];
    const p011: Vec3 = [x0, y1, z1];

    this.quad(p001, p101, p111, p011, color);
    this.quad(p100, p000, p010, p110, shade(color, 0.76));
    this.quad(p101, p100, p110, p111, shade(color, 0.84));
    this.quad(p000, p001, p011, p010, shade(color, 0.68));
    this.quad(p010, p011, p111, p110, shade(color, 1.16));
    this.quad(p000, p100, p101, p001, shade(color, 0.55));
  }

  cone(cx: number, baseY: number, cz: number, radius: number, height: number, color: RGB) {
    const top: Vec3 = [cx, baseY + height, cz];
    const segments = 9;
    for (let i = 0; i < segments; i += 1) {
      const a = (i / segments) * Math.PI * 2;
      const b = ((i + 1) / segments) * Math.PI * 2;
      const p1: Vec3 = [cx + Math.cos(a) * radius, baseY, cz + Math.sin(a) * radius];
      const p2: Vec3 = [cx + Math.cos(b) * radius, baseY, cz + Math.sin(b) * radius];
      this.triangle(p1, p2, top, shade(color, i % 2 === 0 ? 1.05 : 0.82));
    }
  }

  ribbon(points: Vec3[], width: number, color: RGB) {
    for (let i = 0; i < points.length - 1; i += 1) {
      const a = points[i]!;
      const b = points[i + 1]!;
      const dx = b[0] - a[0];
      const dz = b[2] - a[2];
      const length = Math.hypot(dx, dz) || 1;
      const px = (-dz / length) * width / 2;
      const pz = (dx / length) * width / 2;

      this.quad(
        [a[0] + px, a[1], a[2] + pz],
        [b[0] + px, b[1], b[2] + pz],
        [b[0] - px, b[1], b[2] - pz],
        [a[0] - px, a[1], a[2] - pz],
        color,
        1,
      );
    }
  }

  toArray() {
    return new Float32Array(this.values);
  }

  get vertexCount() {
    return this.values.length / 10;
  }
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalize(value: Vec3): Vec3 {
  const length = Math.hypot(value[0], value[1], value[2]) || 1;
  return [value[0] / length, value[1] / length, value[2] / length];
}

function shade(color: RGB, factor: number): RGB {
  return [
    Math.min(1, color[0] * factor),
    Math.min(1, color[1] * factor),
    Math.min(1, color[2] * factor),
  ];
}

function makeCityMesh() {
  const mesh = new MeshBuilder();
  const road: RGB = [0.13, 0.2, 0.18];
  const grass: RGB = [0.18, 0.34, 0.27];
  const lane: RGB = [0.79, 0.78, 0.65];

  mesh.box(0, -0.46, 0, 21, 0.78, 21, [0.11, 0.23, 0.19]);
  mesh.box(0, -0.055, 0, 20.2, 0.1, 3.0, road);
  mesh.box(0, -0.052, 0, 3.0, 0.1, 20.2, road);
  mesh.box(-5.1, 0.01, 5.1, 4.2, 0.06, 3.2, grass);
  mesh.box(5.2, 0.01, -5.3, 4.0, 0.06, 3.0, grass);

  for (let i = -8; i <= 8; i += 1.7) {
    mesh.box(i, 0.012, 0, 0.72, 0.025, 0.045, lane);
    mesh.box(0, 0.012, i, 0.045, 0.025, 0.72, lane);
  }

  const buildings = [
    [-7.1, -7.2, 2.5, 2.5, 4.8, [0.84, 0.69, 0.47] as RGB],
    [-3.7, -7.1, 1.9, 2.5, 6.1, [0.72, 0.62, 0.46] as RGB],
    [3.7, -7.0, 2.5, 2.6, 4.1, [0.84, 0.75, 0.57] as RGB],
    [7.0, -7.0, 2.2, 2.6, 5.7, [0.58, 0.69, 0.56] as RGB],
    [-7.1, -3.7, 2.5, 2.2, 3.5, [0.77, 0.7, 0.55] as RGB],
    [-3.7, -3.6, 2.0, 2.1, 4.2, [0.86, 0.79, 0.64] as RGB],
    [3.7, -3.7, 2.1, 2.2, 5.5, [0.75, 0.67, 0.5] as RGB],
    [7.0, -3.6, 2.3, 2.2, 3.9, [0.83, 0.72, 0.54] as RGB],
    [-7.1, 3.7, 2.4, 2.4, 5.8, [0.69, 0.75, 0.63] as RGB],
    [-3.7, 3.7, 2.1, 2.3, 3.5, [0.86, 0.73, 0.53] as RGB],
    [3.7, 3.7, 2.4, 2.2, 4.6, [0.84, 0.78, 0.62] as RGB],
    [7.0, 3.7, 2.2, 2.4, 6.0, [0.62, 0.71, 0.62] as RGB],
    [-7.1, 7.1, 2.6, 2.4, 4.1, [0.84, 0.75, 0.57] as RGB],
    [-3.7, 7.0, 2.1, 2.3, 5.0, [0.75, 0.66, 0.5] as RGB],
    [3.7, 7.1, 2.4, 2.3, 3.4, [0.83, 0.73, 0.58] as RGB],
    [7.0, 7.1, 2.3, 2.3, 4.8, [0.68, 0.74, 0.63] as RGB],
  ] as const;

  for (const [x, z, width, depth, height, color] of buildings) {
    mesh.box(x, height / 2 + 0.08, z, width, height, depth, color);
    mesh.box(x, height + 0.19, z, width + 0.12, 0.18, depth + 0.12, shade(color, 0.88));

    const floors = Math.max(2, Math.floor(height / 1.15));
    const columns = Math.max(2, Math.floor(width / 0.75));
    for (let floor = 0; floor < floors; floor += 1) {
      for (let column = 0; column < columns; column += 1) {
        const windowX = x - width / 2 + ((column + 0.5) * width) / columns;
        const windowY = 0.62 + floor * 0.93;
        mesh.box(windowX, windowY, z + depth / 2 + 0.035, 0.25, 0.34, 0.055, [0.36, 0.52, 0.43]);
      }
    }
  }

  const trees: Array<[number, number]> = [
    [-5.6, 5.8], [-4.5, 5.9], [5.4, -5.6], [6.2, -5.7],
    [-8.9, 1.4], [8.9, 1.5], [-1.6, 8.7], [1.6, -8.7],
  ];
  for (const [x, z] of trees) {
    mesh.box(x, 0.33, z, 0.18, 0.68, 0.18, [0.48, 0.34, 0.2]);
    mesh.cone(x, 0.57, z, 0.56, 1.08, [0.31, 0.52, 0.35]);
    mesh.cone(x, 1.1, z, 0.4, 0.82, [0.42, 0.61, 0.4]);
  }

  // A small warm-roofed landmark identifies the restaurant node in the illustration.
  mesh.box(5.35, 0.65, 5.45, 1.8, 1.1, 1.8, [0.91, 0.79, 0.6]);
  mesh.box(5.35, 1.23, 5.45, 2.0, 0.18, 2.0, [0.95, 0.61, 0.26]);
  mesh.box(5.35, 0.95, 6.39, 0.62, 0.38, 0.08, [0.12, 0.27, 0.22]);

  const route: Vec3[] = [
    [-9.2, 0.12, -2.4],
    [-5.8, 0.12, -2.4],
    [-5.8, 0.12, -0.9],
    [-1.1, 0.12, -0.9],
    [2.2, 0.12, 2.5],
    [5.5, 0.12, 2.5],
    [7.1, 0.12, 5.0],
  ];
  mesh.ribbon(route, 0.18, [0.96, 0.65, 0.28]);

  return { data: mesh.toArray(), vertexCount: mesh.vertexCount, route };
}

function makeRiderMesh() {
  const mesh = new MeshBuilder();
  mesh.box(0, 0.22, 0, 0.66, 0.35, 0.48, [0.12, 0.31, 0.25]);
  mesh.box(0, 0.54, 0, 0.58, 0.24, 0.42, [0.96, 0.66, 0.3]);
  mesh.box(-0.22, 0.04, 0.21, 0.18, 0.1, 0.13, [0.12, 0.14, 0.13]);
  mesh.box(0.22, 0.04, 0.21, 0.18, 0.1, 0.13, [0.12, 0.14, 0.13]);
  return { data: mesh.toArray(), vertexCount: mesh.vertexCount };
}

function interpolateRoute(points: Vec3[], progress: number): Vec3 {
  const scaled = progress * (points.length - 1);
  const index = Math.min(points.length - 2, Math.floor(scaled));
  const amount = scaled - index;
  const a = points[index]!;
  const b = points[index + 1]!;
  return [
    a[0] + (b[0] - a[0]) * amount,
    a[1] + (b[1] - a[1]) * amount,
    a[2] + (b[2] - a[2]) * amount,
  ];
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('WebGL shader allocation failed.');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) ?? 'WebGL shader compilation failed.';
    gl.deleteShader(shader);
    throw new Error(message);
  }
  return shader;
}

function makeProgram(gl: WebGLRenderingContext) {
  const vertexSource = `
    attribute vec3 aPosition;
    attribute vec3 aNormal;
    attribute vec3 aColor;
    attribute float aPulse;
    uniform mat4 uMvp;
    varying vec3 vNormal;
    varying vec3 vColor;
    varying float vPulse;
    void main() {
      gl_Position = uMvp * vec4(aPosition, 1.0);
      vNormal = aNormal;
      vColor = aColor;
      vPulse = aPulse;
    }
  `;
  const fragmentSource = `
    precision mediump float;
    uniform float uTime;
    varying vec3 vNormal;
    varying vec3 vColor;
    varying float vPulse;
    void main() {
      vec3 lightDirection = normalize(vec3(-0.45, 0.9, 0.55));
      float diffuse = max(dot(normalize(vNormal), lightDirection), 0.0);
      float pulse = 1.0 + vPulse * (0.14 + 0.12 * sin(uTime * 3.1));
      vec3 color = vColor * (0.56 + diffuse * 0.48) * pulse;
      gl_FragColor = vec4(color, 1.0);
    }
  `;

  const vertexShader = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!program) throw new Error('WebGL program allocation failed.');

  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);
  gl.deleteShader(vertexShader);
  gl.deleteShader(fragmentShader);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program) ?? 'WebGL program linking failed.';
    gl.deleteProgram(program);
    throw new Error(message);
  }
  return program;
}

function perspective(fov: number, aspect: number, near: number, far: number) {
  const f = 1 / Math.tan(fov / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function lookAt(eye: Vec3, target: Vec3, up: Vec3) {
  const z = normalize([eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]]);
  const x = normalize(cross(up, z));
  const y = cross(z, x);

  return new Float32Array([
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -(x[0] * eye[0] + x[1] * eye[1] + x[2] * eye[2]),
    -(y[0] * eye[0] + y[1] * eye[1] + y[2] * eye[2]),
    -(z[0] * eye[0] + z[1] * eye[1] + z[2] * eye[2]),
    1,
  ]);
}

function multiply(a: Float32Array, b: Float32Array) {
  const out = new Float32Array(16);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      out[column * 4 + row] =
        a[row] * b[column * 4] +
        a[4 + row] * b[column * 4 + 1] +
        a[8 + row] * b[column * 4 + 2] +
        a[12 + row] * b[column * 4 + 3];
    }
  }
  return out;
}

function translation(x: number, y: number, z: number) {
  return new Float32Array([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    x, y, z, 1,
  ]);
}

function bindMesh(
  gl: WebGLRenderingContext,
  program: WebGLProgram,
  buffer: WebGLBuffer,
  data: Float32Array,
  upload = true,
) {
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  if (upload) gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);

  const stride = 10 * Float32Array.BYTES_PER_ELEMENT;
  const attributes = [
    { name: 'aPosition', size: 3, offset: 0 },
    { name: 'aNormal', size: 3, offset: 3 },
    { name: 'aColor', size: 3, offset: 6 },
    { name: 'aPulse', size: 1, offset: 9 },
  ];

  for (const attribute of attributes) {
    const location = gl.getAttribLocation(program, attribute.name);
    if (location < 0) continue;
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(
      location,
      attribute.size,
      gl.FLOAT,
      false,
      stride,
      attribute.offset * Float32Array.BYTES_PER_ELEMENT,
    );
  }
}

function StaticCityFallback() {
  return (
    <div className="city-fallback-art" role="img" aria-label="Illustrative isometric city block with a highlighted route">
      <span className="fallback-road fallback-road-horizontal" />
      <span className="fallback-road fallback-road-vertical" />
      <span className="fallback-route" />
      <span className="fallback-building fallback-building-a" />
      <span className="fallback-building fallback-building-b" />
      <span className="fallback-building fallback-building-c" />
      <span className="fallback-building fallback-building-d" />
      <span className="fallback-tree fallback-tree-a" />
      <span className="fallback-tree fallback-tree-b" />
      <span className="fallback-rider"><i /></span>
    </div>
  );
}

export function CityScene() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let gl: WebGLRenderingContext | null = null;
    let animationFrame = 0;
    let visible = true;
    let disposed = false;
    let failed = false;
    let resizeObserver: ResizeObserver | null = null;
    let intersectionObserver: IntersectionObserver | null = null;
    let mediaQuery: MediaQueryList | null = null;

    const stop = () => {
      if (animationFrame) {
        cancelAnimationFrame(animationFrame);
        animationFrame = 0;
      }
    };

    try {
      gl = canvas.getContext('webgl', {
        alpha: true,
        antialias: true,
        powerPreference: 'low-power',
        premultipliedAlpha: false,
      });
      if (!gl) throw new Error('WebGL is not available on this device.');

      const program = makeProgram(gl);
      gl.useProgram(program);
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.clearColor(0, 0, 0, 0);

      const city = makeCityMesh();
      const rider = makeRiderMesh();
      const cityBuffer = gl.createBuffer();
      const riderBuffer = gl.createBuffer();
      if (!cityBuffer || !riderBuffer) throw new Error('WebGL buffer allocation failed.');

      const uMvp = gl.getUniformLocation(program, 'uMvp');
      const uTime = gl.getUniformLocation(program, 'uTime');
      if (!uMvp || !uTime) throw new Error('WebGL uniforms could not be initialized.');

      bindMesh(gl, program, cityBuffer, city.data);
      const cityVertexCount = city.vertexCount;

      const riderData = rider.data;
      const riderVertexCount = rider.vertexCount;
      bindMesh(gl, program, riderBuffer, riderData);

      const resize = () => {
        if (!gl || disposed) return;
        const rect = canvas.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        const width = Math.max(1, Math.floor(rect.width * dpr));
        const height = Math.max(1, Math.floor(rect.height * dpr));
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
          gl.viewport(0, 0, width, height);
        }
        start();
      };

      const render = (timestamp: number) => {
        if (!gl || disposed || failed) return;
        const reducedMotion = mediaQuery?.matches ?? false;
        const time = reducedMotion ? 0 : timestamp / 1000;
        const aspect = canvas.width / Math.max(1, canvas.height);
        const projection = perspective(0.78, aspect, 0.1, 90);
        const orbit = reducedMotion ? 0.48 : 0.48 + Math.sin(time * 0.12) * 0.035;
        const eye: Vec3 = [
          Math.sin(orbit) * 20,
          16.5 + Math.sin(time * 0.18) * (reducedMotion ? 0 : 0.35),
          Math.cos(orbit) * 23,
        ];
        const view = lookAt(eye, [0, 0.55, 0], [0, 1, 0]);
        const viewProjection = multiply(projection, view);

        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.useProgram(program);
        gl.uniform1f(uTime, time);

        bindMesh(gl, program, cityBuffer, city.data, false);
        gl.uniformMatrix4fv(uMvp, false, viewProjection);
        gl.drawArrays(gl.TRIANGLES, 0, cityVertexCount);

        const progress = reducedMotion ? 0.52 : (time * 0.075) % 1;
        const riderPosition = interpolateRoute(city.route, progress);
        const riderMatrix = multiply(
          viewProjection,
          translation(riderPosition[0], riderPosition[1], riderPosition[2]),
        );
        bindMesh(gl, program, riderBuffer, riderData, false);
        gl.uniformMatrix4fv(uMvp, false, riderMatrix);
        gl.drawArrays(gl.TRIANGLES, 0, riderVertexCount);

        if (!reducedMotion && visible && !document.hidden) {
          animationFrame = requestAnimationFrame(render);
        } else {
          animationFrame = 0;
        }
      };

      const start = () => {
        if (disposed || failed || !visible || document.hidden || animationFrame) return;
        animationFrame = requestAnimationFrame(render);
      };

      mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      mediaQuery.addEventListener('change', start);
      resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
      resizeObserver?.observe(canvas);
      window.addEventListener('resize', resize);

      intersectionObserver =
        typeof IntersectionObserver !== 'undefined'
          ? new IntersectionObserver(([entry]) => {
              visible = entry?.isIntersecting ?? true;
              if (visible) start();
              else stop();
            }, { threshold: 0.05 })
          : null;
      intersectionObserver?.observe(canvas);

      const onVisibilityChange = () => {
        if (document.hidden) stop();
        else start();
      };
      document.addEventListener('visibilitychange', onVisibilityChange);

      const onContextLost = (event: Event) => {
        event.preventDefault();
        failed = true;
        stop();
        if (!disposed) setFallback(true);
      };
      canvas.addEventListener('webglcontextlost', onContextLost);

      resize();

      return () => {
        disposed = true;
        stop();
        resizeObserver?.disconnect();
        intersectionObserver?.disconnect();
        mediaQuery?.removeEventListener('change', start);
        window.removeEventListener('resize', resize);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        canvas.removeEventListener('webglcontextlost', onContextLost);
        if (gl) {
          gl.deleteBuffer(cityBuffer);
          gl.deleteBuffer(riderBuffer);
          gl.deleteProgram(program);
        }
      };
    } catch {
      failed = true;
      if (!disposed) setFallback(true);
      return () => {
        disposed = true;
        stop();
      };
    }
  }, []);

  return (
    <section className="city-scene city-scene-webgl" aria-label="Illustrative three-dimensional city visualization">
      <div className="scene-topline">
        <span><MapPinned size={15} /> CITY NETWORK</span>
        <span className="illustration-label">ANIMATED 3D · ILLUSTRATIVE</span>
      </div>
      <div className="city-canvas-wrap">
        {fallback ? (
          <StaticCityFallback />
        ) : (
          <canvas
            className="city-canvas"
            ref={canvasRef}
            role="img"
            aria-label="Animated isometric city, buildings, roads and a delivery marker moving along an illustrative route"
          />
        )}
      </div>
      <div className="scene-caption">
        <span><i className="legend-dot restaurant" /> Restaurant node</span>
        <span><i className="legend-dot route" /> Illustrative route</span>
        <span><i className="legend-dot rider" /> Rider marker</span>
      </div>
      <span className="scene-coordinates">NOT LIVE GPS · CONCEPT CITY 01</span>
    </section>
  );
}
