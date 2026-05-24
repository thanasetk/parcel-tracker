import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MapContainer, TileLayer, Marker, Polyline, Popup, Circle, useMap } from 'react-leaflet'
import { divIcon, type LatLngBoundsExpression } from 'leaflet'
import { MODES, STATIONS } from './data'
import { fetchRoadRoute, type LatLng } from './routing'
import type {
  ModeDefinition,
  PoliceStation,
  StatusTone,
  TrackedItem,
  PatrolPopupData,
  IncidentPopupData,
  EMPopupData,
} from './types'
import './App.css'

const routeCache = new Map<string, LatLng[]>()
// Cache the 10 possible icon combos (5 tones × selected/unselected)
const iconCache = new Map<string, ReturnType<typeof divIcon>>()
const stationIconCache = new Map<boolean, ReturnType<typeof divIcon>>()

function stationMarkerIcon(isActive: boolean) {
  if (!stationIconCache.has(isActive)) {
    stationIconCache.set(
      isActive,
      divIcon({
        className: '',
        html: `<div class="station-marker${isActive ? ' active' : ''}">🏢</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      }),
    )
  }
  return stationIconCache.get(isActive)!
}

const TONE_COLOR: Record<StatusTone, string> = {
  ok: '#22c55e',
  info: '#38bdf8',
  warn: '#f59e0b',
  danger: '#ef4444',
  muted: '#94a3b8',
}

const HEATMAP_ZOOM = 11 // zoom < this shows heatmap instead of individual markers

const TONE_HEAT_WEIGHT: Record<StatusTone, number> = {
  danger: 1.0,
  warn: 0.75,
  ok: 0.5,
  info: 0.5,
  muted: 0.3,
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString('th-TH', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function markerIcon(tone: StatusTone, isSelected: boolean) {
  const key = `${tone}:${isSelected}`
  if (!iconCache.has(key)) {
    const color = TONE_COLOR[tone]
    const cls = isSelected ? 'item-marker selected' : 'item-marker'
    iconCache.set(
      key,
      divIcon({
        className: '',
        html: `<div class="${cls}" style="--marker-color:${color}"></div>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      }),
    )
  }
  return iconCache.get(key)!
}

function FitToBounds({ bounds }: { bounds: LatLngBoundsExpression | null }) {
  const map = useMap()
  useEffect(() => {
    if (!bounds) return
    map.invalidateSize()
    const isDesktop = window.matchMedia('(min-width: 768px)').matches
    map.fitBounds(bounds, {
      paddingTopLeft: [20, 20],
      paddingBottomRight: isDesktop ? [440, 20] : [20, 120],
      maxZoom: 14,
    })
  }, [map, bounds])
  return null
}

function ZoomWatcher({ onZoom }: { onZoom: (z: number) => void }) {
  const map = useMap()
  useEffect(() => {
    const handler = () => onZoom(map.getZoom())
    onZoom(map.getZoom())
    map.on('zoomend', handler)
    return () => {
      map.off('zoomend', handler)
    }
  }, [map, onZoom])
  return null
}

function HeatmapLayer({ items }: { items: TrackedItem[] }) {
  return (
    <>
      {items.map((item) => (
        <Circle
          key={`heat-${item.id}`}
          center={item.currentPosition}
          radius={4000}
          pathOptions={{
            color: 'transparent',
            fillColor: TONE_COLOR[item.status.tone],
            fillOpacity: TONE_HEAT_WEIGHT[item.status.tone] * 0.45,
            weight: 0,
          }}
        />
      ))}
    </>
  )
}

// ─── Map popup card components ─────────────────────────────────

function StatusBadgeInline({ status }: { status: TrackedItem['status'] }) {
  return <span className={`status-badge tone-${status.tone}`}>{status.text}</span>
}

