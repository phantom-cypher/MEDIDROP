# MEDIDROP — Pharmacy Delivery & Prescription Platform

A collaborative full-stack application for **MEDIDROP**, a medication delivery and prescription verification platform built with **Node.js**, **Express.js**, **SQLite (`node:sqlite`)**, and **HTML/CSS/JavaScript**.

## Implemented Modules

- **Role-Based JWT Authentication** (`src/middleware/auth.js`, `src/routes/auth.js`, `/auth.html`):
  - Register & sign in as `patient`, `pharmacist` (license number required), or `courier` using `bcryptjs` and `httpOnly` JWT cookies.
- **Patient Portal** (`src/routes/patient.js`, `/patient.html`):
  - Browse & filter OTC and Rx-only medications.
  - Submit prescriptions to the pharmacist verification queue.
  - Place OTC orders or pharmacist-approved Rx orders with persistent cart controls and live 4-step delivery tracking.
- **Pharmacist Portal** (`src/routes/pharmacist.js`, `/pharmacist.html`):
  - Role-restricted verification queue (`pending` → `approved`, `rejected`, or `dispensed`) with clinical review notes and inventory stock controls.
- **Courier Delivery Tracking & Real-Time GPS Map** (`src/routes/deliveries.js`, `src/realtime.js`, `/courier.html`, `public/js/map-widget.js`):
  - Claim orders, assign couriers (pharmacist), stream continuous real-time GPS over WebSockets (`/ws` + `navigator.geolocation.watchPosition` or simulated live trip), and advance milestones (`assigned` → `picked_up` → `in_transit` → `delivered`) with Haversine distance and ETA calculation.
  - Interactive drop-off pin selector at patient checkout and zero-latency WebSocket live delivery map in Patient Orders.

## Demo Accounts (Password: `password123`)

- **Patient:** `kwame@medidrop.local`
- **Pharmacist:** `nadia.rx@medidrop.local`
- **Courier:** `tunde.courier@medidrop.local`

## Quick Start

```bash
npm install
npm start
```

Open `http://localhost:3004`.

Run tests:
```bash
npm test
```

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for the database schema and API contract.
