const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const { DatabaseSync } = require('node:sqlite');
const { PHARMACY_HUB } = require('./geo');

function seedInitialData(db) {
  const medCount = db.prepare('SELECT COUNT(*) AS count FROM medications').get().count;
  if (medCount > 0) return;

  const passwordHash = bcrypt.hashSync('password123', 8);

  const insertUser = db.prepare(`
    INSERT INTO users (name, email, password_hash, role, license_number)
    VALUES (?, ?, ?, ?, ?)
  `);
  const insertMed = db.prepare(`
    INSERT INTO medications (name, generic_name, dosage, category, price_cents, stock, requires_rx)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertRx = db.prepare(`
    INSERT INTO prescriptions (patient_id, medication_id, patient_name, prescriber_name, rx_code, notes, status, pharmacist_notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN');
  try {
    const patientId = Number(
      insertUser.run('Kwame Mensah', 'kwame@medidrop.local', passwordHash, 'patient', null)
        .lastInsertRowid
    );
    insertUser.run(
      'Dr. Nadia Osei',
      'nadia.rx@medidrop.local',
      passwordHash,
      'pharmacist',
      'PHARM-GH-4821'
    );
    insertUser.run('Tunde Adeyemi', 'tunde.courier@medidrop.local', passwordHash, 'courier', null);

    const amoxId = Number(
      insertMed.run('Amoxicillin Capsules', 'Amoxicillin', '500 mg (21 caps)', 'Antibiotics', 1450, 40, 1)
        .lastInsertRowid
    );
    const metforminId = Number(
      insertMed.run('Metformin ER Tablets', 'Metformin HCl', '500 mg (30 tabs)', 'Diabetes Care', 1800, 55, 1)
        .lastInsertRowid
    );
    const lisinoprilId = Number(
      insertMed.run('Lisinopril Tablets', 'Lisinopril', '10 mg (30 tabs)', 'Cardiovascular', 1200, 32, 1)
        .lastInsertRowid
    );
    insertMed.run('Ibuprofen Caplets', 'Ibuprofen', '200 mg (50 caps)', 'Pain Relief', 850, 90, 0);
    insertMed.run('Cetirizine Allergy Relief', 'Cetirizine HCl', '10 mg (30 tabs)', 'Allergy', 950, 65, 0);

    insertRx.run(
      patientId,
      amoxId,
      'Kwame Mensah',
      'Dr. Hannah Boateng',
      'RX-2026-1041',
      'Take one capsule every 8 hours for 7 days.',
      'pending',
      ''
    );
    insertRx.run(
      patientId,
      metforminId,
      'Kwame Mensah',
      'Dr. Samuel Kofi',
      'RX-2026-1042',
      'Once daily with evening meal. 1 refill authorized.',
      'pending',
      ''
    );
    insertRx.run(
      patientId,
      lisinoprilId,
      'Ama Darko',
      'Dr. Hannah Boateng',
      'RX-2026-1038',
      'Once daily in the morning.',
      'approved',
      'Dosage and prescriber license verified.'
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Initialize MEDIDROP SQLite database schema and starter seed data.
 * @param {string} [dbPath]
 * @returns {DatabaseSync}
 */
function initDatabase(dbPath) {
  const defaultPath = process.env.NETLIFY
    ? path.join(os.tmpdir(), 'medidrop.db')
    : path.join(__dirname, '..', 'data', 'medidrop.db');
  const resolvedPath = dbPath || process.env.DB_PATH || defaultPath;

  if (resolvedPath !== ':memory:') {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new DatabaseSync(resolvedPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (resolvedPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'patient' CHECK (role IN ('patient', 'pharmacist', 'courier')),
      license_number TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS medications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      generic_name TEXT NOT NULL,
      dosage TEXT NOT NULL,
      category TEXT NOT NULL,
      price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
      stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
      requires_rx INTEGER NOT NULL DEFAULT 0 CHECK (requires_rx IN (0, 1)),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS prescriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER,
      medication_id INTEGER NOT NULL,
      patient_name TEXT NOT NULL,
      prescriber_name TEXT NOT NULL,
      rx_code TEXT NOT NULL UNIQUE,
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'dispensed')),
      pharmacist_notes TEXT NOT NULL DEFAULT '',
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (patient_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (medication_id) REFERENCES medications(id)
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER NOT NULL,
      prescription_id INTEGER,
      delivery_address TEXT NOT NULL,
      total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
      status TEXT NOT NULL DEFAULT 'pending_rx' CHECK (status IN ('pending_rx', 'preparing', 'out_for_delivery', 'delivered')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (patient_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (prescription_id) REFERENCES prescriptions(id)
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      medication_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (medication_id) REFERENCES medications(id)
    );

    CREATE TABLE IF NOT EXISTS deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL UNIQUE,
      courier_id INTEGER,
      status TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned', 'picked_up', 'in_transit', 'delivered')),
      pharmacy_lat REAL NOT NULL DEFAULT ${PHARMACY_HUB.lat},
      pharmacy_lng REAL NOT NULL DEFAULT ${PHARMACY_HUB.lng},
      courier_lat REAL NOT NULL DEFAULT ${PHARMACY_HUB.lat},
      courier_lng REAL NOT NULL DEFAULT ${PHARMACY_HUB.lng},
      dest_lat REAL NOT NULL DEFAULT 5.5785,
      dest_lng REAL NOT NULL DEFAULT -0.1842,
      eta_minutes INTEGER NOT NULL DEFAULT 10,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (courier_id) REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  const existingCols = new Set(
    db.prepare('PRAGMA table_info(deliveries)').all().map((c) => c.name)
  );
  const migrations = [
    ['pharmacy_lat', `REAL NOT NULL DEFAULT ${PHARMACY_HUB.lat}`],
    ['pharmacy_lng', `REAL NOT NULL DEFAULT ${PHARMACY_HUB.lng}`],
    ['courier_lat', `REAL NOT NULL DEFAULT ${PHARMACY_HUB.lat}`],
    ['courier_lng', `REAL NOT NULL DEFAULT ${PHARMACY_HUB.lng}`],
    ['dest_lat', 'REAL NOT NULL DEFAULT 5.5785'],
    ['dest_lng', 'REAL NOT NULL DEFAULT -0.1842'],
    ['eta_minutes', 'INTEGER NOT NULL DEFAULT 10'],
  ];
  for (const [col, def] of migrations) {
    if (!existingCols.has(col)) {
      db.exec(`ALTER TABLE deliveries ADD COLUMN ${col} ${def};`);
    }
  }

  seedInitialData(db);
  return db;
}

module.exports = { initDatabase };
