# MEDIDROP Architecture & API Specification

## 1. User Roles

| Role | Responsibilities |
| --- | --- |
| `patient` | Browse OTC & Rx catalog, upload/submit prescriptions, place orders, track deliveries |
| `pharmacist` | Verify/approve/reject prescriptions, add review notes, manage stock, mark orders ready for dispatch |
| `courier` | Claim/receive assigned deliveries, update status (`assigned` → `picked_up` → `in_transit` → `delivered`) |

## 2. Relational Database Schema (SQLite)

```mermaid
erDiagram
    users ||--o{ prescriptions : submits
    users ||--o{ orders : places
    medications ||--o{ prescriptions : requested_for
    medications ||--o{ order_items : ordered_in
    orders ||--|{ order_items : contains
    orders ||--o| deliveries : fulfilled_by

    users {
      int id PK
      text name
      text email UK
      text password_hash
      text role "patient | pharmacist | courier"
      text license_number "nullable, for pharmacists"
    }

    medications {
      int id PK
      text name
      text generic_name
      text dosage
      text category
      int price_cents
      int stock
      int requires_rx "0 or 1"
    }

    prescriptions {
      int id PK
      int patient_id FK
      int medication_id FK
      text patient_name
      text prescriber_name
      text rx_code UK
      text notes
      text status "pending | approved | rejected | dispensed"
      text pharmacist_notes
    }

    orders {
      int id PK
      int patient_id FK
      int prescription_id FK
      text delivery_address
      int total_cents
      text status "pending_rx | preparing | out_for_delivery | delivered"
    }

    deliveries {
      int id PK
      int order_id FK
      int courier_id FK
      text status "assigned | picked_up | in_transit | delivered"
    }
```

## 3. REST API Contract

### Pharmacist Portal (Implemented in Starter)
- `GET /api/pharmacist/prescriptions?status=all|pending|approved|rejected|dispensed` — List prescription queue
- `PATCH /api/pharmacist/prescriptions/:id/review` — Body: `{ status: "approved" | "rejected" | "dispensed", pharmacistNotes? }`
- `GET /api/pharmacist/medications` — List pharmacy medication inventory
- `PATCH /api/pharmacist/medications/:id/stock` — Body: `{ stock }` (integer >= 0)

### Auth Module (`src/routes/auth.js` — Planned)
- `POST /api/auth/register` — Register patient / pharmacist / courier account
- `POST /api/auth/login` — Issue `httpOnly` JWT cookie
- `GET /api/auth/me` — Return active authenticated user

### Patient Module (`src/routes/patient.js` — Planned)
- `GET /api/patient/medications` — Search & filter OTC and Rx catalog
- `POST /api/patient/prescriptions` — Submit a new prescription for pharmacist verification
- `POST /api/patient/orders` — Checkout OTC items or pharmacist-approved Rx items

### Delivery Module (`src/routes/deliveries.js` — Planned)
- `GET /api/deliveries` — List delivery jobs for courier/pharmacist
- `PATCH /api/deliveries/:id/status` — Update live courier delivery milestone
