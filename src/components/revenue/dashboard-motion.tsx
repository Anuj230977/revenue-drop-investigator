import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useReducedMotion } from "@/lib/use-reduced-motion";
import type { IconComponent } from "./ui";

/**
 * Observe an element's viewport intersection. Used for scroll reveals and for
 * starting one-shot sequences (such as the accounting bridge) only when the
 * section is actually on screen.
 */
export function useInView<T extends Element>({
  once = false,
  rootMargin = "0px 0px -8% 0px",
  threshold = 0.12,
}: {
  once?: boolean;
  rootMargin?: string;
  threshold?: number;
} = {}) {
  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        if (entry.isIntersecting) {
          setInView(true);
          if (once) observer.disconnect();
        } else if (!once) {
          setInView(false);
        }
      },
      { rootMargin, threshold },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [once, rootMargin, threshold]);

  return { ref, inView };
}

/**
 * Scroll-triggered reveal wrapper. The hidden state is only applied by CSS
 * under `prefers-reduced-motion: no-preference`, so reduced-motion visitors
 * and no-JS snapshots always render the content fully visible.
 */
export function Reveal({
  children,
  className = "",
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  const reducedMotion = useReducedMotion();
  const { ref, inView } = useInView<HTMLDivElement>({ once: true });
  const revealed = reducedMotion || inView;
  const style = delay
    ? ({ "--reveal-delay": `${delay}ms` } as CSSProperties)
    : undefined;

  return (
    <div
      ref={ref}
      className={`dashboard-reveal ${className}`}
      data-revealed={revealed ? "true" : "false"}
      style={style}
    >
      {children}
    </div>
  );
}

/** Thin scroll-progress hairline pinned to the top of the dashboard. */
export function DashboardScrollProgress() {
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const doc = document.documentElement;
      const max = doc.scrollHeight - window.innerHeight;
      const progress = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      if (barRef.current) barRef.current.style.transform = `scaleX(${progress.toFixed(4)})`;
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-50 h-[2px]">
      <div
        ref={barRef}
        className="h-full origin-left bg-gradient-to-r from-[#0f6b5c] via-[#2f9b87] to-[#b58a4a]"
        style={{ transform: "scaleX(0)" }}
      />
    </div>
  );
}

export type DashboardAnchorSection = {
  id: string;
  label: string;
  icon: IconComponent;
};

/**
 * Wide-screen section rail: fixed-width icon buttons whose labels fade in as a
 * tooltip on hover/focus without shifting the rail, and the active pill follows
 * the section currently under the reading line.
 */
export function DashboardAnchorRail({
  sections,
  label = "Dashboard sections",
}: {
  sections: DashboardAnchorSection[];
  label?: string;
}) {
  const reducedMotion = useReducedMotion();
  const [active, setActive] = useState(sections[0]?.id ?? "");

  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const marker = window.innerHeight * 0.38;
      let current = sections[0]?.id ?? "";
      for (const section of sections) {
        const element = document.getElementById(section.id);
        if (element && element.getBoundingClientRect().top <= marker) current = section.id;
      }
      setActive(current);
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [sections]);

  function goTo(id: string) {
    const element = document.getElementById(id);
    if (!element) return;
    element.scrollIntoView({
      behavior: reducedMotion ? "auto" : "smooth",
      block: "start",
    });
  }

  return (
    <nav
      aria-label={label}
      className="pointer-events-none fixed top-1/2 right-4 z-40 hidden -translate-y-1/2 xl:block"
    >
      <div className="pointer-events-auto flex flex-col items-end gap-1 rounded-full border border-line bg-surface/90 p-1.5 shadow-[0_18px_40px_-24px_rgba(16,35,30,0.45)] backdrop-blur">
        {sections.map((section) => {
          const Icon = section.icon;
          const isActive = active === section.id;
          return (
            <button
              key={section.id}
              type="button"
              onClick={() => goTo(section.id)}
              aria-label={section.label}
              aria-current={isActive ? "location" : undefined}
              title={section.label}
              className="group relative flex h-9 w-8 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
            >
              <span
                className={`pointer-events-none absolute top-1/2 right-full mr-2 -translate-y-1/2 rounded-md border border-line bg-surface px-2 py-1 text-[10px] font-semibold tracking-[0.08em] whitespace-nowrap uppercase opacity-0 shadow-card transition-opacity duration-200 group-hover:text-accent group-hover:opacity-100 group-focus-visible:text-accent group-focus-visible:opacity-100 motion-reduce:transition-none ${
                  isActive ? "text-accent-strong" : "text-muted"
                }`}
              >
                {section.label}
              </span>
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors duration-200 motion-reduce:transition-none ${
                  isActive
                    ? "bg-sidebar text-[#8fe0ce]"
                    : "text-muted group-hover:bg-bg group-hover:text-ink group-focus-visible:bg-bg group-focus-visible:text-ink"
                }`}
              >
                <Icon className="h-4 w-4" strokeWidth={1.8} />
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
