// Leaflet maps: a pin picker (addresses, branches), a route map (trips) and in-app navigation (drivers).
import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Button } from "./kit";

export type LatLng = { lat: number; lng: number };

/** Fallback center: Bunguiao, Zamboanga City. */
export const DEFAULT_CENTER: LatLng = { lat: 7.1044, lng: 122.1951 };

const TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

const SAT_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const SAT_ATTR = "Imagery &copy; Esri";
const LABELS_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}";

const pinIcon = (cls: string, html = "") =>
  L.divIcon({ className: "", html: `<div class="map-pin ${cls}"><span>${html}</span></div>`, iconSize: [30, 40], iconAnchor: [15, 38] });

function useLeaflet(el: React.RefObject<HTMLDivElement | null>, center: LatLng, zoom: number) {
  const mapRef = useRef<L.Map | null>(null);
  useEffect(() => {
    if (!el.current || mapRef.current) return;
    const map = L.map(el.current, { zoomControl: true, scrollWheelZoom: false, attributionControl: true }).setView(
      [center.lat, center.lng],
      zoom,
    );
    const street = L.tileLayer(TILE_URL, { attribution: TILE_ATTR, maxZoom: 19 }).addTo(map);
    // Satellite view helps spot the exact roof / gate. Labels overlay keeps place names visible.
    const satellite = L.layerGroup([
      L.tileLayer(SAT_URL, { attribution: SAT_ATTR, maxZoom: 19, maxNativeZoom: 17 }),
      L.tileLayer(LABELS_URL, { maxZoom: 19, maxNativeZoom: 17, opacity: 0.9 }),
    ]);
    L.control.layers({ Street: street, Satellite: satellite }, undefined, { position: "topright" }).addTo(map);
    // Allow scroll-zoom only after the user interacts, so page scrolling isn't hijacked.
    map.on("focus click", () => map.scrollWheelZoom.enable());
    map.on("blur", () => map.scrollWheelZoom.disable());
    mapRef.current = map;
    // Container may size after mount (modals, tabs).
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return mapRef;
}

export function MapPicker({
  value,
  onChange,
  center,
  focus,
  branches = [],
  height = 280,
}: {
  value: LatLng | null;
  onChange: (v: LatLng) => void;
  center?: LatLng;
  /** Pan here (e.g. the barangay picked from the list) while no pin is placed yet. */
  focus?: LatLng | null;
  branches?: { lat: number; lng: number; name: string; radius_km?: number }[];
  height?: number;
}) {
  const el = useRef<HTMLDivElement>(null);
  const start = value ?? center ?? DEFAULT_CENTER;
  const map = useLeaflet(el, start, value ? 17 : 14);
  const marker = useRef<L.Marker | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState("");

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const click = (e: L.LeafletMouseEvent) => onChangeRef.current({ lat: round(e.latlng.lat), lng: round(e.latlng.lng) });
    m.on("click", click);
    return () => {
      m.off("click", click);
    };
  }, [map]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const layers = branches.flatMap((b) => {
      const ls: L.Layer[] = [L.marker([b.lat, b.lng], { icon: pinIcon("branch", "★"), title: b.name }).bindTooltip(b.name)];
      if (b.radius_km) {
        ls.push(L.circle([b.lat, b.lng], { radius: b.radius_km * 1000, color: "#0786ad", weight: 1, fillOpacity: 0.06 }));
      }
      return ls;
    });
    layers.forEach((l) => l.addTo(m));
    return () => layers.forEach((l) => l.remove());
  }, [map, branches]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!value) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    if (!marker.current) {
      marker.current = L.marker([value.lat, value.lng], { draggable: true, icon: pinIcon("home") }).addTo(m);
      marker.current.on("dragend", () => {
        const p = marker.current!.getLatLng();
        onChangeRef.current({ lat: round(p.lat), lng: round(p.lng) });
      });
    } else {
      marker.current.setLatLng([value.lat, value.lng]);
    }
  }, [map, value]);

  useEffect(() => {
    if (focus && !value) map.current?.setView([focus.lat, focus.lng], 16);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, focus]);

  const locate = () => {
    if (!navigator.geolocation) {
      setGeoError("Location is not available on this device.");
      return;
    }
    setLocating(true);
    setGeoError("");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const v = { lat: round(pos.coords.latitude), lng: round(pos.coords.longitude) };
        onChangeRef.current(v);
        map.current?.setView([v.lat, v.lng], 18);
      },
      (err) => {
        setLocating(false);
        setGeoError(
          err.code === err.PERMISSION_DENIED
            ? "Location permission was denied. Tap the map to place the pin instead."
            : "Couldn't get your location. Tap the map to place the pin instead.",
        );
      },
      { enableHighAccuracy: true, timeout: 12000 },
    );
  };

  return (
    <div className="map-picker">
      <div ref={el} className="map" style={{ height }} />
      <div className="map-picker-bar">
        <span>{value ? "Drag the pin to your exact gate or door." : "Tap the map to drop a pin."}</span>
        <Button variant="secondary" size="sm" icon="location" busy={locating} onClick={locate}>
          Use my location
        </Button>
      </div>
      {geoError && <span className="field-error">{geoError}</span>}
    </div>
  );
}

