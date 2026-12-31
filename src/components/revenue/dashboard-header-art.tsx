/**
 * Decorative header artwork: an abstract revenue signal (trend curve, flow
 * trace and connected data points). Purely presentational, driven by CSS
 * animations and hidden from assistive tech. It never encodes real values.
 */
export function DashboardHeaderArt() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="dashboard-header-grid absolute inset-0" />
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
    </div>
  );
}
