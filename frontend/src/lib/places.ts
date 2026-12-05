// Philippine places for the address form.
// - Lists: PSGC (official Philippine Standard Geographic Code) via psgc.gitlab.io
// - Pin -> place names: OpenStreetMap Nominatim reverse geocoding
// Both are free, keyless and allow browser requests. Results are cached for the session.

const PSGC = "https://psgc.gitlab.io/api";
const NOMINATIM = "https://nominatim.openstreetmap.org";

export interface Place {
  code: string;
  name: string;
}
export interface City extends Place {
  province: string; // province code ("" if none)
}

/** NCR has no province; group its cities under a "Metro Manila" pseudo-province. */
const METRO_MANILA: Place = { code: "NCR", name: "Metro Manila" };
/** Independent cities whose PSGC record has no province: file them under the province they sit in. */
const INDEPENDENT_CITY_PROVINCE: Record<string, string> = {
  "099701000": "150700000", // City of Isabela -> Basilan
  "129804000": "153800000", // City of Cotabato -> Maguindanao
};

const cache = new Map<string, Promise<unknown>>();
function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  if (!cache.has(key)) {
    const p = load().catch((e) => {
      cache.delete(key); // allow a retry next time
      throw e;
    });
    cache.set(key, p);
  }
  return cache.get(key) as Promise<T>;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`Place lookup failed (${res.status})`);
  return res.json() as Promise<T>;
}

const byName = (a: Place, b: Place) => a.name.localeCompare(b.name);

export const loadProvinces = () =>
  cached("provinces", async () => {
    const rows = await getJson<{ code: string; name: string }[]>(`${PSGC}/provinces/`);
    return [...rows.map((r) => ({ code: r.code, name: r.name })), METRO_MANILA].sort(byName);
  });

export const loadCities = () =>
  cached("cities", async () => {
    const rows = await getJson<{ code: string; name: string; provinceCode: string | false; regionCode: string }[]>(
      `${PSGC}/cities-municipalities/`,
    );
    return rows
      .map<City>((r) => ({
        code: r.code,
        name: r.name,
        province: r.provinceCode || INDEPENDENT_CITY_PROVINCE[r.code] || (r.regionCode === "130000000" ? "NCR" : ""),
      }))
      .sort(byName);
  });

export const loadBarangays = (cityCode: string) =>
  cached(`brgy:${cityCode}`, async () => {
    const rows = await getJson<{ code: string; name: string }[]>(`${PSGC}/cities-municipalities/${cityCode}/barangays/`);
    return rows.map((r) => ({ code: r.code, name: r.name })).sort(byName);
  });

/** Loose name key: "City of Zamboanga", "Zamboanga City" and "zamboanga" all become "zamboanga". */
export function placeKey(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .replace(/\bsta\.?\s/g, "santa ")
    .replace(/\bsto\.?\s/g, "santo ")
    .replace(/\b(city of|city|municipality of|province of|province|barangay|brgy\.?|poblacion)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export const findByName = <T extends Place>(list: T[], name: string | undefined | null): T | undefined => {
  if (!name) return undefined;
  const k = placeKey(name);
  return k ? list.find((p) => placeKey(p.name) === k) : undefined;
};

export interface ReverseResult {
  province?: Place;
  city?: City;
  barangay?: Place;
  street?: string;
}

/** Pin -> province / city / barangay from the PSGC lists (best match; any part may be missing). */
export async function reverseLookup(lat: number, lng: number): Promise<ReverseResult> {
  const r = await getJson<{ address?: Record<string, string> }>(
    `${NOMINATIM}/reverse?format=jsonv2&addressdetails=1&zoom=18&accept-language=en&lat=${lat}&lon=${lng}`,
  );
  const a = r.address ?? {};
  if (a.country_code && a.country_code !== "ph") return {};

  const [provinces, cities] = await Promise.all([loadProvinces(), loadCities()]);
  const province = findByName(provinces, a.province ?? a.state ?? a.county);

  const cityName = a.city ?? a.town ?? a.municipality ?? a.village;
  const k = cityName ? placeKey(cityName) : "";
  const matches = k ? cities.filter((c) => placeKey(c.name) === k) : [];
  const city = matches.find((c) => province && c.province === province.code) ?? matches[0];

  let barangay: Place | undefined;
  if (city) {
    const brgys = await loadBarangays(city.code);
    for (const key of ["suburb", "quarter", "village", "neighbourhood", "hamlet", "city_district"]) {
      barangay = findByName(brgys, a[key]);
      if (barangay) break;
    }
  }

  const street = [a.house_number, a.road].filter(Boolean).join(" ") || undefined;
  return {
    province: city ? provinces.find((p) => p.code === city.province) ?? province : province,
    city,
    barangay,
    street,
  };
}

/** Place names -> map center, for moving the map when the customer picks from the lists first. */
export async function forwardLookup(query: string): Promise<{ lat: number; lng: number } | null> {
  const rows = await getJson<{ lat: string; lon: string }[]>(
    `${NOMINATIM}/search?format=jsonv2&limit=1&countrycodes=ph&q=${encodeURIComponent(query)}`,
  );
  return rows[0] ? { lat: Number(rows[0].lat), lng: Number(rows[0].lon) } : null;
}
