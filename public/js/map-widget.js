function computeBounds(points) {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;

  for (const pt of points) {
    if (!pt || !Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) continue;
    minLat = Math.min(minLat, pt.lat);
    maxLat = Math.max(maxLat, pt.lat);
    minLng = Math.min(minLng, pt.lng);
    maxLng = Math.max(maxLng, pt.lng);
  }

  const spanLat = Math.max(0.025, (maxLat - minLat) * 1.45);
  const spanLng = Math.max(0.032, (maxLng - minLng) * 1.45);
  const centerLat = (minLat + maxLat) / 2;
  const centerLng = (minLng + maxLng) / 2;

  return {
    minLat: centerLat - spanLat / 2,
    maxLat: centerLat + spanLat / 2,
    minLng: centerLng - spanLng / 2,
    maxLng: centerLng + spanLng / 2,
  };
}

function projectPoint(lat, lng, bounds, width, height) {
  const x = ((lng - bounds.minLng) / (bounds.maxLng - bounds.minLng)) * width;
  const y = height - ((lat - bounds.minLat) / (bounds.maxLat - bounds.minLat)) * height;
  return { x, y };
}

function unprojectPoint(x, y, bounds, width, height) {
  const lng = bounds.minLng + (x / width) * (bounds.maxLng - bounds.minLng);
  const lat = bounds.minLat + ((height - y) / height) * (bounds.maxLat - bounds.minLat);
  return {
    lat: Number(lat.toFixed(5)),
    lng: Number(lng.toFixed(5)),
  };
}

/**
 * Render an interactive SVG city delivery map with pharmacy hub, courier GPS,
 * destination pin, route paths, and optional click-to-set coordinates handler.
 */
