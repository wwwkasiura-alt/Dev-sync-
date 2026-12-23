import React, { useEffect, useRef } from 'react';

export const ImmersiveBackground: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isSmallScreen = window.innerWidth < 640;
    if (prefersReducedMotion || isSmallScreen) return;

    let disposed = false;
    let frameId = 0;
    let cleanup: (() => void) | undefined;

    const boot = async () => {
      try {
        const THREE = await import('three');
        if (disposed) return;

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

        const count = 900;
        const positions = new Float32Array(count * 3);
        const colors = new Float32Array(count * 3);
        const accent = new THREE.Color('#6366f1');
        const steel = new THREE.Color('#38bdf8');

        for (let i = 0; i < count; i++) {
          positions[i * 3] = (Math.random() - 0.5) * 46;
          positions[i * 3 + 1] = (Math.random() - 0.5) * 30;
          positions[i * 3 + 2] = (Math.random() - 0.5) * 34;
          const color = Math.random() > 0.6 ? accent : steel;
          colors[i * 3] = color.r;
          colors[i * 3 + 1] = color.g;
          colors[i * 3 + 2] = color.b;
        }

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

        const material = new THREE.PointsMaterial({
          size: 0.06,
          vertexColors: true,
          transparent: true,
          opacity: 0.5,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });

        const points = new THREE.Points(geometry, material);
        scene.add(points);

        const grid = new THREE.GridHelper(60, 30, 0x1e293b, 0x0f172a);
        grid.position.y = -9;
        grid.rotation.x = 0.15;
        scene.add(grid);

        let running = true;
        const clock = new THREE.Clock();

        const render = () => {
          if (!running) return;
          const elapsed = clock.getElapsedTime();
          points.rotation.y = elapsed * 0.018;
          points.rotation.x = Math.sin(elapsed * 0.08) * 0.05;
          grid.rotation.z = elapsed * 0.01;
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
          renderer.dispose();
        };
      } catch (err) {
        console.warn('Immersive background disabled:', err);
        canvas.style.display = 'none';
      }
    };

    boot();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      cleanup?.();
    };
  }, []);

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-slate-950" aria-hidden="true">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_18%_12%,rgba(79,70,229,0.18),transparent_34%),radial-gradient(circle_at_82%_8%,rgba(14,165,233,0.12),transparent_30%),linear-gradient(180deg,rgba(2,6,23,0.1)_0%,rgba(2,6,23,0.92)_78%)]" />
      <div className="industrial-grid absolute inset-0 opacity-[0.18]" />
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full opacity-70" />
      <div className="absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-indigo-500/5 to-transparent" />
    </div>
  );
};
