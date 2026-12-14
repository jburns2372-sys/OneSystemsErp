'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import 'leaflet/dist/leaflet.css';
import type { SocEventSummary } from '@/lib/soc/types';

const MapContainer = dynamic(() => import('react-leaflet').then((mod) => mod.MapContainer), { ssr: false });
const TileLayer = dynamic(() => import('react-leaflet').then((mod) => mod.TileLayer), { ssr: false });
const Marker = dynamic(() => import('react-leaflet').then((mod) => mod.Marker), { ssr: false });
const Popup = dynamic(() => import('react-leaflet').then((mod) => mod.Popup), { ssr: false });

interface ThreatMapProps {
  data: ReadonlyArray<SocEventSummary>;
  unmappedCount?: number;
  onMarkerClick: (id: string) => void;
}

function getSeverityColor(severity: string): string {
  switch (String(severity || '').toUpperCase()) {
    case 'CRITICAL':
      return '#ef4444';
    case 'HIGH':
      return '#f97316';
    case 'MEDIUM':
      return '#eab308';
    case 'LOW':
      return '#3b82f6';
    default:
      return '#10b981';
  }
}

export default function LiveThreatMap({ data, unmappedCount = 0, onMarkerClick }: ThreatMapProps) {
  const [mounted, setMounted] = useState(false);
  const [leafletLib, setLeafletLib] = useState<typeof import('leaflet') | null>(null);
  const [tileErrorCount, setTileErrorCount] = useState(0);

  useEffect(() => {
    setMounted(true);
    let active = true;
    import('leaflet')
      .then((mod) => {
        if (active) setLeafletLib((mod.default || mod) as typeof import('leaflet'));
      })
      .catch(() => {
        if (active) setTileErrorCount(10);
      });
    return () => {
      active = false;
    };
  }, []);

  const mappedEvents = (data || []).filter(
    (e) =>
      typeof e.latitude === 'number' &&
      typeof e.longitude === 'number' &&
      Number.isFinite(e.latitude) &&
      Number.isFinite(e.longitude) &&
      !(e.latitude === 0 && e.longitude === 0)
  );

  const createMarkerIcon = (severity: string, simulated: boolean) => {
    if (!leafletLib) return undefined;
    const color = simulated ? '#c084fc' : getSeverityColor(severity);
    const size = String(severity).toUpperCase() === 'CRITICAL' ? 22 : 16;

    return leafletLib.divIcon({
      className: 'soc-threat-marker',
      html: `
        <div style="position:relative;width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;cursor:pointer;">
          <div style="position:absolute;inset:0;border-radius:50%;background:${color};opacity:0.35;transform:scale(1.8);"></div>
          <div style="position:relative;width:100%;height:100%;border-radius:50%;background:radial-gradient(circle at 30% 30%, ${color}, #050811);border:1.5px solid rgba(255,255,255,0.75);box-shadow:0 0 12px ${color};"></div>
        </div>
      `,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
      popupAnchor: [0, -size / 2],
    });
  };

  if (!mounted || !leafletLib) {
    return (
      <div
        data-testid="live-threat-map-loading"
        style={{
          width: '100%',
          height: '100%',
          background: 'radial-gradient(circle at 50% 40%, #101828, #070a12)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#94a3b8',
          fontSize: '0.85rem',
        }}
      >
        Initializing geographic threat map…
      </div>
    );
  }

  return (
    <div data-testid="live-threat-map" style={{ position: 'relative', width: '100%', height: '100%', background: '#070a12' }}>
      {/* Always render base map even when 0 coordinates exist (Section 9) */}
      <MapContainer
        center={[14.5995, 120.9842]}
        zoom={2}
        minZoom={2}
        maxZoom={12}
        scrollWheelZoom={true}
        zoomControl={true}
        attributionControl={true}
        style={{ height: '100%', width: '100%', background: '#070a12' }}
      >
        <TileLayer
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution="&copy; OpenStreetMap contributors"
          className="soc-dark-map-tiles"
          eventHandlers={{
            tileerror: () => setTileErrorCount((c) => c + 1),
          }}
        />

        {mappedEvents.map((event) => (
          <Marker
            key={event.id}
            position={[event.latitude as number, event.longitude as number]}
            icon={createMarkerIcon(event.severity, event.simulated)}
            eventHandlers={{
              click: () => onMarkerClick(event.id),
            }}
          >
            <Popup>
              <div style={{ minWidth: '190px', fontSize: '0.8rem', color: '#0f172a' }}>
                <div style={{ fontWeight: 700, marginBottom: '4px' }}>
                  {event.threatType} {event.simulated ? '(SIMULATED)' : ''}
                </div>
                <div>
                  <strong>IP:</strong> {event.sourceIp || 'Unavailable'}
                </div>
                <div>
                  <strong>Location:</strong>{' '}
                  {event.city && event.country ? `${event.city}, ${event.country}` : event.country || 'Location unavailable'}
                </div>
                <div>
                  <strong>Severity:</strong> {event.severity} · <strong>Status:</strong> {event.status}
                </div>
                <button
                  type="button"
                  onClick={() => onMarkerClick(event.id)}
                  style={{
                    marginTop: '8px',
                    width: '100%',
                    padding: '5px 8px',
                    borderRadius: '6px',
                    border: 'none',
                    background: '#0f172a',
                    color: '#00f0ff',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Inspect Threat Details
                </button>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>

      {/* Top-right honest telemetry & tile fallback overlay */}
      <div
        data-testid="threat-map-status-overlay"
        style={{
          position: 'absolute',
          bottom: '12px',
          left: '12px',
          zIndex: 500,
          background: 'rgba(8, 11, 20, 0.88)',
          border: '1px solid rgba(255,255,255,0.14)',
          borderRadius: '8px',
          padding: '6px 10px',
          fontSize: '0.73rem',
          color: '#cbd5e1',
          pointerEvents: 'none',
          maxWidth: 'calc(100% - 24px)',
        }}
      >
        {mappedEvents.length > 0 ? (
          <span>
            <strong style={{ color: '#00f0ff' }}>{mappedEvents.length}</strong> geolocated event marker(s) plotted
            {unmappedCount > 0 ? ` · ${unmappedCount} event(s) without verified coordinates listed in Threat Feed` : ''}
          </span>
        ) : (
          <span>
            Base geographic map active · <strong>0</strong> geolocated markers
            {unmappedCount > 0
              ? ` (${unmappedCount} event(s) have location unavailable and remain visible in the Threat Feed)`
              : ' (no coordinates invented)'}
          </span>
        )}
        {tileErrorCount >= 4 && (
          <div style={{ color: '#fbbf24', marginTop: '3px' }}>
            External map tile provider temporarily unreachable — coordinate plotting and Threat Feed remain active.
          </div>
        )}
      </div>
    </div>
  );
}
