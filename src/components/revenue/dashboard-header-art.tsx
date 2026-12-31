import { useEffect, useRef } from "react";
import { useReducedMotion } from "@/lib/use-reduced-motion";

type ContourLane = {
  base: number;
  amp: number;
  freq: number;
  speed: number;
  phase: number;
  color: string;
  alpha: number;
  width: number;
};

const CONTOUR_LANES: ContourLane[] = [
  { base: 0.56, amp: 0.085, freq: 0.0092, speed: 0.22, phase: 0.4, color: "143, 224, 206", alpha: 0.3, width: 1.25 },
  { base: 0.68, amp: 0.105, freq: 0.0074, speed: -0.18, phase: 1.9, color: "143, 224, 206", alpha: 0.18, width: 1.0 },
  { base: 0.8, amp: 0.07, freq: 0.0108, speed: 0.26, phase: 3.1, color: "243, 201, 139", alpha: 0.22, width: 1.1 },
  { base: 0.9, amp: 0.06, freq: 0.0086, speed: -0.15, phase: 4.6, color: "214, 236, 228", alpha: 0.14, width: 1.0 },
  { base: 0.46, amp: 0.075, freq: 0.0064, speed: 0.19, phase: 5.4, color: "143, 224, 206", alpha: 0.13, width: 0.9 },
];

const PACKET_COUNT = 16;

type Packet = {
  lane: number;
  offset: number;
  speed: number;
  size: number;
  brass: boolean;
};

/**
 * Animated decorative revenue landscape: slow topographic contour lines with
 * drifting telemetry packets and gentle pointer parallax. Purely ambient (no
 * real values), capped at ~30fps, paused offscreen or when the tab is hidden,
 * and rendered as a single static frame under reduced motion.
 */
function HeroLandscapeCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const surface: HTMLCanvasElement = canvas;
    const ctx2d: CanvasRenderingContext2D = context;

    let width = 0;
    let height = 0;
    let raf = 0;
    let running = false;
    let visible = true;
    let lastFrame = 0;
    let time = 0;
    let parallaxX = 0;
    let parallaxY = 0;
    let targetX = 0;
    let targetY = 0;

    const packets: Packet[] = Array.from({ length: PACKET_COUNT }, (_, index) => ({
      lane: index % CONTOUR_LANES.length,
      offset: (index * 0.6180339887) % 1,
      speed: 0.014 + (index % 5) * 0.0045,
      size: index % 4 === 0 ? 2.2 : 1.5,
      brass: index % 5 === 3,
    }));

    function laneY(lane: ContourLane, x: number, t: number) {
      const sampleX = x + parallaxX * 18;
      const wave =
        Math.sin(sampleX * lane.freq + t * lane.speed + lane.phase) * lane.amp +
        Math.sin(sampleX * lane.freq * 0.46 - t * lane.speed * 0.6 + lane.phase * 1.7) * lane.amp * 0.42;
      return (lane.base + wave) * height + parallaxY * 9;
    }

    function draw(t: number) {
      const ctx = ctx2d;
      ctx.clearRect(0, 0, width, height);
      if (width < 2 || height < 2) return;

      const step = width > 900 ? 14 : 10;

      for (const lane of CONTOUR_LANES) {
        ctx.beginPath();
        for (let x = -step; x <= width + step; x += step) {
          const y = laneY(lane, x, t);
          if (x <= -step) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.lineWidth = lane.width;
        ctx.strokeStyle = `rgba(${lane.color}, ${lane.alpha})`;
        ctx.lineCap = "round";
        ctx.stroke();
      }

      for (const packet of packets) {
        const lane = CONTOUR_LANES[packet.lane];
        const progress = (packet.offset + t * packet.speed) % 1.08;
        const x = (progress - 0.04) * width;
        if (x < -12 || x > width + 12) continue;
        const y = laneY(lane, x, t);
        const edge = Math.min(1, Math.max(0, Math.sin((progress / 1.08) * Math.PI) * 1.5));
        const baseColor = packet.brass ? "243, 201, 139" : "143, 224, 206";

        ctx.beginPath();
        ctx.arc(x, y, packet.size * 4.2, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${baseColor}, ${(0.09 * edge).toFixed(3)})`;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(x, y, packet.size, 0, Math.PI * 2);
        ctx.fillStyle = packet.brass
          ? `rgba(255, 226, 184, ${(0.72 * edge).toFixed(3)})`
          : `rgba(198, 247, 235, ${(0.75 * edge).toFixed(3)})`;
        ctx.fill();
      }
    }

    function resize() {
      const canvas = surface;
      const ctx = ctx2d;
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw(time);
    }

    function frame(now: number) {
      if (!running) return;
      raf = requestAnimationFrame(frame);
      if (now - lastFrame < 33) return;
      const dt = lastFrame ? Math.min(0.05, (now - lastFrame) / 1000) : 0.016;
      lastFrame = now;
      time += dt;
      parallaxX += (targetX - parallaxX) * 0.05;
      parallaxY += (targetY - parallaxY) * 0.05;
      draw(time);
    }

    function start() {
      if (reducedMotion || running || !visible || document.hidden) return;
      running = true;
      lastFrame = 0;
      raf = requestAnimationFrame(frame);
    }

    function stop() {
      running = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    }

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const nx = event.clientX / Math.max(1, window.innerWidth) - 0.5;
      const ny = event.clientY / Math.max(1, window.innerHeight) - 0.5;
      targetX = Math.max(-1, Math.min(1, nx * 2));
      targetY = Math.max(-1, Math.min(1, ny * 2));
    };

    const onResize = () => resize();

    const onVisibility = () => {
      if (document.hidden) stop();
      else start();
    };

    resize();

    window.addEventListener("resize", onResize);

    if (reducedMotion) {
      draw(0);
      return () => {
        window.removeEventListener("resize", onResize);
      };
    }

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          visible = entries[0]?.isIntersecting ?? true;
          if (visible) start();
          else stop();
        },
        { threshold: 0 },
      );
      observer.observe(canvas);
    }

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    start();

    return () => {
      stop();
      observer?.disconnect();
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [reducedMotion]);

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 h-full w-full opacity-70"
      aria-hidden="true"
    />
  );
}

/**
 * Decorative header artwork: an abstract revenue signal (trend curve, flow
 * trace and connected data points) over a living contour landscape. Purely
 * presentational and hidden from assistive tech. It never encodes real values.
 */
export function DashboardHeaderArt() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="dashboard-header-grid absolute inset-0" />
      <HeroLandscapeCanvas />
      <div className="absolute -top-28 left-[36%] h-72 w-72 rounded-full bg-[#8fe0ce]/10 blur-3xl" />
      <div className="absolute -bottom-24 right-[8%] h-56 w-56 rounded-full bg-[#f3c98b]/[0.07] blur-3xl" />

      <svg
        className="absolute top-0 right-0 hidden h-full w-[60%] lg:block"
        viewBox="0 0 760 280"
        preserveAspectRatio="xMaxYMid slice"
        fill="none"
      >
        <defs>
          <linearGradient id="dashboard-header-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#8fe0ce" stopOpacity="0.16" />
            <stop offset="70%" stopColor="#8fe0ce" stopOpacity="0.03" />
            <stop offset="100%" stopColor="#8fe0ce" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="dashboard-header-line" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#8fe0ce" stopOpacity="0.04" />
            <stop offset="42%" stopColor="#8fe0ce" stopOpacity="0.42" />
            <stop offset="100%" stopColor="#f3c98b" stopOpacity="0.6" />
          </linearGradient>
        </defs>

        <line x1="0" y1="242" x2="760" y2="242" stroke="#ffffff" strokeOpacity="0.06" strokeWidth="1" />

        <path
          className="dashboard-flow-fill"
          d="M0 206 C 70 198 110 168 170 174 C 236 180 262 132 330 138 C 396 144 430 96 500 104 C 566 112 604 62 676 70 C 712 74 738 52 760 44 L 760 280 L 0 280 Z"
          fill="url(#dashboard-header-area)"
        />
        <path
          className="dashboard-flow-draw"
          d="M0 206 C 70 198 110 168 170 174 C 236 180 262 132 330 138 C 396 144 430 96 500 104 C 566 112 604 62 676 70 C 712 74 738 52 760 44"
          stroke="url(#dashboard-header-line)"
          strokeWidth="2"
          strokeLinecap="round"
          pathLength={1}
        />
        <path
          className="dashboard-flow-line"
          d="M0 238 C 90 226 130 198 200 204 C 272 210 300 160 372 166 C 444 172 474 122 548 130 C 616 138 660 94 760 86"
          stroke="#8fe0ce"
          strokeOpacity="0.24"
          strokeWidth="1.3"
          strokeDasharray="4 9"
          strokeLinecap="round"
        />

        {[
          { x: 170, y: 174, delay: 560, color: "#8fe0ce" },
          { x: 330, y: 138, delay: 760, color: "#8fe0ce" },
          { x: 500, y: 104, delay: 960, color: "#8fe0ce" },
          { x: 676, y: 70, delay: 1160, color: "#f3c98b" },
        ].map((node) => (
          <g key={`${node.x}-${node.y}`}>
            <circle
              className="dashboard-node"
              style={{ animationDelay: `${node.delay}ms` }}
              cx={node.x}
              cy={node.y}
              r="7.5"
              stroke={node.color}
              strokeOpacity="0.22"
              strokeWidth="1"
            />
            <circle
              className="dashboard-node"
              style={{ animationDelay: `${node.delay + 60}ms` }}
              cx={node.x}
              cy={node.y}
              r="3"
              fill={node.color}
            />
          </g>
        ))}

        <circle
          className="dashboard-node-ping"
          style={{ animationDelay: "1400ms" }}
          cx="500"
          cy="104"
          r="6"
          stroke="#8fe0ce"
          strokeOpacity="0.55"
          strokeWidth="1.2"
        />
      </svg>

      <div className="dashboard-hero-sheen" />
    </div>
  );
}