const round = (n: number) => Math.round(n * 1e7) / 1e7;

export function RouteMap({
  origin,
  stops,
  height = 300,
}: {
  origin: LatLng & { name: string };
  stops: { lat: number | null; lng: number | null; label: string; title: string; tone?: "done" | "failed" | "collect" | "deliver" }[];
  height?: number;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useLeaflet(el, origin, 14);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const pts: L.LatLngExpression[] = [[origin.lat, origin.lng]];
    const layers: L.Layer[] = [L.marker([origin.lat, origin.lng], { icon: pinIcon("branch", "★") }).bindTooltip(origin.name)];
    for (const s of stops) {
      if (s.lat === null || s.lng === null) continue;
      pts.push([s.lat, s.lng]);
      layers.push(L.marker([s.lat, s.lng], { icon: pinIcon(`stop ${s.tone ?? ""}`, s.label) }).bindTooltip(s.title));
    }
    if (pts.length > 1) {
      layers.push(L.polyline(pts, { color: "#0786ad", weight: 3, opacity: 0.7, dashArray: "6 6" }));
      m.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 16 });
    } else {
      m.setView([origin.lat, origin.lng], 14);
    }
    layers.forEach((l) => l.addTo(m));
    return () => layers.forEach((l) => l.remove());
  }, [map, origin.lat, origin.lng, origin.name, stops]);

  return <div ref={el} className="map" style={{ height }} />;
}


// ------------------------------------------------------------------ in-app navigation (drivers)

type Route = { coords: L.LatLngTuple[]; km: number; minutes: number } | null;

