import { useEffect, useRef, useState } from "react";

type MetricKey = "simpanan" | "pinjaman" | "shu";

const MONTHS = ["Jul", "Agu", "Sep", "Okt", "Nov", "Des"] as const;
const XS = [0, 72, 144, 216, 288, 360] as const;
const METRIC_KEYS: MetricKey[] = ["simpanan", "pinjaman", "shu"];

const METRICS: Record<
  MetricKey,
  { label: string; value: string; delta: string; ys: number[]; labels: string[] }
> = {
  simpanan: {
    label: "Total Simpanan Anggota",
    value: "Rp 1,42 M",
    delta: "+6,4% bulan ini",
    ys: [84, 70, 62, 44, 34, 16],
    labels: ["Rp 1,12 M", "Rp 1,18 M", "Rp 1,24 M", "Rp 1,31 M", "Rp 1,36 M", "Rp 1,42 M"]
  },
  pinjaman: {
    label: "Pinjaman Aktif Berjalan",
    value: "Rp 1,08 M",
    delta: "LDR 76,1% sehat",
    ys: [76, 66, 70, 48, 38, 24],
    labels: ["Rp 860 jt", "Rp 910 jt", "Rp 895 jt", "Rp 975 jt", "Rp 1,03 M", "Rp 1,08 M"]
  },
  shu: {
    label: "Proyeksi SHU Berjalan",
    value: "Rp 184,5 jt",
    delta: "+11,2% tahun ini",
    ys: [92, 82, 70, 56, 36, 14],
    labels: ["Rp 96 jt", "Rp 112 jt", "Rp 130 jt", "Rp 148 jt", "Rp 166 jt", "Rp 184,5 jt"]
  }
};

function buildSmoothPath(ys: number[]): string {
  let d = `M${XS[0]},${(ys[0] ?? 84).toFixed(1)}`;
  for (let i = 0; i < XS.length - 1; i++) {
    const x1 = XS[i] ?? 0;
    const y1 = ys[i] ?? 84;
    const x2 = XS[i + 1] ?? 360;
    const y2 = ys[i + 1] ?? 16;
    const cx = ((x1 + x2) / 2).toFixed(1);
    d += ` C${cx},${y1.toFixed(1)} ${cx},${y2.toFixed(1)} ${x2},${y2.toFixed(1)}`;
  }
  return d;
}

