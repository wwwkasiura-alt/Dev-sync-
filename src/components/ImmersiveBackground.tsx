import React, { useEffect, useRef, useState } from 'react';

const REDUCED_MOTION_KEY = 'devsync_reduced_motion_v1';

export const ImmersiveBackground: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [reducedMotion, setReducedMotion] = useState(() => {
    try {
      return localStorage.getItem(REDUCED_MOTION_KEY) === '1';
    } catch {
      return false;
    }
  });

  const toggleReducedMotion = () => {
    setReducedMotion((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(REDUCED_MOTION_KEY, next ? '1' : '0');
      } catch {
        // storage unavailable, in-memory only
      }
      return next;
    });
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isSmallScreen = window.innerWidth < 640;
    if (prefersReducedMotion || isSmallScreen || reducedMotion) return;

    let disposed = false;
    let frameId = 0;
    let cleanup: (() => void) | undefined;
    let idleHandle: number;

    const boot = async () => {
      try {
        const THREE = await import('three');
        if (disposed) return;

        type ThreeMesh = InstanceType<typeof THREE.Mesh>;
        type ThreeRingGeometry = InstanceType<typeof THREE.RingGeometry>;
        type ThreeMeshBasicMaterial = InstanceType<typeof THREE.MeshBasicMaterial>;
        type ThreeGridHelper = InstanceType<typeof THREE.GridHelper>;

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 100);
        camera.position.z = 18;
        camera.position.y = 2;

        const renderer = new THREE.WebGLRenderer({
          canvas,
          alpha: true,
          antialias: false,
          powerPreference: 'low-power',
        });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
        renderer.setSize(window.innerWidth, window.innerHeight);

        const count = 1200;
        const positions = new Float32Array(count * 3);
        const colors = new Float32Array(count * 3);
        const sizes = new Float32Array(count);
        
        const purple = new THREE.Color('#a855f7');
        const white = new THREE.Color('#ffffff');
        const dimPurple = new THREE.Color('#581c87');
        const nearBlack = new THREE.Color('#0a0a0a');

        for (let i = 0; i < count; i++) {
          const radius = 20 + Math.random() * 25;
          const theta = Math.random() * Math.PI * 2;
          const phi = Math.acos(2 * Math.random() - 1);
          
          positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
          positions[i * 3 + 1] = radius * Math.sin(phi) * Math.sin(theta) - 2;
          positions[i * 3 + 2] = radius * Math.cos(phi);

          const colorChoice = Math.random();
          if (colorChoice < 0.3) {
            colors[i * 3] = purple.r; colors[i * 3 + 1] = purple.g; colors[i * 3 + 2] = purple.b;
            sizes[i] = 0.08 + Math.random() * 0.06;
          } else if (colorChoice < 0.5) {
            colors[i * 3] = white.r; colors[i * 3 + 1] = white.g; colors[i * 3 + 2] = white.b;
            sizes[i] = 0.06 + Math.random() * 0.04;
          } else if (colorChoice < 0.75) {
            colors[i * 3] = dimPurple.r; colors[i * 3 + 1] = dimPurple.g; colors[i * 3 + 2] = dimPurple.b;
            sizes[i] = 0.05 + Math.random() * 0.03;
          } else {
            colors[i * 3] = nearBlack.r; colors[i * 3 + 1] = nearBlack.g; colors[i * 3 + 2] = nearBlack.b;
            sizes[i] = 0.04 + Math.random() * 0.02;
          }
        }

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1));

        const material = new THREE.PointsMaterial({
          size: 0.06,
          vertexColors: true,
          transparent: true,
          opacity: 0.65,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          sizeAttenuation: true,
        });

        const points = new THREE.Points(geometry, material);
        scene.add(points);

        const grid = new THREE.GridHelper(80, 40, '#2e1065', '#0d0d0d');
        grid.position.y = -9;
        grid.rotation.x = 0.15;
        scene.add(grid);

        const rings: InstanceType<typeof THREE.Mesh>[] = [];
        for (let i = 0; i < 3; i++) {
          const ringGeo = new THREE.RingGeometry(8 + i * 4, 8.5 + i * 4, 64);
          const ringMat = new THREE.MeshBasicMaterial({
            color: '#a855f7',
            transparent: true,
            opacity: 0.08,
            side: THREE.DoubleSide,
            depthWrite: false,
          });
          const ring = new THREE.Mesh(ringGeo, ringMat);
          ring.rotation.x = -Math.PI / 2;
          ring.position.y = -7 + i * 1.5;
          scene.add(ring);
          rings.push(ring);
        }

        let running = true;
        const clock = new THREE.Clock();

        const render = () => {
          if (!running) return;
          const elapsed = clock.getElapsedTime();
          
          points.rotation.y = elapsed * 0.008;
          points.rotation.x = Math.sin(elapsed * 0.06) * 0.03;
          points.rotation.z = elapsed * 0.003;
          
          grid.rotation.z = elapsed * 0.005;
          
          rings.forEach((ring, i) => {
            ring.rotation.z = elapsed * (0.02 + i * 0.01) * (i % 2 === 0 ? 1 : -1);
            ring.scale.setScalar(1 + Math.sin(elapsed * 0.5 + i) * 0.05);
            if (Array.isArray(ring.material)) {
              ring.material.forEach(m => { (m as any).opacity = 0.08 + Math.sin(elapsed * 0.7 + i) * 0.03; });
            } else {
              (ring.material as any).opacity = 0.08 + Math.sin(elapsed * 0.7 + i) * 0.03;
            }
          });

          renderer.render(scene, camera);
          frameId = requestAnimationFrame(render);
        };
        render();

        const handleResize = () => {
          camera.aspect = window.innerWidth / window.innerHeight;
          camera.updateProjectionMatrix();
          renderer.setSize(window.innerWidth, window.innerHeight);
        };

        const handleVisibility = () => {
          running = !document.hidden;
          if (running) render();
        };

        window.addEventListener('resize', handleResize);
        document.addEventListener('visibilitychange', handleVisibility);

        cleanup = () => {
          running = false;
          window.removeEventListener('resize', handleResize);
          document.removeEventListener('visibilitychange', handleVisibility);
          geometry.dispose();
          material.dispose();
          grid.geometry.dispose();
          (grid.material as any)?.dispose?.();
          rings.forEach(r => { r.geometry.dispose(); (r.material as any).dispose(); });
          renderer.dispose();
        };
      } catch (err) {
        console.warn('Immersive background disabled:', err);
        canvas.style.display = 'none';
      }
    };

    if (typeof window.requestIdleCallback === 'function') {
      idleHandle = window.requestIdleCallback(() => boot(), { timeout: 1500 });
    } else {
      idleHandle = window.setTimeout(boot, 300);
    }

    return () => {
      disposed = true;
      if (typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleHandle);
      } else {
        window.clearTimeout(idleHandle);
      }
      cancelAnimationFrame(frameId);
      cleanup?.();
    };
  }, [reducedMotion]);

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-black" aria-hidden="true">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_20%_10%,rgba(168,85,247,0.18),transparent_40%),radial-gradient(ellipse_at_80%_90%,rgba(168,85,247,0.12),transparent_35%),radial-gradient(ellipse_at_50%_50%,rgba(168,85,247,0.06),transparent_60%),linear-gradient(180deg,#000000_0%,#0a0a0a_100%)]" />
      <div className="industrial-grid absolute inset-0 opacity-[0.12]" style={{ backgroundImage: 'linear-gradient(to right, rgba(168,85,247,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(168,85,247,0.08) 1px, transparent 1px)' }} />
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full opacity-80" />
      <div className="absolute inset-x-0 top-0 h-48 bg-gradient-to-b from-purple-900/10 via-transparent to-transparent" />
      <div className="absolute inset-x-0 bottom-0 h-48 bg-gradient-to-t from-purple-900/5 via-transparent to-transparent" />

      <button
        type="button"
        onClick={toggleReducedMotion}
        aria-pressed={reducedMotion}
        title={reducedMotion ? 'Enable background motion' : 'Reduce background motion'}
        className="pointer-events-auto absolute bottom-3 right-3 flex items-center gap-1.5 rounded-md border border-purple-500/30 bg-black/70 px-2.5 py-1.5 text-[10px] font-semibold text-slate-300 shadow backdrop-blur-md transition hover:border-purple-400/50 hover:text-white"
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${reducedMotion ? 'bg-slate-500' : 'bg-purple-400 animate-pulse'}`}
        />
        <span>{reducedMotion ? 'Motion: Reduced' : 'Motion: Full'}</span>
      </button>
    </div>
  );
};