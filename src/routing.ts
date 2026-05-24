// Fetch road-following route geometry from the public OSRM demo server.
// Returns per-leg coordinates (one array per segment between consecutive waypoints),
// so the caller can split into "done" vs "future" portions by event index.
//
// OSRM API: https://router.project-osrm.org/route/v1/driving/{lng,lat;...}?overview=full&geometries=geojson&steps=true
// Note: demo server is fair-use only; for production use a self-hosted instance or a paid provider.

export type LatLng = [number, number] // [lat, lng] — matches the rest of the app

interface OsrmStep {
  geometry: { coordinates: [number, number][] } // [lng, lat]
}

interface OsrmLeg {
  steps: OsrmStep[]
}

interface OsrmRoute {
  legs: OsrmLeg[]
}

interface OsrmResponse {
  code: string
  message?: string
  routes?: OsrmRoute[]
}

export async function fetchRoadRoute(waypoints: LatLng[]): Promise<LatLng[][]> {
  if (waypoints.length < 2) return []

  const path = waypoints.map(([lat, lng]) => `${lng},${lat}`).join(';')
  const url = `https://router.project-osrm.org/route/v1/driving/${path}?overview=full&geometries=geojson&steps=true`

  const res = await fetch(url)
  if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`)
  const data = (await res.json()) as OsrmResponse
  if (data.code !== 'Ok' || !data.routes?.[0]) {
    throw new Error(data.message ?? 'OSRM routing failed')
  }

  return data.routes[0].legs.map((leg) => {
    const coords: LatLng[] = []
    for (const step of leg.steps) {
      for (const [lng, lat] of step.geometry.coordinates) {
        coords.push([lat, lng])
      }
    }
    return coords
  })
}
