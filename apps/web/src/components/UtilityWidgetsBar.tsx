import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSun,
  Crosshair,
  Droplets,
  MapPin,
  Moon,
  RefreshCw,
  Sun,
  Wind,
  X,
} from 'lucide-react';
import { HorizontalScrollStrip } from './HorizontalScrollStrip';

export interface VcbRateData {
  buy_cash: number | null;
  buy_transfer: number | null;
  sell: number | null;
  updated_at: string | null;
  source: string;
}

export interface WidgetMarketData {
  fetched_at: string;
  vcb_usd: VcbRateData | null;
  vcb_eur?: VcbRateData | null;
  vcb_jpy?: VcbRateData | null;
  crypto_btc?: {
    usd: number;
    change_24h_pct: number | null;
    source: string;
  } | null;
  vn_index?: {
    value: number;
    change: number | null;
    change_pct: number | null;
    updated_at: string | null;
    source: string;
  } | null;
  vn_fuel?: {
    ron95_v1: number | null;
    ron95_v2: number | null;
    e5_ron92_v1: number | null;
    do_v1: number | null;
    updated_at: string | null;
    source: string;
  } | null;
  sjc_gold: {
    bar_buy: number | null;
    bar_sell: number | null;
    ring_buy: number | null;
    ring_sell: number | null;
    updated_at: string | null;
    source: string;
  } | null;
  world_gold: {
    usd_oz: number;
    change_pct: number | null;
    vnd_per_luong: number | null;
    spread_vs_sjc: number | null;
    source: string;
  } | null;
  world_silver: {
    usd_oz: number;
    change_pct: number | null;
    vnd_per_luong: number | null;
    source: string;
  } | null;
  vn_silver: {
    buy: number | null;
    sell: number | null;
    unit: string;
    source: string;
  } | null;
}

export interface WidgetWeatherData {
  fetched_at: string;
  city: string;
  region: string | null;
  country: string | null;
  lat: number;
  lon: number;
  location_source: 'gps' | 'ip' | 'vercel_geo' | 'default';
  temp_c: number;
  feels_like_c: number | null;
  temp_min_c: number | null;
  temp_max_c: number | null;
  humidity_pct: number | null;
  wind_kmh: number | null;
  weather_code: number;
  condition_vi: string;
  icon: 'sun' | 'moon' | 'partly-cloudy' | 'cloud' | 'fog' | 'rain' | 'storm';
  is_day: boolean;
  stale?: boolean;
}

const GPS_STORAGE_KEY = 'reporadar_weather_gps';