function PatrolPopupCard({
  item,
  data,
  station,
}: {
  item: TrackedItem
  data: PatrolPopupData
  station?: PoliceStation
}) {
  const [camTarget, setCamTarget] = useState<CameraTarget | null>(null)

  function openCam(streamType: CameraTarget['streamType'], p?: { name: string; badgeId: string }) {
    setCamTarget({
      streamType,
      officerName: p?.name ?? '',
      badgeId: p?.badgeId ?? '',
      unitId: item.id,
      position: item.currentPosition,
    })
  }

  return (
    <>
      <div className="mp">
        <div className="mp-header">
          <span className="mp-title">🚓 {item.label}</span>
          <StatusBadgeInline status={item.status} />
        </div>

        {station && (
          <div className="mp-sub mp-station-row">
            🏢 <strong>{station.name}</strong> · {station.district}
          </div>
        )}
        {item.respondingTo && (
          <div className="mp-responding-badge">🚨 กำลังเดินทางไปที่เกิดเหตุ</div>
        )}

        {/* Vehicle row — dashcam button if available */}
        <div className="mp-sub mp-vehicle-row">
          <span>
            {data.vehicleType}
            {data.licensePlate !== '-' && (
              <>
                {' '}· <strong>{data.licensePlate}</strong>
              </>
            )}
          </span>
          {data.dashcamLive ? (
            <button
              className="cam-stream-btn live"
              onClick={() => openCam('dashcam')}
              title="ดูกล้องหน้ารถสด"
            >
              📷 กล้องหน้ารถ <span className="cam-live-pip">LIVE</span>
            </button>
          ) : (
            <span className="cam-offline-tag">📷 ออฟไลน์</span>
          )}
        </div>

        {/* Personnel — each row has bodycam button */}
        <div className="mp-section-label">👮 เจ้าหน้าที่</div>
        {data.personnel.map((p) => (
          <div key={p.badgeId} className="mp-row mp-officer-row">
            <span className="mp-name">{p.name}</span>
            <span className="mp-chip">{p.badgeId}</span>
            {p.bodycamLive ? (
              <button
                className="cam-stream-btn live"
                onClick={() => openCam('bodycam', p)}
                title="ดูกล้องติดตัวสด"
              >
                🎥 <span className="cam-live-pip">LIVE</span>
              </button>
            ) : (
              <span className="cam-offline-tag" title="กล้องปิดอยู่">🎥 –</span>
            )}
          </div>
        ))}

        <div className="mp-section-label">🛠 อุปกรณ์ที่เบิก</div>
        <div className="mp-tags">
          {data.equipment.map((eq) => (
            <span key={eq} className="mp-tag">
              {eq}
            </span>
          ))}
        </div>
      </div>

      {camTarget && (
        <CameraModal target={camTarget} onClose={() => setCamTarget(null)} />
      )}
    </>
  )
}

