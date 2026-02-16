const initSqlJs = require('sql.js');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');

const DB_FILE = path.join(__dirname, 'swimmers.db');

let db;

// Persist database to disk after every write
function save() {
  const data = db.export();
  fs.writeFileSync(DB_FILE, Buffer.from(data));
}

// Initialize synchronously-ish via a top-level async init
async function init() {
  const SQL = await initSqlJs();

  if (fs.existsSync(DB_FILE)) {
    const fileBuffer = fs.readFileSync(DB_FILE);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS swimmers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      age INTEGER NOT NULL DEFAULT 0,
      level TEXT NOT NULL,
      initials TEXT NOT NULL DEFAULT '',
      notes TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin (
      id INTEGER PRIMARY KEY,
      password_hash TEXT NOT NULL
    );
  `);

  // Migration: add initials column to existing databases that predate this field
  try {
    db.run("ALTER TABLE swimmers ADD COLUMN initials TEXT NOT NULL DEFAULT ''");
    save();
  } catch (_) {
    // Column already exists — no action needed
  }

  // Seed default admin if not set
  const rows = db.exec("SELECT id FROM admin WHERE id = 1");
  if (!rows || rows.length === 0) {
    const hash = bcrypt.hashSync('ymca1234', 10);
    db.run('INSERT INTO admin (id, password_hash) VALUES (1, ?)', [hash]);
    save();
    console.log('Default admin password set to: ymca1234  (change this after first login)');
  }
}

// Helper: run a query and return all rows as objects
function all(sql, params = []) {
  const result = db.exec(sql, params);
  if (!result || result.length === 0) return [];
  const { columns, values } = result[0];
  return values.map(row => {
    const obj = {};
    columns.forEach((col, i) => { obj[col] = row[i]; });
    return obj;
  });
}

// Helper: run a query and return first row as object
function get(sql, params = []) {
  return all(sql, params)[0] || null;
}

// Helper: run a write query, save to disk, return lastInsertRowid
function run(sql, params = []) {
  db.run(sql, params);
  const id = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
  save();
  return id;
}

module.exports = {
  init,

  addSwimmer(name, age, level, initials, notes = '', createdAt = null) {
    const id = createdAt
      ? run('INSERT INTO swimmers (name, age, level, initials, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)',
            [name, age ?? 0, level, initials, notes, createdAt])
      : run('INSERT INTO swimmers (name, age, level, initials, notes) VALUES (?, ?, ?, ?, ?)',
            [name, age ?? 0, level, initials, notes]);
    return { lastInsertRowid: id };
  },

  // Bulk insert — single transaction, single disk write
  batchAddSwimmers(rows) {
    let imported = 0;
    const errors = [];
    db.run('BEGIN TRANSACTION');
    rows.forEach((row, idx) => {
      try {
        if (row.createdAt) {
          db.run(
            'INSERT INTO swimmers (name, age, level, initials, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)',
            [row.name, row.age, row.level, row.initials, row.notes, row.createdAt]
          );
        } else {
          db.run(
            'INSERT INTO swimmers (name, age, level, initials, notes) VALUES (?, ?, ?, ?, ?)',
            [row.name, row.age, row.level, row.initials, row.notes]
          );
        }
        imported++;
      } catch (err) {
        errors.push({ index: idx, msg: err.message });
      }
    });
    db.run('COMMIT');
    save();
    return { imported, errors };
  },

  searchSwimmers(query) {
    return all(
      "SELECT * FROM swimmers WHERE name LIKE ? ORDER BY name ASC LIMIT 30",
      [`%${query}%`]
    );
  },

  getAllSwimmers() {
    return all('SELECT * FROM swimmers ORDER BY name ASC');
  },

  getSwimmerById(id) {
    return get('SELECT * FROM swimmers WHERE id = ?', [id]);
  },

  updateSwimmer(id, name, age, level, initials, notes = '') {
    db.run(
      "UPDATE swimmers SET name = ?, age = ?, level = ?, initials = ?, notes = ?, updated_at = datetime('now') WHERE id = ?",
      [name, age, level, initials, notes, id]
    );
    save();
  },

  deleteSwimmer(id) {
    db.run('DELETE FROM swimmers WHERE id = ?', [id]);
    save();
  },

  getStats() {
    const total = get('SELECT COUNT(*) as count FROM swimmers')?.count || 0;
    const byLevel = all("SELECT level, COUNT(*) as count FROM swimmers GROUP BY level");
    return { total, byLevel };
  },

  getAdmin() {
    return get('SELECT * FROM admin WHERE id = 1');
  },

  updateAdminPassword(hash) {
    db.run('UPDATE admin SET password_hash = ? WHERE id = 1', [hash]);
    save();
  },

  // Remove swimmers added more than 1 year ago — returns count of deleted rows
  deleteExpiredSwimmers() {
    db.run("DELETE FROM swimmers WHERE created_at < datetime('now', '-1 year')");
    const count = db.getRowsModified();
    if (count > 0) save();
    return count;
  }
};
