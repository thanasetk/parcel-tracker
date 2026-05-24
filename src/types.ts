export type LatLng = [number, number] // [lat, lng]

export type TrackingMode = 'patrol' | 'incidents' | 'subjects'

export type StatusTone = 'ok' | 'info' | 'warn' | 'danger' | 'muted'

export interface ItemStatus {
  text: string
  tone: StatusTone
}

export interface TimelineEvent {
  label: string
  location?: string
  timestamp: string // ISO
  note?: string
}

// ─── Rich popup data per mode ──────────────────────────────────
export interface PatrolPopupData {
  type: 'patrol'
  vehicleType: string
  licensePlate: string
  equipment: string[]
  /** Vehicle dashcam — true = actively streaming */
  dashcamLive?: boolean
  personnel: Array<{
    name: string
    rank: string
    badgeId: string
    /** Bodycam (GoPro / Axon etc.) — true = actively streaming */
    bodycamLive?: boolean
  }>
}

export interface IncidentPopupData {
  type: 'incident'
  reporterName?: string
  reporterPhone?: string
  incidentType: string
  urgency: string
}

export interface EMPopupData {
  type: 'em'
  homePosition: LatLng    // centre of the allowed zone
  confinementRadius: number  // metres — drawn as circle on map
  currentDistance: number    // metres from homePosition
  homeAddress: string
  caseOfficer: string
  courtOrder: string
  expiryDate: string
}

export type PopupData = PatrolPopupData | IncidentPopupData | EMPopupData

// ─── Police station ────────────────────────────────────────────
export interface PoliceStation {
  id: string
  name: string       // full: สน.ปทุมวัน
  shortName: string  // short: ปทุมวัน
  position: LatLng
  province: string
  district: string
}

// ─── Core tracked item ─────────────────────────────────────────
export interface TrackedItem {
  id: string
  label: string
  subtitle?: string
  province: string
  district: string
  currentPosition: LatLng
  status: ItemStatus
  metadata: Array<{ key: string; value: string }>
  path?: LatLng[]
  routedPath?: boolean
  events?: TimelineEvent[]
  lastUpdated: string
  popupData?: PopupData
  /** patrol only — which station this unit operates from */
  stationId?: string
  /** patrol only — destination position when dispatched to an incident */
  respondingTo?: LatLng
}

export interface ModeDefinition {
  id: TrackingMode
  label: string
  shortLabel: string
  icon: string
  items: TrackedItem[]
}