export function LandingHeroShowcase() {
  const [activeKey, setActiveKey] = useState<MetricKey>("simpanan");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const hoveringRef = useRef(false);
  const targetYsRef = useRef<number[]>([...METRICS.simpanan.ys]);
  const currentYsRef = useRef<number[]>([...METRICS.simpanan.ys]);
  const lineRef = useRef<SVGPathElement>(null);
  const areaRef = useRef<SVGPathElement>(null);
  const dotRef = useRef<SVGCircleElement>(null);
  const haloRef = useRef<SVGCircleElement>(null);

  useEffect(() => {
    targetYsRef.current = [...METRICS[activeKey].ys];
  }, [activeKey]);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const renderCurve = (ys: number[]) => {
      const lineD = buildSmoothPath(ys);
      lineRef.current?.setAttribute("d", lineD);
      areaRef.current?.setAttribute("d", `${lineD} L360,108 L0,108 Z`);
      const lastY = (ys[ys.length - 1] ?? 16).toFixed(1);
      dotRef.current?.setAttribute("cy", lastY);
      haloRef.current?.setAttribute("cy", lastY);
    };

    renderCurve(currentYsRef.current);
    if (reduced) return;

    let raf = 0;
    let phase = 0;
    const tick = () => {
      phase += 0.032;
      const ys = currentYsRef.current;
      const target = targetYsRef.current;
      const display = ys.map((y, i) => {
        const nextVal = y + ((target[i] ?? y) - y) * 0.11;
        ys[i] = nextVal;
        const wave = Math.sin(phase + i * 0.85) * 2.1;
        return Math.max(8, Math.min(98, nextVal + wave));
      });
      renderCurve(display);
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);

    const timer = window.setInterval(() => {
      if (hoveringRef.current) return;
      setActiveKey((prev) => METRIC_KEYS[(METRIC_KEYS.indexOf(prev) + 1) % METRIC_KEYS.length] ?? "simpanan");
    }, 4500);

    return () => {
      window.cancelAnimationFrame(raf);
      window.clearInterval(timer);
    };
  }, []);

  const active = METRICS[activeKey];
  const initialLine = buildSmoothPath(active.ys);
  const hoverX = hoverIdx !== null ? XS[hoverIdx] : 0;
  const hoverY = hoverIdx !== null ? currentYsRef.current[hoverIdx] : 0;

  return (
    <div className='showcase-stage' aria-label='Simulasi ringkasan eksekutif NexCoop'>
      <div className='showcase-grid'>
        <div
          className='showcase-main'
          onMouseEnter={() => {
            hoveringRef.current = true;
          }}
          onMouseLeave={() => {
            hoveringRef.current = false;
            setHoverIdx(null);
          }}
        >
          <div className='showcase-top'>
            <div className='showcase-title'>
              <span className='live-dot' aria-hidden='true' />
              <span>Ringkasan Koperasi</span>
            </div>
            <div className='showcase-tabs' role='tablist' aria-label='Pilih metrik'>
              {METRIC_KEYS.map((key) => (
                <button
                  key={key}
                  type='button'
                  role='tab'
                  aria-selected={activeKey === key}
                  className={activeKey === key ? "showcase-tab is-active" : "showcase-tab"}
                  onClick={() => setActiveKey(key)}
                >
                  {key === "simpanan" ? "Simpanan" : key === "pinjaman" ? "Pinjaman" : "SHU"}
                </button>
              ))}
            </div>
          </div>

          <div className='showcase-metric-row tabular'>
            <div>
              <small>{active.label}</small>
              <strong key={activeKey} className='showcase-val-anim'>
                {active.value}
              </strong>
            </div>
            <span className='showcase-delta'>{active.delta}</span>
          </div>

          <div className='showcase-chart-wrap'>
            <div className={hoverIdx !== null ? "chart-tooltip tabular visible" : "chart-tooltip tabular"}>
              {hoverIdx !== null ? `${MONTHS[hoverIdx]}: ${active.labels[hoverIdx]}` : ""}
            </div>
            <svg
              viewBox='0 0 360 108'
              width='100%'
              height='108'
              role='img'
              aria-label='Grafik pertumbuhan koperasi'
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                setHoverIdx(Math.round(relX * (XS.length - 1)));
              }}
              onMouseLeave={() => setHoverIdx(null)}
            >
              <defs>
                <linearGradient id='pulseFill' x1='0' y1='0' x2='0' y2='1'>
                  <stop offset='0%' stopColor='#0a6cff' stopOpacity='0.4' />
                  <stop offset='100%' stopColor='#0a6cff' stopOpacity='0' />
                </linearGradient>
              </defs>
              <line
                x1={hoverX}
                y1='6'
                x2={hoverX}
                y2='106'
                stroke='rgba(148,163,184,0.35)'
                strokeWidth='1'
                strokeDasharray='3 3'
                opacity={hoverIdx !== null ? 1 : 0}
              />
              <path ref={areaRef} d={`${initialLine} L360,108 L0,108 Z`} fill='url(#pulseFill)' />
              <path
                ref={lineRef}
                d={initialLine}
                fill='none'
                stroke='#3b82f6'
                strokeWidth='2.6'
                strokeLinecap='round'
              />
              <circle ref={haloRef} className='pulse-halo' cx='360' cy={active.ys[5]} r='5' fill='#60a5fa' />
              <circle
                ref={dotRef}
                cx='360'
                cy={active.ys[5]}
                r='4'
                fill='#93c5fd'
                stroke='#0f172a'
                strokeWidth='1.5'
              />
              <circle
                cx={hoverX}
                cy={hoverY}
                r='4.5'
                fill='#ffffff'
                stroke='#0a6cff'
                strokeWidth='2'
                opacity={hoverIdx !== null ? 1 : 0}
              />
            </svg>
            <div className='showcase-chart-months'>
              {MONTHS.map((m) => (
                <span key={m}>{m}</span>
              ))}
            </div>
          </div>
        </div>

        <div className='showcase-side'>
          <div className='showcase-card'>
            <div className='showcase-card-head'>
              Aliran Jurnal Otomatis
              <span>Langsung</span>
            </div>
            <ul className='tx-feed tabular'>
              <li>
                <div>
                  <strong>Setoran Wajib</strong>
                  <small>Jurnal Kas &amp; Simpanan</small>
                </div>
                <span className='tx-amt'>+Rp 250.000</span>
              </li>
              <li>
                <div>
                  <strong>Angsuran Pinjaman</strong>
                  <small>Pokok + Jasa otomatis</small>
                </div>
                <span className='tx-amt'>+Rp 1.200.000</span>
              </li>
              <li>
                <div>
                  <strong>Kasir Unit Toko</strong>
                  <small>Masuk laporan konsolidasi</small>
                </div>
                <span className='tx-amt'>+Rp 85.000</span>
              </li>
            </ul>
          </div>

          <div className='showcase-card'>
            <div className='showcase-card-head'>
              Kesehatan Portofolio KOL
              <span>NPL 4,2%</span>
            </div>
            <div className='kol-bar' aria-label='Distribusi kolektibilitas pinjaman'>
              <span className='kol-seg' style={{ width: "78%", background: "#10b981" }} />
              <span className='kol-seg' style={{ width: "14%", background: "#f59e0b" }} />
              <span className='kol-seg' style={{ width: "8%", background: "#dc2626" }} />
            </div>
            <div className='kol-legend tabular'>
              <span>
                <b>78%</b> Lancar
              </span>
              <span>
                <b>14%</b> Perhatian
              </span>
              <span>
                <b>8%</b> Tindak lanjut
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