export function renderDeliveryMap(
  container,
  {
    pharmacy = { lat: 5.56, lng: -0.2057, name: 'Pharmacy' },
    courier = null,
    destination = null,
    status = 'assigned',
    etaMinutes = null,
    distanceKm = null,
    interactiveHint = '',
    onMapClick = null,
    height = 220,
  }
) {
  const width = 520;
  const points = [pharmacy, courier, destination].filter(Boolean);
  const bounds = computeBounds(points);

  const pharmPt = projectPoint(pharmacy.lat, pharmacy.lng, bounds, width, height);
  const destPt = destination
    ? projectPoint(destination.lat, destination.lng, bounds, width, height)
    : null;
  const courierPt = courier
    ? projectPoint(courier.lat, courier.lng, bounds, width, height)
    : null;

  // Deterministic subtle street grid & avenues
  const gridLines = [];
  for (let gx = 40; gx < width; gx += 65) {
    gridLines.push(
      `<line x1="${gx}" y1="0" x2="${gx}" y2="${height}" stroke="#dfe8ea" stroke-width="1" />`
    );
  }
  for (let gy = 30; gy < height; gy += 48) {
    gridLines.push(
      `<line x1="0" y1="${gy}" x2="${width}" y2="${gy}" stroke="#dfe8ea" stroke-width="1" />`
    );
  }

  const routeSvg =
    destPt
      ? `
        <line
          x1="${pharmPt.x.toFixed(1)}" y1="${pharmPt.y.toFixed(1)}"
          x2="${destPt.x.toFixed(1)}" y2="${destPt.y.toFixed(1)}"
          stroke="#94a3b8" stroke-width="3" stroke-dasharray="6 6" stroke-linecap="round"
        />
      `
      : '';

  const traveledSvg =
    courierPt
      ? `
        <line
          x1="${pharmPt.x.toFixed(1)}" y1="${pharmPt.y.toFixed(1)}"
          x2="${courierPt.x.toFixed(1)}" y2="${courierPt.y.toFixed(1)}"
          stroke="#0d9488" stroke-width="4" stroke-linecap="round"
        />
      `
      : '';

  container.innerHTML = `
    <div class="map-card">
      <div class="map-hud">
        <span class="map-hud-pill">
          ${
            etaMinutes !== null
              ? status === 'delivered'
                ? 'Delivered'
                : `ETA ~${etaMinutes} min`
              : 'Drop-off Pin'
          }
          ${distanceKm !== null && status !== 'delivered' ? ` &bull; ${distanceKm} km` : ''}
        </span>
        ${
          interactiveHint
            ? `<span class="map-hud-hint">${interactiveHint}</span>`
            : ''
        }
      </div>

      <svg
        class="delivery-map-svg ${onMapClick ? 'clickable' : ''}"
        viewBox="0 0 ${width} ${height}"
        preserveAspectRatio="xMidYMid slice"
        role="img"
        aria-label="Live delivery tracking map"
      >
        <rect width="${width}" height="${height}" fill="#eef4f5" />
        ${gridLines.join('')}
        <path d="M 0 ${height * 0.72} Q ${width * 0.45} ${height * 0.55}, ${width} ${height * 0.65}" fill="none" stroke="#cde4e8" stroke-width="14" />
        <line x1="0" y1="${height * 0.34}" x2="${width}" y2="${height * 0.28}" stroke="#ffffff" stroke-width="7" />
        <line x1="${width * 0.28}" y1="0" x2="${width * 0.35}" y2="${height}" stroke="#ffffff" stroke-width="7" />
        <line x1="${width * 0.72}" y1="0" x2="${width * 0.64}" y2="${height}" stroke="#ffffff" stroke-width="6" />

        ${routeSvg}
        ${traveledSvg}

        <!-- Pharmacy Hub Marker -->
        <g transform="translate(${pharmPt.x.toFixed(1)}, ${pharmPt.y.toFixed(1)})">
          <circle r="13" fill="#0f2429" stroke="#ffffff" stroke-width="2.5" />
          <text text-anchor="middle" dy="4" fill="#ffffff" font-size="10" font-weight="700">Rx</text>
          <text y="24" text-anchor="middle" fill="#0f2429" font-size="10" font-weight="700">Pharmacy</text>
        </g>

        ${
          destPt
            ? `
          <!-- Destination Marker -->
          <g transform="translate(${destPt.x.toFixed(1)}, ${destPt.y.toFixed(1)})">
            <circle r="13" fill="#b45309" stroke="#ffffff" stroke-width="2.5" />
            <text text-anchor="middle" dy="4" fill="#ffffff" font-size="10" font-weight="700">H</text>
            <text y="24" text-anchor="middle" fill="#78350f" font-size="10" font-weight="700">Drop-off</text>
          </g>
        `
            : ''
        }

        ${
          courierPt
            ? `
          <!-- Live Courier Marker -->
          <g transform="translate(${courierPt.x.toFixed(1)}, ${courierPt.y.toFixed(1)})">
            ${
              status !== 'delivered'
                ? `<circle r="19" fill="rgba(13, 148, 136, 0.22)" />`
                : ''
            }
            <circle r="11" fill="#0d9488" stroke="#ffffff" stroke-width="2.5" />
            <circle r="3.5" fill="#ffffff" />
            <text y="-16" text-anchor="middle" fill="#0f766e" font-size="10" font-weight="800">Courier</text>
          </g>
        `
            : ''
        }
      </svg>

      <div class="map-legend">
        <span><i class="dot dot-rx"></i> Pharmacy (${pharmacy.lat.toFixed(4)}, ${pharmacy.lng.toFixed(4)})</span>
        ${
          courier
            ? `<span><i class="dot dot-courier"></i> Courier (${courier.lat.toFixed(4)}, ${courier.lng.toFixed(4)})</span>`
            : ''
        }
        ${
          destination
            ? `<span><i class="dot dot-dest"></i> Drop-off (${destination.lat.toFixed(4)}, ${destination.lng.toFixed(4)})</span>`
            : ''
        }
      </div>
    </div>
  `;

  if (onMapClick) {
    const svg = container.querySelector('.delivery-map-svg');
    svg.addEventListener('click', (e) => {
      const rect = svg.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / rect.width) * width;
      const y = ((e.clientY - rect.top) / rect.height) * height;
      const coords = unprojectPoint(x, y, bounds, width, height);
      onMapClick(coords);
    });
  }
}
