import { getCachedMarketSnapshot } from './_lib/market.js';
import { fetchWeatherSnapshot } from './_lib/weather.js';

function json(body: unknown, status: number, cacheControl: string): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
    },
  });
}

function safeDecode(raw: string | null): string | undefined {
  if (!raw) return undefined;
  try {
    return decodeURIComponent(raw).trim() || undefined;
  } catch {
    return raw.trim() || undefined;
  }
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const type = (url.searchParams.get('type') || '').trim().toLowerCase();
  const force = url.searchParams.get('refresh') === '1';

  if (type === 'market') {
    try {
      const data = await getCachedMarketSnapshot({ force });
      return json(
        data,
        200,
        force ? 'no-store' : 'public, s-maxage=600, stale-while-revalidate=900',
      );
    } catch (err) {
      return json(
        { error: err instanceof Error ? err.message : 'Không tải được dữ liệu thị trường.' },
        502,
        'no-store',
      );
    }
  }

  if (type === 'weather') {
    try {
      const rawLat = url.searchParams.get('lat');
      const rawLon = url.searchParams.get('lon');
      const qCity = url.searchParams.get('city')?.trim() || undefined;

      let lat = rawLat !== null ? Number(rawLat) : undefined;
      let lon = rawLon !== null ? Number(rawLon) : undefined;
      let city = qCity;
      let country: string | null = null;
      let locationSource: 'gps' | 'ip' | 'vercel_geo' | 'default' | undefined;

      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        locationSource = 'gps';
      } else {
        lat = undefined;
        lon = undefined;
        const vLat = request.headers.get('x-vercel-ip-latitude');
        const vLon = request.headers.get('x-vercel-ip-longitude');
        const parsedVLat = vLat ? Number(vLat) : NaN;
        const parsedVLon = vLon ? Number(vLon) : NaN;
        if (Number.isFinite(parsedVLat) && Number.isFinite(parsedVLon)) {
          lat = parsedVLat;
          lon = parsedVLon;
          city = safeDecode(request.headers.get('x-vercel-ip-city'));
          country = safeDecode(request.headers.get('x-vercel-ip-country')) ?? null;
          locationSource = 'vercel_geo';
        }
      }

      const forwarded = request.headers.get('x-forwarded-for');
      const clientIp = forwarded ? forwarded.split(',')[0]?.trim() : undefined;

      const data = await fetchWeatherSnapshot({
        lat,
        lon,
        city,
        country,
        clientIp,
        locationSource,
        force,
      });
      return json(data, 200, force ? 'no-store' : 'private, max-age=300');
    } catch (err) {
      return json(
        { error: err instanceof Error ? err.message : 'Không tải được dữ liệu thời tiết.' },
        502,
        'no-store',
      );
    }
  }

  return json({ error: 'Invalid type parameter (expected market or weather)' }, 400, 'no-store');
}