function IncidentPopupCard({ item, data }: { item: TrackedItem; data: IncidentPopupData }) {
  return (
    <div className="mp">
      <div className="mp-header">
        <span className="mp-title">🚨 {item.label}</span>
        <StatusBadgeInline status={item.status} />
      </div>
      <div className="mp-sub">
        {item.district} · ความรุนแรง:{' '}
        <strong
          style={{
            color:
              data.urgency === 'สูง'
                ? '#ef4444'
                : data.urgency === 'กลาง'
                  ? '#f59e0b'
                  : '#22c55e',
          }}
        >
          {data.urgency}
        </strong>
      </div>

      {(data.reporterName || data.reporterPhone) && (
        <>
          <div className="mp-section-label">📞 ผู้แจ้งเหตุ</div>
          {data.reporterName && (
            <div className="mp-row">
              <span className="mp-name">{data.reporterName}</span>
            </div>
          )}
          {data.reporterPhone && (
            <div className="mp-row">
              <span className="mp-key">📱</span>
              <a href={`tel:${data.reporterPhone}`} className="mp-phone">
                {data.reporterPhone}
              </a>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function EMPopupCard({ item, data }: { item: TrackedItem; data: EMPopupData }) {
  const pct = Math.min(100, Math.round((data.currentDistance / data.confinementRadius) * 100))
  const barColor = pct >= 90 ? '#ef4444' : pct >= 70 ? '#f59e0b' : '#22c55e'

  return (
    <div className="mp">
      <div className="mp-header">
        <span className="mp-title">🪪 {item.label}</span>
        <StatusBadgeInline status={item.status} />
      </div>
      <div className="mp-sub">{item.subtitle}</div>

      <div className="mp-section-label">⭕ รัศมีอนุญาต {data.confinementRadius} ม.</div>
      <div className="mp-radius-bar">
        <div className="mp-radius-fill" style={{ width: `${pct}%`, background: barColor }} />
      </div>
      <div className="mp-radius-lbl">
        <span>ห่างจากจุดอ้างอิง {data.currentDistance} ม.</span>
        <span className="mp-pct" style={{ color: barColor }}>
          {pct}%
        </span>
      </div>

      <div className="mp-section-label">🏠 ที่อยู่อ้างอิง</div>
      <div className="mp-row">{data.homeAddress}</div>

      <div className="mp-section-label">ข้อมูลคดี</div>
      <div className="mp-row">
        <span className="mp-key">หมายศาล</span>
        <span>{data.courtOrder}</span>
      </div>
      <div className="mp-row">
        <span className="mp-key">ผู้ควบคุม</span>
        <span>{data.caseOfficer}</span>
      </div>
      <div className="mp-row">
        <span className="mp-key">หมดอายุ</span>
        <span>{data.expiryDate}</span>
      </div>
    </div>
  )
}

// ─── Camera live-view modal ────────────────────────────────────

interface CameraTarget {
  streamType: 'bodycam' | 'dashcam'
  officerName: string
  badgeId: string
  unitId: string
  position: LatLng
}

function CameraModal({ target, onClose }: { target: CameraTarget; onClose: () => void }) {
  const [now, setNow] = useState(() => new Date())
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    intervalRef.current = setInterval(() => setNow(new Date()), 1000)
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current)
    }
  }, [])

  // Close on Escape
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const timeStr = now.toLocaleString('th-TH', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })

  const isDash = target.streamType === 'dashcam'
  const sourceLabel = isDash ? '📷 กล้องหน้ารถ' : '🎥 กล้องติดตัว'
  const sourceDetail = isDash
    ? `ยานพาหนะ ${target.unitId}`
    : `${target.officerName} · ${target.badgeId}`

  return createPortal(
    <div className="cam-overlay" onMouseDown={onClose}>
      <div className="cam-modal" onMouseDown={(e) => e.stopPropagation()}>
        {/* ── Header ── */}
        <div className="cam-header">
          <span className="cam-live-dot" />
          <span className="cam-live-label">LIVE</span>
          <span className="cam-source-type">{sourceLabel}</span>
          <span className="cam-source-detail">{sourceDetail}</span>
          <span style={{ flex: 1 }} />
          <span className="cam-unit-chip">{target.unitId}</span>
          <button className="cam-close" onClick={onClose} aria-label="ปิด">
            ✕
          </button>
        </div>

        {/* ── Feed area ── */}
        <div className="cam-feed-area">
          {/* Background mock scene */}
          <div className="cam-scene" />
          {/* Subtle grid overlay */}
          <div className="cam-grid" />
          {/* Moving scan line */}
          <div className="cam-scan-line" />

          {/* Top-left HUD */}
          <div className="cam-hud cam-hud-tl">
            <div>{target.unitId}</div>
            {!isDash && <div>ID: {target.badgeId}</div>}
            <div className="cam-rec-dot">● REC</div>
          </div>

          {/* Top-right HUD */}
          <div className="cam-hud cam-hud-tr">
            <div className="cam-time-display">{timeStr}</div>
          </div>

          {/* Bottom-left HUD */}
          <div className="cam-hud cam-hud-bl">
            <div>
              GPS {target.position[0].toFixed(4)}°N {target.position[1].toFixed(4)}°E
            </div>
          </div>

          {/* Bottom-right HUD */}
          <div className="cam-hud cam-hud-br">
            <div className="cam-status-row">
              <span>BAT</span>
              <div className="cam-bar">
                <div className="cam-bar-fill" style={{ width: '78%', background: '#22c55e' }} />
              </div>
              <span>78%</span>
            </div>
            <div className="cam-status-row">
              <span>SIG</span>
              <div className="cam-bar">
                <div className="cam-bar-fill" style={{ width: '91%', background: '#38bdf8' }} />
              </div>
              <span>4G</span>
            </div>
          </div>

          {/* Centre placeholder — in production replace with <video> HLS/WebRTC */}
          <div className="cam-no-signal">
            <div className="cam-signal-icon">📡</div>
            <div className="cam-signal-text">กำลังรับสัญญาณ...</div>
            <div className="cam-signal-note">
              ระบบสาธิต — เชื่อมต่อ WebRTC / HLS จริงในการใช้งานจริง
            </div>
          </div>
        </div>

        {/* ── Footer ── */}
        <div className="cam-footer">
          <span>🔒 การเข้าถึงถูกบันทึกในระบบ</span>
          <span className="cam-footer-sep">·</span>
          <span>รองรับ GoPro · Axon Body · Motorola Si500 · RTSP/HLS</span>
          <span className="cam-footer-sep">·</span>
          <span>กด ESC เพื่อปิด</span>
        </div>
      </div>
    </div>,
    document.body,
  )
}

// ─── Map popup content components ─────────────────────────────

function MapPopupContent({ item }: { item: TrackedItem }) {
  const pd = item.popupData
  if (!pd) {
    return (
      <div className="mp">
        <div className="mp-header">
          <span className="mp-title">{item.label}</span>
          <StatusBadgeInline status={item.status} />
        </div>
        <div className="mp-sub">{item.district}</div>
      </div>
    )
  }
  if (pd.type === 'patrol') {
    const station = item.stationId ? STATIONS.find((s) => s.id === item.stationId) : undefined
    return <PatrolPopupCard item={item} data={pd} station={station} />
  }
  if (pd.type === 'incident') return <IncidentPopupCard item={item} data={pd} />
  if (pd.type === 'em') return <EMPopupCard item={item} data={pd} />
  return null
}

// ─── Map view ──────────────────────────────────────────────────

function MapView({
  mode,
  selectedId,
  onSelect,
}: {
  mode: ModeDefinition
  selectedId: string
  onSelect: (id: string) => void
}) {
  const selected = mode.items.find((i) => i.id === selectedId) ?? mode.items[0]
  const [routedPath, setRoutedPath] = useState<LatLng[] | null>(null)
  const [routeError, setRouteError] = useState<string | null>(null)
  const [zoom, setZoom] = useState(11)
  const [stationPath, setStationPath] = useState<LatLng[] | null>(null)
  const [incidentPath, setIncidentPath] = useState<LatLng[] | null>(null)

  useEffect(() => {
    if (!selected?.path || !selected?.routedPath) {
      setRoutedPath(null)
      setRouteError(null)
      return
    }
    const key = `${mode.id}:${selected.id}`
    if (routeCache.has(key)) {
      setRoutedPath(routeCache.get(key)!)
      setRouteError(null)
      return
    }
    let cancelled = false
    setRoutedPath(null)
    setRouteError(null)
    fetchRoadRoute(selected.path)
      .then((legs) => {
        if (cancelled) return
        const flat = legs.flat()
        routeCache.set(key, flat)
        setRoutedPath(flat)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setRouteError(err instanceof Error ? err.message : 'routing failed')
      })
    return () => {
      cancelled = true
    }
  }, [mode.id, selected?.id, selected?.path, selected?.routedPath])

  // Station → current position route (patrol only)
  useEffect(() => {
    if (mode.id !== 'patrol' || !selected?.stationId) {
      setStationPath(null)
      return
    }
    const station = STATIONS.find((s) => s.id === selected.stationId)
    if (!station) { setStationPath(null); return }
    const key = `station:${selected.id}`
    if (routeCache.has(key)) { setStationPath(routeCache.get(key)!); return }
    let cancelled = false
    fetchRoadRoute([station.position, selected.currentPosition])
      .then((legs) => {
        if (cancelled) return
        const flat = legs.flat()
        routeCache.set(key, flat)
        setStationPath(flat)
      })
      .catch(() => { if (!cancelled) setStationPath(null) })
    return () => { cancelled = true }
  }, [mode.id, selected?.id, selected?.stationId])

  // Current position → incident scene route (patrol, when dispatched)
  useEffect(() => {
    if (mode.id !== 'patrol' || !selected?.respondingTo) {
      setIncidentPath(null)
      return
    }
    const key = `incident:${selected.id}`
    if (routeCache.has(key)) { setIncidentPath(routeCache.get(key)!); return }
    let cancelled = false
    fetchRoadRoute([selected.currentPosition, selected.respondingTo])
      .then((legs) => {
        if (cancelled) return
        const flat = legs.flat()
        routeCache.set(key, flat)
        setIncidentPath(flat)
      })
      .catch(() => { if (!cancelled) setIncidentPath(null) })
    return () => { cancelled = true }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode.id, selected?.id, selected?.respondingTo])

  const bounds: LatLngBoundsExpression | null = useMemo(
    () => (mode.items.length > 0 ? mode.items.map((i) => i.currentPosition) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode.items.map((i) => i.id).join(',')],
  )

  if (!selected) {
    return (
      <MapContainer center={[13.7563, 100.5018]} zoom={6} scrollWheelZoom>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
          url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
        />
      </MapContainer>
    )
  }

  const pathToShow = routedPath ?? selected.path ?? null
  const usingStraightLine = selected.routedPath && !routedPath

  return (
    <>
      <MapContainer center={selected.currentPosition} zoom={11} scrollWheelZoom>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a> | routing &copy; <a href="https://project-osrm.org/">OSRM</a>'
          url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
        />
        <FitToBounds bounds={bounds} />
        <ZoomWatcher onZoom={setZoom} />

        {zoom >= HEATMAP_ZOOM ? (
          <>
            {/* EM confinement-zone circles */}
            {mode.id === 'subjects' &&
              mode.items.map((item) => {
                if (item.popupData?.type !== 'em') return null
                return (
                  <Circle
                    key={`zone-${item.id}`}
                    center={item.popupData.homePosition}
                    radius={item.popupData.confinementRadius}
                    pathOptions={{
                      color: TONE_COLOR[item.status.tone],
                      fillColor: TONE_COLOR[item.status.tone],
                      fillOpacity: 0.07,
                      weight: 2,
                      dashArray: '6 4',
                    }}
                  />
                )
              })}

            {/* Station → current position route */}
            {mode.id === 'patrol' && stationPath && stationPath.length > 1 && (
              <Polyline
                positions={stationPath}
                pathOptions={{
                  color: '#38bdf8',
                  weight: 2,
                  opacity: 0.65,
                  dashArray: '6 4',
                }}
              />
            )}

            {pathToShow && pathToShow.length > 1 && (
              <Polyline
                positions={pathToShow}
                pathOptions={{
                  color: TONE_COLOR[selected.status.tone],
                  weight: 4,
                  opacity: usingStraightLine ? 0.5 : 0.9,
                  dashArray: usingStraightLine ? '4 6' : undefined,
                }}
              />
            )}

            {/* Current position → incident scene route */}
            {mode.id === 'patrol' && incidentPath && incidentPath.length > 1 && (
              <Polyline
                positions={incidentPath}
                pathOptions={{
                  color: '#f97316',
                  weight: 3,
                  opacity: 0.9,
                  dashArray: '8 4',
                }}
              />
            )}

            {/* Police station markers */}
            {mode.id === 'patrol' &&
              STATIONS.map((station) => (
                <Marker
                  key={station.id}
                  position={station.position}
                  icon={stationMarkerIcon(station.id === selected?.stationId)}
                >
                  <Popup className="dark-popup" minWidth={200}>
                    <div className="mp">
                      <div className="mp-header">
                        <span className="mp-title">🏢 {station.name}</span>
                      </div>
                      <div className="mp-sub">{station.district} · {station.province}</div>
                    </div>
                  </Popup>
                </Marker>
              ))}

            {mode.items.map((item) => (
              <Marker
                key={item.id}
                position={item.currentPosition}
                icon={markerIcon(item.status.tone, item.id === selected.id)}
                eventHandlers={{ click: () => onSelect(item.id) }}
              >
                <Popup className="dark-popup" minWidth={260}>
                  <MapPopupContent item={item} />
                </Popup>
              </Marker>
            ))}
          </>
        ) : (
          <HeatmapLayer items={mode.items} />
        )}
      </MapContainer>

      {(usingStraightLine || routeError) && (
        <div className="route-status">
          {routeError
            ? 'เส้นทางถนนโหลดไม่สำเร็จ — แสดงเส้นตรงแทน'
            : 'กำลังโหลดเส้นทางถนน...'}
        </div>
      )}
      {zoom < HEATMAP_ZOOM && (
        <div className="heatmap-indicator">🌡️ โหมด Heatmap · ซูมเข้าเพื่อดูรายละเอียด</div>
      )}
    </>
  )
}

// ─── List & detail components ──────────────────────────────────

function StatusBadge({ status }: { status: TrackedItem['status'] }) {
  return <span className={`status-badge tone-${status.tone}`}>{status.text}</span>
}

function ItemList({
  mode,
  selectedId,
  onSelect,
}: {
  mode: ModeDefinition
  selectedId: string
  onSelect: (id: string) => void
}) {
  if (mode.items.length === 0) {
    return <div className="item-empty">ไม่พบรายการในพื้นที่ที่เลือก</div>
  }
  return (
    <ul className="item-list">
      {mode.items.map((item) => (
        <li
          key={item.id}
          className={`item-row ${item.id === selectedId ? 'selected' : ''}`}
          onClick={() => onSelect(item.id)}
        >
          <span className="item-dot" style={{ background: TONE_COLOR[item.status.tone] }} />
          <div className="item-row-main">
            <div className="item-row-label">{item.label}</div>
            <div className="item-row-area">
              {item.province} · เขต/อ.{item.district}
            </div>
            {item.subtitle && <div className="item-row-subtitle">{item.subtitle}</div>}
          </div>
          <StatusBadge status={item.status} />
        </li>
      ))}
    </ul>
  )
}

function ProvinceFilter({
  provinces,
  selected,
  onChange,
}: {
  provinces: Array<{ name: string; count: number }>
  selected: string
  onChange: (name: string) => void
}) {
  const totalCount = provinces.reduce((sum, p) => sum + p.count, 0)
  return (
    <div className="option-list" role="tablist" aria-label="จังหวัด">
      <button
        type="button"
        role="tab"
        aria-selected={selected === 'all'}
        className={`option-row ${selected === 'all' ? 'active' : ''}`}
        onClick={() => onChange('all')}
      >
        <span className="option-icon">📍</span>
        <span className="option-label">ทุกจังหวัด</span>
        <span className="chip-count">{totalCount}</span>
      </button>
      {provinces.map((p) => (
        <button
          key={p.name}
          type="button"
          role="tab"
          aria-selected={selected === p.name}
          className={`option-row ${selected === p.name ? 'active' : ''}`}
          onClick={() => onChange(p.name)}
        >
          <span className="option-icon">📍</span>
          <span className="option-label">{p.name}</span>
          <span className="chip-count">{p.count}</span>
        </button>
      ))}
    </div>
  )
}

function ModeFilter({
  modes,
  selectedId,
  onChange,
}: {
  modes: ModeDefinition[]
  selectedId: string
  onChange: (id: ModeDefinition['id']) => void
}) {
  return (
    <div className="option-list" role="tablist" aria-label="ประเภทการค้นหา">
      {modes.map((m) => (
        <button
          key={m.id}
          type="button"
          role="tab"
          aria-selected={m.id === selectedId}
          className={`option-row ${m.id === selectedId ? 'active' : ''}`}
          onClick={() => onChange(m.id)}
        >
          <span className="option-icon">{m.icon}</span>
          <span className="option-label">{m.label}</span>
          <span className="chip-count">{m.items.length}</span>
        </button>
      ))}
    </div>
  )
}

function ItemDetails({ item }: { item: TrackedItem }) {
  return (
    <div className="item-details">
      <div className="details-header">
        <div>
          <div className="details-id">{item.id}</div>
          <div className="details-label">{item.label}</div>
          {item.subtitle && <div className="details-subtitle">{item.subtitle}</div>}
        </div>
        <StatusBadge status={item.status} />
      </div>

      <dl className="metadata">
        {item.metadata.map((m) => (
          <div key={m.key} className="metadata-row">
            <dt>{m.key}</dt>
            <dd>{m.value}</dd>
          </div>
        ))}
        <div className="metadata-row">
          <dt>อัปเดต</dt>
          <dd>{formatTime(item.lastUpdated)}</dd>
        </div>
      </dl>

      {item.events && item.events.length > 0 && (
        <>
          <h3 className="section-title">ลำดับเหตุการณ์</h3>
          <ol className="timeline">
            {item.events.map((ev, idx) => (
              <li key={idx} className="timeline-item done">
                <span className="timeline-dot" />
                <div className="timeline-status">{ev.label}</div>
                {ev.location && <div className="timeline-location">{ev.location}</div>}
                <div className="timeline-time">{formatTime(ev.timestamp)}</div>
                {ev.note && <div className="timeline-note">{ev.note}</div>}
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  )
}

// ─── Root app ──────────────────────────────────────────────────

type Dropdown = 'mode' | 'province' | null

export function App() {
  const [modeId, setModeId] = useState(MODES[0].id)
  const [province, setProvince] = useState<string>('all')
  // Dropdown (ประเภท / พื้นที่) and sheet are independent on desktop.
  // On mobile, opening a dropdown auto-closes the sheet (and vice-versa).
  const [openDropdown, setOpenDropdown] = useState<Dropdown>(null)
  const [sheetOpen, setSheetOpen] = useState(() =>
    window.matchMedia('(min-width: 768px)').matches,
  )
  const [fullscreen, setFullscreen] = useState(false)

  function isDesktop() {
    return window.matchMedia('(min-width: 768px)').matches
  }

  function toggleDropdown(panel: Exclude<Dropdown, null>) {
    const next = openDropdown === panel ? null : panel
    setOpenDropdown(next)
    if (!isDesktop() && next !== null) setSheetOpen(false) // mobile: close sheet
  }

  function toggleSheet() {
    const next = !sheetOpen
    setSheetOpen(next)
    if (next) setOpenDropdown(null) // opening sheet closes any dropdown
  }

  const baseMode = MODES.find((m) => m.id === modeId) ?? MODES[0]

  const provinces = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of baseMode.items) {
      counts.set(item.province, (counts.get(item.province) ?? 0) + 1)
    }
    return Array.from(counts.entries())
      .sort((a, b) => a[0].localeCompare(b[0], 'th'))
      .map(([name, count]) => ({ name, count }))
  }, [baseMode])

  const mode = useMemo<ModeDefinition>(
    () =>
      province === 'all'
        ? baseMode
        : { ...baseMode, items: baseMode.items.filter((i) => i.province === province) },
    [baseMode, province],
  )

  const [selectedId, setSelectedId] = useState(baseMode.items[0].id)
  const selected =
    mode.items.find((i) => i.id === selectedId) ?? mode.items[0] ?? baseMode.items[0]

  useEffect(() => {
    if (mode.items.length > 0 && !mode.items.some((i) => i.id === selectedId)) {
      setSelectedId(mode.items[0].id)
    }
  }, [mode.items, selectedId])

  function changeMode(id: typeof modeId) {
    setModeId(id)
    setProvince('all')
    const newMode = MODES.find((m) => m.id === id) ?? MODES[0]
    setSelectedId(newMode.items[0].id)
    setOpenDropdown(null)
  }

  function changeProvince(name: string) {
    setProvince(name)
    setOpenDropdown(null)
  }

  // Close dropdown when clicking outside
  useEffect(() => {
    if (!openDropdown) return
    function handleClick(e: MouseEvent) {
      const target = e.target as HTMLElement
      if (!target.closest('.toolbar-item')) setOpenDropdown(null)
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [openDropdown])

  return (
    <div className={`app${fullscreen ? ' fullscreen' : ''}`}>
      {!fullscreen && (
        <header className="topbar">
          <div className="brand">
            <span className="brand-shield">🛡️</span>
            <div>
              <h1>กรมตำรวจ — ระบบติดตาม (Prototype)</h1>
              <div className="brand-sub">ข้อมูลทั้งหมดเป็นข้อมูลสมมติเพื่อสาธิต</div>
            </div>
          </div>

          <div className="toolbar">
            {/* ── ประเภท dropdown ── */}
            <div className="toolbar-item">
              <button
                type="button"
                className={`toolbar-toggle ${openDropdown === 'mode' ? 'active' : ''}`}
                aria-expanded={openDropdown === 'mode'}
                onClick={() => toggleDropdown('mode')}
              >
                <span className="toolbar-icon">{baseMode.icon}</span>
                <span className="toolbar-text">
                  ประเภท: <strong>{baseMode.shortLabel}</strong>
                </span>
                <span className="caret">▾</span>
              </button>
              <div className={`dropdown-panel${openDropdown === 'mode' ? ' open' : ''}`}>
                <ModeFilter modes={MODES} selectedId={modeId} onChange={changeMode} />
              </div>
            </div>

            {/* ── พื้นที่ dropdown ── */}
            <div className="toolbar-item">
              <button
                type="button"
                className={`toolbar-toggle ${openDropdown === 'province' ? 'active' : ''}`}
                aria-expanded={openDropdown === 'province'}
                onClick={() => toggleDropdown('province')}
              >
                <span className="toolbar-icon">📍</span>
                <span className="toolbar-text">
                  พื้นที่: <strong>{province === 'all' ? 'ทั้งหมด' : province}</strong>
                </span>
                <span className="caret">▾</span>
              </button>
              <div className={`dropdown-panel${openDropdown === 'province' ? ' open' : ''}`}>
                <ProvinceFilter
                  provinces={provinces}
                  selected={province}
                  onChange={changeProvince}
                />
              </div>
            </div>

            {/* ── รายการ ── */}
            <button
              type="button"
              className={`toolbar-toggle ${sheetOpen ? 'active' : ''}`}
              aria-expanded={sheetOpen}
              onClick={toggleSheet}
            >
              <span className="toolbar-icon">📋</span>
              <span className="toolbar-text">
                รายการ <strong>({mode.items.length})</strong>
              </span>
            </button>

            {/* ── เต็มจอ ── */}
            <button
              type="button"
              className="toolbar-toggle"
              title="โหมดเต็มจอ"
              onClick={() => {
                setFullscreen(true)
                setOpenDropdown(null)
              }}
            >
              <span className="toolbar-icon">⛶</span>
              <span className="toolbar-text">เต็มจอ</span>
            </button>
          </div>
        </header>
      )}

      <div className="map-area">
        <MapView
          mode={mode}
          selectedId={selected?.id ?? ''}
          onSelect={setSelectedId}
        />

        {/* Exit fullscreen button */}
        {fullscreen && (
          <button
            className="fullscreen-exit"
            onClick={() => setFullscreen(false)}
            aria-label="ออกจากโหมดเต็มจอ"
          >
            ✕ ออกจากโหมดเต็มจอ
          </button>
        )}

        {/* Detail sheet */}
        {!fullscreen && (
          <section className={`bottom-sheet ${sheetOpen ? '' : 'collapsed'}`}>
            <div
              className="sheet-handle"
              onClick={toggleSheet}
              role="button"
              aria-label="toggle sheet"
            />
            <h2 className="sheet-title">
              <span>
                {mode.label}
                {province !== 'all' && (
                  <span className="sheet-title-sub"> · {province}</span>
                )}
              </span>
              <button
                type="button"
                className="sheet-close"
                onClick={() => setSheetOpen(false)}
                aria-label="ปิด"
              >
                ✕
              </button>
            </h2>
            <ItemList mode={mode} selectedId={selectedId} onSelect={setSelectedId} />
            {selected && (
              <>
                <div className="details-divider" />
                <ItemDetails item={selected} />
              </>
            )}
          </section>
        )}
      </div>
    </div>
  )
}