/** Road route from OpenStreetMap's free OSRM service; null if it can't be reached. */
async function fetchRoute(from: LatLng, to: LatLng): Promise<Route> {
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`;
    const r = await fetch(url);
    const d = await r.json();
    const route = d?.routes?.[0];
    if (!route) return null;
    return {
      coords: (route.geometry.coordinates as [number, number][]).map(([lng, lat]) => [lat, lng] as L.LatLngTuple),
      km: route.distance / 1000,
      minutes: Math.max(1, Math.round(route.duration / 60)),
    };
  } catch {
    return null;
  }
}

const meDot = L.divIcon({ className: "", html: `<div class="me-dot"></div>`, iconSize: [22, 22], iconAnchor: [11, 11] });

/**
 * Full navigation view: the customer's exact pin, the driver's live position (GPS) and the
 * road route between them. Everything stays inside Leaflet / OpenStreetMap.
 */
export function NavigateMap({ dest, label, height = "100%" }: { dest: LatLng; label: string; height?: number | string }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useLeaflet(el, dest, 18);
  const me = useRef<{ marker: L.Marker; circle: L.Circle } | null>(null);
  const routeLine = useRef<L.Polyline | null>(null);
  const routeFrom = useRef<LatLng | null>(null);
  const fitted = useRef(false);
  const [pos, setPos] = useState<LatLng | null>(null);
  const [route, setRoute] = useState<Route>(null);
  const [gps, setGps] = useState<"waiting" | "ok" | "denied" | "unavailable">("waiting");

  // Destination pin with the customer's name always visible.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const marker = L.marker([dest.lat, dest.lng], { icon: pinIcon("home") })
      .addTo(m)
      .bindTooltip(label, { permanent: true, direction: "top", offset: [0, -38], className: "map-name-tag" });
    return () => {
      marker.remove();
    };
  }, [map, dest.lat, dest.lng, label]);

  // Live GPS position of the driver.
  useEffect(() => {
    if (!navigator.geolocation) {
      setGps("unavailable");
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (p) => {
        setGps("ok");
        setPos({ lat: p.coords.latitude, lng: p.coords.longitude });
        const m = map.current;
        if (!m) return;
        const ll: L.LatLngTuple = [p.coords.latitude, p.coords.longitude];
        if (!me.current) {
          me.current = {
            marker: L.marker(ll, { icon: meDot, zIndexOffset: 1000 }).addTo(m),
            circle: L.circle(ll, { radius: p.coords.accuracy, color: "#1a73e8", weight: 1, fillOpacity: 0.08 }).addTo(m),
          };
        } else {
          me.current.marker.setLatLng(ll);
          me.current.circle.setLatLng(ll).setRadius(p.coords.accuracy);
        }
      },
      (err) => setGps(err.code === err.PERMISSION_DENIED ? "denied" : "unavailable"),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
    return () => {
      navigator.geolocation.clearWatch(id);
      me.current?.marker.remove();
      me.current?.circle.remove();
      me.current = null;
    };
  }, [map]);

  // Road route: fetched on the first GPS fix and again after moving about 150 m.
  useEffect(() => {
    if (!pos) return;
    const last = routeFrom.current;
    if (last && L.latLng(last.lat, last.lng).distanceTo([pos.lat, pos.lng]) < 150) return;
    routeFrom.current = pos;
    let live = true;
    void fetchRoute(pos, dest).then((r) => {
      const m = map.current;
      if (!live || !m) return;
      routeLine.current?.remove();
      const coords: L.LatLngTuple[] = r?.coords ?? [[pos.lat, pos.lng], [dest.lat, dest.lng]];
      routeLine.current = L.polyline(
        coords,
        r ? { color: "#1a73e8", weight: 6, opacity: 0.85 } : { color: "#1a73e8", weight: 3, dashArray: "6 8" },
      ).addTo(m);
      setRoute(r);
      if (!fitted.current) {
        fitted.current = true;
        m.fitBounds(L.latLngBounds([[pos.lat, pos.lng], [dest.lat, dest.lng]]), { padding: [60, 60], maxZoom: 18 });
      }
    });
    return () => {
      live = false;
    };
  }, [pos, dest, map]);

  useEffect(() => () => void routeLine.current?.remove(), []);

  const straightKm = pos ? L.latLng(pos.lat, pos.lng).distanceTo([dest.lat, dest.lng]) / 1000 : null;
  const arrived = straightKm !== null && straightKm < 0.05;
  const fmtKm = (km: number) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`);

  return (
    <div className="nav-wrap" style={{ height }}>
      <div ref={el} className="map nav-map" />
      <div className="nav-panel">
        <div className="nav-stats">
          {arrived ? (
            <strong className="text-ok">You're at the pin 📍</strong>
          ) : route ? (
            <>
              <strong>{route.minutes} min</strong>
              <span>{fmtKm(route.km)} by road</span>
            </>
          ) : straightKm !== null ? (
            <>
              <strong>{fmtKm(straightKm)}</strong>
              <span>straight-line distance</span>
            </>
          ) : (
            <span className="muted">
              {gps === "denied"
                ? "Location is blocked. Allow location for this site to see yourself on the map."
                : gps === "unavailable"
                  ? "Your location isn't available here. The customer's exact pin is shown."
                  : "Finding your location…"}
            </span>
          )}
        </div>
        <div className="nav-buttons">
          <Button size="sm" variant="secondary" icon="home" onClick={() => map.current?.setView([dest.lat, dest.lng], 19)}>House</Button>
          <Button size="sm" variant="secondary" icon="location" disabled={!pos} onClick={() => pos && map.current?.setView([pos.lat, pos.lng], 18)}>Me</Button>
          <Button
            size="sm"
            variant="secondary"
            icon="map"
            disabled={!pos}
            onClick={() => pos && map.current?.fitBounds(L.latLngBounds([[pos.lat, pos.lng], [dest.lat, dest.lng]]), { padding: [60, 60], maxZoom: 18 })}
          >
            Both
          </Button>
        </div>
      </div>
    </div>
  );
}
