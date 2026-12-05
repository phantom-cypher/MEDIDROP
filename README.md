# MEDIDROP — Pharmacy Delivery & Prescription Platform

A collaborative full-stack starter skeleton for **MEDIDROP**, a medication delivery and prescription management web application built with **Node.js**, **Express.js**, **SQLite (`node:sqlite`)**, and **HTML/CSS/JavaScript**.

## Current Starter Scope

- **Working Pharmacist Portal Starter** (`/pharmacist.html` + `/api/pharmacist/*`):
  - Review incoming prescriptions (`pending` → `approved` or `rejected` with pharmacist review notes)
  - Dispense approved prescriptions and update medication inventory stock levels
- **SQLite Schema & Seed Data** (`src/db.js`):
  - Core tables for `users`, `medications`, `prescriptions`, `orders`, `order_items`, and `deliveries`
- **Planned Module Stubs** (ready for team expansion):
  - `src/routes/auth.js` — Role-based authentication (`patient`, `pharmacist`, `courier`)
  - `src/routes/patient.js` — Patient medication browsing, prescription upload, and checkout
  - `src/routes/deliveries.js` — Courier dispatch and delivery tracking

## Quick Start

```bash
npm install
npm start
```

Open `http://localhost:3004` for the overview or `http://localhost:3004/pharmacist.html` for the Pharmacist Portal.

Run tests:
```bash
npm test
```

## Project Structure

```text
MEDIDROP/
├── docs/
│   └── ARCHITECTURE.md        # Database ERD, roles, and REST API contract
├── public/
│   ├── index.html             # Platform overview & module roadmap
│   ├── pharmacist.html        # Pharmacist prescription & stock portal
│   ├── css/styles.css
│   └── js/pharmacist.js
├── src/
│   ├── app.js                 # Express app factory
│   ├── db.js                  # SQLite schema & seed data
│   └── routes/
│       ├── pharmacist.js      # Active pharmacist endpoints
│       ├── auth.js            # Auth route stubs (TODO)
│       ├── patient.js         # Patient route stubs (TODO)
│       └── deliveries.js      # Delivery route stubs (TODO)
├── tests/
│   └── smoke.test.js          # Automated API smoke tests
└── server.js                  # HTTP server entry point
```

## Team Collaboration Workflow (`@phantom-cypher` & `@odurolivingstone92-byte`)

1. Pull the latest `main` before starting a feature: `git pull origin main`
2. Create a feature branch: `git checkout -b feat/patient-portal` (or `feat/delivery-tracking`, `feat/auth-jwt`)
3. Keep `npm test` passing before opening a Pull Request to `main`.

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for the full schema and API specification.
