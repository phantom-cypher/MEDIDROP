# MEDIDROP — Pharmacy Delivery & Prescription Platform

A collaborative full-stack application for **MEDIDROP**, a medication delivery and prescription verification platform built with **Node.js**, **Express.js**, **SQLite (`node:sqlite`)**, and **HTML/CSS/JavaScript**.

## Implemented Modules

- **Role-Based JWT Authentication** (`src/middleware/auth.js`, `src/routes/auth.js`, `/auth.html`):
  - Register & sign in as `patient`, `pharmacist` (with license number), or `courier` using `bcryptjs` and `httpOnly` JWT cookies.
- **Patient Portal** (`src/routes/patient.js`, `/patient.html`):
  - Browse & filter OTC and Rx-only medications.
  - Submit prescriptions to the pharmacist verification queue.
  - Place OTC orders or pharmacist-approved Rx orders with atomic SQLite stock decrement and order/delivery creation.
- **Pharmacist Portal** (`src/routes/pharmacist.js`, `/pharmacist.html`):
  - Role-restricted verification queue (`pending` → `approved`, `rejected`, or `dispensed`) with clinical review notes and inventory stock controls.
- **Next Milestone (Planned)**:
  - `src/routes/deliveries.js` — Courier dispatch portal & live delivery milestone updates (`assigned` → `picked_up` → `in_transit` → `delivered`).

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