function readSavedGps(): { lat: number; lon: number } | null {
  try {
    const raw = window.localStorage.getItem(GPS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { lat?: unknown; lon?: unknown };
    if (
      typeof parsed.lat === 'number' &&
      Number.isFinite(parsed.lat) &&
      typeof parsed.lon === 'number' &&
      Number.isFinite(parsed.lon)
    ) {
      return { lat: parsed.lat, lon: parsed.lon };
    }
  } catch {
    // ignore
  }
  return null;
}

function formatMillion(vnd: number | null | undefined, digits = 1): string {
  if (!vnd || !Number.isFinite(vnd)) return '—';
  return `${(vnd / 1_000_000).toFixed(digits)}`;
}

function formatVnd(vnd: number | null | undefined): string {
  if (!vnd || !Number.isFinite(vnd)) return '—';
  return Math.round(vnd).toLocaleString('vi-VN');
}

function formatSignedPct(pct: number | null | undefined): string | null {
  if (typeof pct !== 'number' || !Number.isFinite(pct)) return null;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(2)}%`;
}

function WeatherGlyph({ icon, size = 14 }: { icon: WidgetWeatherData['icon']; size?: number }) {
  switch (icon) {
    case 'sun':
      return <Sun size={size} strokeWidth={1.6} className="text-[var(--sem-warning)]" />;
    case 'moon':
      return <Moon size={size} strokeWidth={1.6} className="text-[var(--accent-text)]" />;
    case 'cloud':
      return <Cloud size={size} strokeWidth={1.6} className="text-[var(--text-secondary)]" />;
    case 'fog':
      return <CloudFog size={size} strokeWidth={1.6} className="text-[var(--text-muted)]" />;
    case 'rain':
      return <CloudRain size={size} strokeWidth={1.6} className="text-[var(--accent-text)]" />;
    case 'storm':
      return <CloudLightning size={size} strokeWidth={1.6} className="text-[var(--sem-warning)]" />;
    default:
      return <CloudSun size={size} strokeWidth={1.6} className="text-[var(--sem-warning)]" />;
  }
}

function locationSourceLabel(src: WidgetWeatherData['location_source']): string {
  if (src === 'gps') return 'GPS thiết bị';
  if (src === 'vercel_geo') return 'Vị trí IP (Edge)';
  if (src === 'ip') return 'Vị trí IP';
  return 'Mặc định (Hà Nội)';
}

export function UtilityWidgetsBar({
  mode,
  maxWidthClass = 'max-w-[1440px]',
}: {
  mode: 'nas' | 'vercel';
  maxWidthClass?: string;
}) {
  const [weather, setWeather] = useState<WidgetWeatherData | null>(null);
  const [market, setMarket] = useState<WidgetMarketData | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(true);
  const [marketLoading, setMarketLoading] = useState(true);
  const [weatherOpen, setWeatherOpen] = useState(false);
  const [marketModalOpen, setMarketModalOpen] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [hasSavedGps, setHasSavedGps] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const weatherUrl = useCallback(
    (opts?: { lat?: number; lon?: number; refresh?: boolean }) => {
      const qs = new URLSearchParams();
      if (mode === 'vercel') qs.set('type', 'weather');
      if (opts?.lat !== undefined && opts?.lon !== undefined) {
        qs.set('lat', String(opts.lat));
        qs.set('lon', String(opts.lon));
      }
      if (opts?.refresh) qs.set('refresh', '1');
      const base = mode === 'vercel' ? '/api/widgets' : '/api/widgets/weather';
      const qStr = qs.toString();
      return `${base}${qStr ? `?${qStr}` : ''}`;
    },
    [mode],
  );

  const marketUrl = useCallback(
    (refresh = false) => {
      if (mode === 'vercel') {
        return `/api/widgets?type=market${refresh ? '&refresh=1' : ''}`;
      }
      return `/api/widgets/market${refresh ? '?refresh=1' : ''}`;
    },
    [mode],
  );

  const loadWeather = useCallback(
    async (opts?: { lat?: number; lon?: number; refresh?: boolean }) => {
      setWeatherLoading(true);
      try {
        const res = await fetch(weatherUrl(opts), { credentials: 'same-origin' });
        if (res.ok) {
          const data = (await res.json()) as WidgetWeatherData;
          if (typeof data.temp_c === 'number') setWeather(data);
        }
      } catch {
        // non-blocking widget
      } finally {
        setWeatherLoading(false);
      }
    },
    [weatherUrl],
  );

  const loadMarket = useCallback(
    async (refresh = false) => {
      setMarketLoading(true);
      try {
        const res = await fetch(marketUrl(refresh), { credentials: 'same-origin' });
        if (res.ok) {
          const data = (await res.json()) as WidgetMarketData;
          setMarket(data);
        }
      } catch {
        // non-blocking widget
      } finally {
        setMarketLoading(false);
      }
    },
    [marketUrl],
  );

  useEffect(() => {
    const saved = readSavedGps();
    setHasSavedGps(Boolean(saved));
    void loadWeather(saved ?? undefined);
    void loadMarket(false);
    const id = window.setInterval(() => {
      void loadMarket(false);
    }, 15 * 60_000);
    return () => window.clearInterval(id);
  }, [loadMarket, loadWeather]);

  useEffect(() => {
    if (!weatherOpen) return;
    const onDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setWeatherOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setWeatherOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [weatherOpen]);

  useEffect(() => {
    if (!marketModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMarketModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [marketModalOpen]);

  const handleUseGps = () => {
    if (!('geolocation' in navigator)) {
      setGpsError('Trình duyệt không hỗ trợ định vị GPS.');
      return;
    }
    setGpsBusy(true);
    setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = {
          lat: Number(pos.coords.latitude.toFixed(4)),
          lon: Number(pos.coords.longitude.toFixed(4)),
        };
        try {
          window.localStorage.setItem(GPS_STORAGE_KEY, JSON.stringify(coords));
        } catch {
          // ignore
        }
        setHasSavedGps(true);
        setGpsBusy(false);
        void loadWeather({ ...coords, refresh: true });
      },
      () => {
        setGpsBusy(false);
        setGpsError('Không lấy được quyền vị trí GPS. Đang dùng vị trí theo IP.');
      },
      { timeout: 8000, maximumAge: 600_000 },
    );
  };

  const handleUseIp = () => {
    try {
      window.localStorage.removeItem(GPS_STORAGE_KEY);
    } catch {
      // ignore
    }
    setHasSavedGps(false);
    setGpsError(null);
    void loadWeather({ refresh: true });
  };

  const hasMarketData = Boolean(
    market &&
      (market.sjc_gold ||
        market.world_gold ||
        market.world_silver ||
        market.vcb_usd ||
        market.crypto_btc ||
        market.vn_index ||
        market.vn_fuel),
  );
  const goldDelta = formatSignedPct(market?.world_gold?.change_pct);
  const silverDelta = formatSignedPct(market?.world_silver?.change_pct);

  return (
    <div
      aria-label="Tiện ích thời tiết và thị trường"
      className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
    >
      <div
        className={`mx-auto flex min-h-[36px] ${maxWidthClass} items-center gap-2 px-3 py-1 sm:px-4`}
      >
        {/* Left: Weather button + popover */}
        <div ref={popoverRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setWeatherOpen((o) => !o)}
            aria-expanded={weatherOpen}
            title="Xem chi tiết thời tiết & đổi vị trí"
            className="radar-transition-surface inline-flex h-9 sm:h-7 items-center gap-1.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11.5px] font-medium text-[var(--text-primary)] hover:border-[var(--accent-border)]"
          >
            {weather ? (
              <>
                <WeatherGlyph icon={weather.icon} size={13} />
                <span className="max-w-[92px] truncate sm:max-w-[130px]">{weather.city}</span>
                <span className="num-tabular font-semibold">{Math.round(weather.temp_c)}°C</span>
              </>
            ) : (
              <>
                <CloudSun size={13} strokeWidth={1.5} className="text-[var(--text-muted)]" />
                <span className="text-[var(--text-muted)]">
                  {weatherLoading ? 'Thời tiết…' : 'Thời tiết'}
                </span>
              </>
            )}
          </button>

          {weatherOpen && (
            <div
              role="region"
              aria-label="Chi tiết thời tiết"
              className="absolute left-0 top-full z-40 mt-1.5 w-[264px] space-y-2.5 rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-card)] p-3 text-[12px] shadow-lg"
            >
              {weather ? (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1 text-[13px] font-semibold text-[var(--text-primary)]">
                        <MapPin size={13} className="text-[var(--accent-text)]" />
                        <span>{weather.city}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                        {weather.condition_vi} · {locationSourceLabel(weather.location_source)}
                        {weather.stale ? ' · Dữ liệu lưu tạm' : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <WeatherGlyph icon={weather.icon} size={22} />
                      <span className="num-tabular text-[20px] font-bold leading-none text-[var(--text-primary)]">
                        {Math.round(weather.temp_c)}°
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 text-center text-[11px]">
                    <div>
                      <div className="text-[var(--text-muted)]">Cảm giác</div>
                      <div className="num-tabular font-semibold text-[var(--text-primary)]">
                        {weather.feels_like_c !== null ? `${Math.round(weather.feels_like_c)}°C` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="inline-flex items-center gap-0.5 text-[var(--text-muted)]">
                        <Droplets size={10} />
                        <span>Độ ẩm</span>
                      </div>
                      <div className="num-tabular font-semibold text-[var(--text-primary)]">
                        {weather.humidity_pct !== null ? `${Math.round(weather.humidity_pct)}%` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="inline-flex items-center gap-0.5 text-[var(--text-muted)]">
                        <Wind size={10} />
                        <span>Gió</span>
                      </div>
                      <div className="num-tabular font-semibold text-[var(--text-primary)]">
                        {weather.wind_kmh !== null ? `${Math.round(weather.wind_kmh)} km/h` : '—'}
                      </div>
                    </div>
                  </div>

                  {(weather.temp_min_c !== null || weather.temp_max_c !== null) && (
                    <div className="num-tabular flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                      <span>Thấp nhất: {weather.temp_min_c !== null ? `${Math.round(weather.temp_min_c)}°C` : '—'}</span>
                      <span>Cao nhất: {weather.temp_max_c !== null ? `${Math.round(weather.temp_max_c)}°C` : '—'}</span>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-[var(--text-muted)]">Chưa tải được dữ liệu thời tiết.</p>
              )}

              {gpsError && <p className="text-[11px] text-[var(--sem-warning)]">{gpsError}</p>}

              <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-2">
                <button
                  type="button"
                  disabled={gpsBusy}
                  onClick={handleUseGps}
                  className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-[6px] border border-[var(--accent-border)] bg-[var(--accent-subtle)] px-2 text-[11px] font-medium text-[var(--accent-text)] hover:opacity-90 disabled:opacity-50"
                >
                  <Crosshair size={12} />
                  <span>{gpsBusy ? 'Đang định vị…' : 'Định vị GPS'}</span>
                </button>
                {hasSavedGps && (
                  <button
                    type="button"
                    onClick={handleUseIp}
                    className="inline-flex h-7 items-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    Dùng IP
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void loadWeather({ ...(readSavedGps() ?? {}), refresh: true })}
                  aria-label="Làm mới thời tiết"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <RefreshCw size={12} className={weatherLoading ? 'animate-spin' : ''} />
                </button>
              </div>
            </div>
          )}
        </div>

        <span className="h-4 w-px shrink-0 bg-[var(--border-hairline)]" aria-hidden="true" />

        {/* Right: Scrollable Market Chips */}
        <HorizontalScrollStrip
          className="min-w-0 flex-1"
          innerClassName="gap-1.5 items-center"
          fadeBg="var(--bg-canvas)"
        >
          {!hasMarketData ? (
            <span className="whitespace-nowrap text-[11px] text-[var(--text-muted)]">
              {marketLoading ? 'Đang tải giá vàng, bạc, USD…' : 'Chưa tải được tỷ giá thị trường'}
            </span>
          ) : (
            <>
              {market?.sjc_gold && (market.sjc_gold.bar_buy || market.sjc_gold.bar_sell) && (
                <button
                  type="button"
                  onClick={() => setMarketModalOpen(true)}
                  className="radar-transition-surface num-tabular inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] hover:border-[var(--accent-border)]"
                >
                  <span className="font-semibold text-[var(--sem-warning)]">SJC</span>
                  <span className="text-[var(--text-primary)]">
                    {formatMillion(market.sjc_gold.bar_buy)}/{formatMillion(market.sjc_gold.bar_sell)}tr
                  </span>
                </button>
              )}

              {market?.world_gold && (
                <button
                  type="button"
                  onClick={() => setMarketModalOpen(true)}
                  className="radar-transition-surface num-tabular inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] hover:border-[var(--accent-border)]"
                >
                  <span className="font-medium text-[var(--text-secondary)]">Vàng TG</span>
                  <span className="text-[var(--text-primary)]">
                    ${Math.round(market.world_gold.usd_oz).toLocaleString('en-US')}
                  </span>
                  {market.world_gold.vnd_per_luong && (
                    <span className="hidden text-[var(--text-muted)] md:inline">
                      (~{formatMillion(market.world_gold.vnd_per_luong)}tr)
                    </span>
                  )}
                  {goldDelta && (
                    <span
                      className={
                        (market.world_gold.change_pct ?? 0) >= 0
                          ? 'text-[var(--sem-positive)]'
                          : 'text-[var(--sem-danger)]'
                      }
                    >
                      {goldDelta}
                    </span>
                  )}
                </button>
              )}

              {(market?.vn_silver || market?.world_silver) && (
                <button
                  type="button"
                  onClick={() => setMarketModalOpen(true)}
                  className="radar-transition-surface num-tabular inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] hover:border-[var(--accent-border)]"
                >
                  <span className="font-medium text-[var(--text-secondary)]">
                    {market.vn_silver ? 'Bạc VN' : 'Bạc TG'}
                  </span>
                  {market.vn_silver ? (
                    <span className="text-[var(--text-primary)]">
                      {formatMillion(market.vn_silver.buy, 2)}/{formatMillion(market.vn_silver.sell, 2)}tr
                    </span>
                  ) : (
                    market.world_silver && (
                      <>
                        <span className="text-[var(--text-primary)]">
                          ${market.world_silver.usd_oz.toFixed(2)}
                        </span>
                        {silverDelta && (
                          <span
                            className={
                              (market.world_silver.change_pct ?? 0) >= 0
                                ? 'text-[var(--sem-positive)]'
                                : 'text-[var(--sem-danger)]'
                            }
                          >
                            {silverDelta}
                          </span>
                        )}
                      </>
                    )
                  )}
                </button>
              )}

              {market?.vcb_usd && (market.vcb_usd.buy_cash || market.vcb_usd.sell) && (
                <button
                  type="button"
                  onClick={() => setMarketModalOpen(true)}
                  className="radar-transition-surface num-tabular inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] hover:border-[var(--accent-border)]"
                >
                  <span className="font-semibold text-[var(--sem-positive)]">USD VCB</span>
                  <span className="text-[var(--text-primary)]">
                    {formatVnd(market.vcb_usd.buy_cash)}/{formatVnd(market.vcb_usd.sell)}
                  </span>
                </button>
              )}

              {market?.crypto_btc && (
                <button
                  type="button"
                  onClick={() => setMarketModalOpen(true)}
                  className="radar-transition-surface num-tabular inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] hover:border-[var(--accent-border)]"
                >
                  <span className="font-semibold text-[var(--accent-text)]">BTC</span>
                  <span className="text-[var(--text-primary)]">
                    ${Math.round(market.crypto_btc.usd).toLocaleString('en-US')}
                  </span>
                  {formatSignedPct(market.crypto_btc.change_24h_pct) && (
                    <span
                      className={
                        (market.crypto_btc.change_24h_pct ?? 0) >= 0
                          ? 'text-[var(--sem-positive)]'
                          : 'text-[var(--sem-danger)]'
                      }
                    >
                      {formatSignedPct(market.crypto_btc.change_24h_pct)}
                    </span>
                  )}
                </button>
              )}

              {market?.vn_index && (
                <button
                  type="button"
                  onClick={() => setMarketModalOpen(true)}
                  className="radar-transition-surface num-tabular inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] hover:border-[var(--accent-border)]"
                >
                  <span className="font-semibold text-[var(--text-secondary)]">VN-Index</span>
                  <span className="text-[var(--text-primary)]">
                    {market.vn_index.value.toLocaleString('en-US', { maximumFractionDigits: 1 })}
                  </span>
                  {formatSignedPct(market.vn_index.change_pct) && (
                    <span
                      className={
                        (market.vn_index.change_pct ?? 0) >= 0
                          ? 'text-[var(--sem-positive)]'
                          : 'text-[var(--sem-danger)]'
                      }
                    >
                      {formatSignedPct(market.vn_index.change_pct)}
                    </span>
                  )}
                </button>
              )}

              {market?.vn_fuel?.ron95_v1 && (
                <button
                  type="button"
                  onClick={() => setMarketModalOpen(true)}
                  className="radar-transition-surface num-tabular inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] hover:border-[var(--accent-border)]"
                >
                  <span className="font-medium text-[var(--text-secondary)]">RON 95</span>
                  <span className="text-[var(--text-primary)]">
                    {formatVnd(market.vn_fuel.ron95_v1)}đ
                  </span>
                </button>
              )}
            </>
          )}
        </HorizontalScrollStrip>
      </div>

      {/* Detailed Market Modal (Vietnam vs World) */}
      {marketModalOpen && market && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Chi tiết giá vàng, bạc và tỷ giá USD"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-overlay)] p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMarketModalOpen(false);
          }}
        >
          <div className="w-full max-w-2xl overflow-hidden rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-card)] shadow-xl">
            <header className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3">
              <div>
                <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                  Thị trường Vàng · Bạc · Ngoại tệ · VN-Index · Xăng dầu
                </h2>
                <p className="num-tabular text-[11px] text-[var(--text-muted)]">
                  Cập nhật: {new Date(market.fetched_at).toLocaleString('vi-VN')} (quy đổi 1 lượng = 37.5g ≈ 1.2057 oz theo bán VCB)
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={marketLoading}
                  onClick={() => void loadMarket(true)}
                  className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
                >
                  <RefreshCw size={13} className={marketLoading ? 'animate-spin' : ''} />
                  <span className="hidden sm:inline">Làm mới</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMarketModalOpen(false)}
                  aria-label="Đóng"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <X size={15} />
                </button>
              </div>
            </header>

            <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
              {/* Gold VN */}
              <div className="space-y-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
                <h3 className="text-[12px] font-semibold text-[var(--sem-warning)]">
                  Vàng Việt Nam (SJC · VNĐ/lượng)
                </h3>
                {market.sjc_gold ? (
                  <div className="space-y-1.5 text-[12px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-secondary)]">Vàng miếng SJC 1L</span>
                      <span className="num-tabular font-semibold text-[var(--text-primary)]">
                        {formatMillion(market.sjc_gold.bar_buy, 2)} / {formatMillion(market.sjc_gold.bar_sell, 2)} tr
                      </span>
                    </div>
                    {(market.sjc_gold.ring_buy || market.sjc_gold.ring_sell) && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-secondary)]">Nhẫn SJC 99.99%</span>
                        <span className="num-tabular font-medium text-[var(--text-primary)]">
                          {formatMillion(market.sjc_gold.ring_buy, 2)} / {formatMillion(market.sjc_gold.ring_sell, 2)} tr
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--text-muted)]">
                      <span>Nguồn: {market.sjc_gold.source}</span>
                      {market.sjc_gold.updated_at && <span>{market.sjc_gold.updated_at}</span>}
                    </div>
                  </div>
                ) : (
                  <p className="text-[12px] text-[var(--text-muted)]">SJC tạm thời chưa phản hồi.</p>
                )}
              </div>

              {/* Gold World */}
              <div className="space-y-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
                <h3 className="text-[12px] font-semibold text-[var(--text-primary)]">
                  Vàng Thế giới (XAU)
                </h3>
                {market.world_gold ? (
                  <div className="space-y-1.5 text-[12px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-secondary)]">Spot quốc tế</span>
                      <span className="num-tabular font-semibold text-[var(--text-primary)]">
                        ${market.world_gold.usd_oz.toLocaleString('en-US', { maximumFractionDigits: 2 })}/oz{' '}
                        {goldDelta && (
                          <span
                            className={
                              (market.world_gold.change_pct ?? 0) >= 0
                                ? 'text-[var(--sem-positive)]'
                                : 'text-[var(--sem-danger)]'
                            }
                          >
                            ({goldDelta})
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-secondary)]">Quy đổi VNĐ/lượng</span>
                      <span className="num-tabular font-medium text-[var(--text-primary)]">
                        {market.world_gold.vnd_per_luong
                          ? `~${formatMillion(market.world_gold.vnd_per_luong, 2)} tr`
                          : '—'}
                      </span>
                    </div>
                    {market.world_gold.spread_vs_sjc !== null && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-secondary)]">Chênh SJC vs TG</span>
                        <span className="num-tabular font-medium text-[var(--accent-text)]">
                          {market.world_gold.spread_vs_sjc >= 0 ? '+' : ''}
                          {formatMillion(market.world_gold.spread_vs_sjc, 2)} tr
                        </span>
                      </div>
                    )}
                    <div className="text-[10.5px] text-[var(--text-muted)]">
                      Nguồn: {market.world_gold.source}
                    </div>
                  </div>
                ) : (
                  <p className="text-[12px] text-[var(--text-muted)]">Chưa tải được giá XAU thế giới.</p>
                )}
              </div>

              {/* Silver */}
              <div className="space-y-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
                <h3 className="text-[12px] font-semibold text-[var(--text-primary)]">
                  Bạc (XAG · Việt Nam &amp; Thế giới)
                </h3>
                <div className="space-y-1.5 text-[12px]">
                  {market.vn_silver && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-secondary)]">{market.vn_silver.source}</span>
                      <span className="num-tabular font-semibold text-[var(--text-primary)]">
                        {formatVnd(market.vn_silver.buy)} / {formatVnd(market.vn_silver.sell)} đ
                      </span>
                    </div>
                  )}
                  {market.world_silver ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-secondary)]">Bạc TG (USD/oz)</span>
                        <span className="num-tabular font-semibold text-[var(--text-primary)]">
                          ${market.world_silver.usd_oz.toFixed(2)}/oz{' '}
                          {silverDelta && (
                            <span
                              className={
                                (market.world_silver.change_pct ?? 0) >= 0
                                  ? 'text-[var(--sem-positive)]'
                                  : 'text-[var(--sem-danger)]'
                              }
                            >
                              ({silverDelta})
                            </span>
                          )}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-secondary)]">Quy đổi VNĐ/lượng</span>
                        <span className="num-tabular font-medium text-[var(--text-primary)]">
                          {market.world_silver.vnd_per_luong
                            ? `~${formatVnd(market.world_silver.vnd_per_luong)} đ`
                            : '—'}
                        </span>
                      </div>
                    </>
                  ) : (
                    !market.vn_silver && (
                      <p className="text-[var(--text-muted)]">Chưa tải được giá bạc.</p>
                    )
                  )}
                </div>
              </div>

              {/* VCB FX (USD / EUR / JPY) */}
              <div className="space-y-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
                <h3 className="text-[12px] font-semibold text-[var(--sem-positive)]">
                  Tỷ giá Vietcombank (USD · EUR · JPY)
                </h3>
                {market.vcb_usd ? (
                  <div className="space-y-1.5 text-[12px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[var(--text-primary)]">USD</span>
                      <span className="num-tabular text-[var(--text-primary)]">
                        {formatVnd(market.vcb_usd.buy_cash)} /{' '}
                        <strong className="text-[var(--sem-positive)]">
                          {formatVnd(market.vcb_usd.sell)}
                        </strong>{' '}
                        đ
                      </span>
                    </div>
                    {market.vcb_eur && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-secondary)]">EUR</span>
                        <span className="num-tabular text-[var(--text-primary)]">
                          {formatVnd(market.vcb_eur.buy_cash)} / {formatVnd(market.vcb_eur.sell)} đ
                        </span>
                      </div>
                    )}
                    {market.vcb_jpy && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-secondary)]">JPY</span>
                        <span className="num-tabular text-[var(--text-primary)]">
                          {market.vcb_jpy.buy_cash !== null ? market.vcb_jpy.buy_cash.toFixed(2) : '—'} /{' '}
                          {market.vcb_jpy.sell !== null ? market.vcb_jpy.sell.toFixed(2) : '—'} đ
                        </span>
                      </div>
                    )}
                    {market.vcb_usd.updated_at && (
                      <div className="text-[10.5px] text-[var(--text-muted)]">
                        Nguồn VCB: {market.vcb_usd.updated_at}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-[12px] text-[var(--text-muted)]">Vietcombank tạm thời chưa phản hồi.</p>
                )}
              </div>

              {/* Crypto BTC */}
              {market.crypto_btc && (
                <div className="space-y-1.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 sm:col-span-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                    <span className="font-semibold text-[var(--accent-text)]">Bitcoin (BTC/USD)</span>
                    <span className="num-tabular font-semibold text-[var(--text-primary)]">
                      ${Math.round(market.crypto_btc.usd).toLocaleString('en-US')}{' '}
                      {formatSignedPct(market.crypto_btc.change_24h_pct) && (
                        <span
                          className={
                            (market.crypto_btc.change_24h_pct ?? 0) >= 0
                              ? 'text-[var(--sem-positive)]'
                              : 'text-[var(--sem-danger)]'
                          }
                        >
                          ({formatSignedPct(market.crypto_btc.change_24h_pct)} / 24h)
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="text-[10.5px] text-[var(--text-muted)]">
                    Nguồn: {market.crypto_btc.source}
                  </div>
                </div>
              )}

              {/* VN-Index */}
              {market.vn_index && (
                <div className="space-y-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
                  <h3 className="text-[12px] font-semibold text-[var(--text-primary)]">
                    Chứng khoán · VN-Index (HoSE)
                  </h3>
                  <div className="space-y-1.5 text-[12px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-secondary)]">Chỉ số</span>
                      <span className="num-tabular font-semibold text-[var(--text-primary)]">
                        {market.vn_index.value.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    {(market.vn_index.change !== null || market.vn_index.change_pct !== null) && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-secondary)]">Biến động</span>
                        <span
                          className={`num-tabular font-medium ${
                            (market.vn_index.change ?? market.vn_index.change_pct ?? 0) >= 0
                              ? 'text-[var(--sem-positive)]'
                              : 'text-[var(--sem-danger)]'
                          }`}
                        >
                          {market.vn_index.change !== null
                            ? `${market.vn_index.change >= 0 ? '+' : ''}${market.vn_index.change.toFixed(2)}`
                            : ''}{' '}
                          {formatSignedPct(market.vn_index.change_pct)
                            ? `(${formatSignedPct(market.vn_index.change_pct)})`
                            : ''}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--text-muted)]">
                      <span>Nguồn: {market.vn_index.source}</span>
                      {market.vn_index.updated_at && <span>{market.vn_index.updated_at}</span>}
                    </div>
                  </div>
                </div>
              )}

              {/* Vietnam Fuel Prices */}
              {market.vn_fuel && (
                <div className="space-y-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
                  <h3 className="text-[12px] font-semibold text-[var(--sem-warning)]">
                    Xăng dầu Việt Nam (VNĐ/lít)
                  </h3>
                  <div className="space-y-1.5 text-[12px]">
                    {market.vn_fuel.ron95_v1 && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-secondary)]">RON 95-III (V1 / V2)</span>
                        <span className="num-tabular font-semibold text-[var(--text-primary)]">
                          {formatVnd(market.vn_fuel.ron95_v1)}
                          {market.vn_fuel.ron95_v2 ? ` / ${formatVnd(market.vn_fuel.ron95_v2)}` : ''} đ
                        </span>
                      </div>
                    )}
                    {market.vn_fuel.e5_ron92_v1 && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-secondary)]">E5 RON 92-II</span>
                        <span className="num-tabular font-medium text-[var(--text-primary)]">
                          {formatVnd(market.vn_fuel.e5_ron92_v1)} đ
                        </span>
                      </div>
                    )}
                    {market.vn_fuel.do_v1 && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-secondary)]">Dầu DO 0,05S</span>
                        <span className="num-tabular font-medium text-[var(--text-primary)]">
                          {formatVnd(market.vn_fuel.do_v1)} đ
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--text-muted)]">
                      <span>Nguồn: {market.vn_fuel.source}</span>
                      {market.vn_fuel.updated_at && <span>{market.vn_fuel.updated_at}</span>}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
