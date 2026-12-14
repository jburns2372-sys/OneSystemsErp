export interface GeoIPData {
  ipAddress: string;
  country: string | null;
  city: string | null;
  region: string | null;
  latitude: number | null;
  longitude: number | null;
  isp: string | null;
  asn: string | null;
  organization: string | null;
  locationSource: 'EDGE_HEADERS' | 'PRIVATE_NETWORK' | 'UNAVAILABLE';
}

export interface LegitimateGeoHeaders {
  readonly country?: string | null;
  readonly city?: string | null;
  readonly region?: string | null;
  readonly latitude?: string | number | null;
  readonly longitude?: string | number | null;
}

function parseFiniteCoord(value: string | number | null | undefined, min: number, max: number): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(num) || num < min || num > max) return null;
  return num;
}

function decodeHeaderText(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    return decodeURIComponent(trimmed);
  } catch {
    return trimmed;
  }
}

/**
 * Honest GeoIP enrichment:
 * - Identifies loopback and RFC-1918 private networks without inventing coordinates.
 * - Uses ONLY legitimately derived edge/proxy geolocation headers (e.g. Vercel x-vercel-ip-* headers) when supplied.
 * - NEVER fabricates attack locations or random geographic coordinates.
 */
export async function enrichIpAddress(
  ip: string | undefined | null,
  edgeHeaders?: LegitimateGeoHeaders | null
): Promise<GeoIPData> {
  const cleanIp = (ip || '').split(',')[0]?.trim() || 'unknown';
  const fallback: GeoIPData = {
    ipAddress: cleanIp,
    country: null,
    city: null,
    region: null,
    latitude: null,
    longitude: null,
    isp: null,
    asn: null,
    organization: null,
    locationSource: 'UNAVAILABLE',
  };

  if (!cleanIp || cleanIp === 'unknown') return fallback;

  if (cleanIp === '::1' || cleanIp === '127.0.0.1' || cleanIp === 'localhost') {
    return {
      ...fallback,
      country: 'Localhost',
      city: 'Loopback',
      organization: 'Local Network',
      locationSource: 'PRIVATE_NETWORK',
    };
  }

  if (
    cleanIp.startsWith('192.168.') ||
    cleanIp.startsWith('10.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(cleanIp) ||
    cleanIp.startsWith('fc') ||
    cleanIp.startsWith('fd')
  ) {
    return {
      ...fallback,
      country: 'Internal',
      city: 'Private Network',
      organization: 'Intranet',
      locationSource: 'PRIVATE_NETWORK',
    };
  }

  if (edgeHeaders) {
    const lat = parseFiniteCoord(edgeHeaders.latitude, -90, 90);
    const lng = parseFiniteCoord(edgeHeaders.longitude, -180, 180);
    const country = decodeHeaderText(edgeHeaders.country);
    const city = decodeHeaderText(edgeHeaders.city);
    const region = decodeHeaderText(edgeHeaders.region);

    if (country || city || (lat !== null && lng !== null)) {
      return {
        ...fallback,
        country,
        city,
        region,
        latitude: lat !== null && lng !== null ? lat : null,
        longitude: lat !== null && lng !== null ? lng : null,
        locationSource: 'EDGE_HEADERS',
      };
    }
  }

  return fallback;
}
