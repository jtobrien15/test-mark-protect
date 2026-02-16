const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const path = require('path');
const db = require('./database');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.use(session({
  secret: process.env.SESSION_SECRET || 'ymca-pool-session-key-change-in-production',
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: false,
    maxAge: 8 * 60 * 60 * 1000 // 8-hour session
  }
}));

// --- Middleware ---
const requireAdmin = (req, res, next) => {
  if (req.session && req.session.isAdmin) return next();
  res.status(401).json({ error: 'Unauthorized' });
};

const VALID_LEVELS = ['non-swimmer', 'beginner', 'swimmer'];

// --- Swimmer Routes ---

// Add a new swimmer (lifeguards can do this)
app.post('/api/swimmers', (req, res) => {
  const { name, age, level, initials, notes } = req.body;

  if (!name || !age || !level || !initials) {
    return res.status(400).json({ error: 'Name, age, level, and lifeguard initials are required.' });
  }
  if (!VALID_LEVELS.includes(level.toLowerCase())) {
    return res.status(400).json({ error: 'Level must be non-swimmer, beginner, or swimmer.' });
  }
  const ageNum = parseInt(age);
  if (isNaN(ageNum) || ageNum < 1) {
    return res.status(400).json({ error: 'Age must be a valid number.' });
  }
  if (ageNum >= 14) {
    return res.status(400).json({ error: 'Swimmers 14 and older do not need to be entered into Test–Mark–Protect.' });
  }
  const initialsClean = initials.trim().toUpperCase();
  if (initialsClean.length < 1 || initialsClean.length > 20) {
    return res.status(400).json({ error: 'Initials must be 1–20 letters.' });
  }

  try {
    const result = db.addSwimmer(name.trim(), ageNum, level.toLowerCase(), initialsClean, notes || '');
    res.json({ success: true, id: result.lastInsertRowid });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to save swimmer.' });
  }
});

// Search swimmers by name (lifeguards can do this)
app.get('/api/swimmers/search', (req, res) => {
  const { q } = req.query;
  if (!q || q.trim().length < 1) return res.json([]);
  try {
    const swimmers = db.searchSwimmers(q.trim());
    res.json(swimmers);
  } catch (err) {
    res.status(500).json({ error: 'Search failed.' });
  }
});

// Get all swimmers — admin only
app.get('/api/swimmers', requireAdmin, (_req, res) => {
  try {
    res.json(db.getAllSwimmers());
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch swimmers.' });
  }
});

// Get stats — admin only
app.get('/api/swimmers/stats', requireAdmin, (_req, res) => {
  try {
    res.json(db.getStats());
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch stats.' });
  }
});

// Update a swimmer — admin only
app.put('/api/swimmers/:id', requireAdmin, (req, res) => {
  const { name, age, level, initials, notes } = req.body;
  const id = parseInt(req.params.id);

  if (!name || !age || !level) {
    return res.status(400).json({ error: 'Name, age, and level are required.' });
  }
  if (!VALID_LEVELS.includes(level.toLowerCase())) {
    return res.status(400).json({ error: 'Invalid level.' });
  }

  try {
    const initialsClean = (initials || '').trim().toUpperCase();
    db.updateSwimmer(id, name.trim(), parseInt(age), level.toLowerCase(), initialsClean, notes || '');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update swimmer.' });
  }
});

// Delete a swimmer — admin only
app.delete('/api/swimmers/:id', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id);
  try {
    db.deleteSwimmer(id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete swimmer.' });
  }
});

// --- Export / Import Routes ---

function escCsv(val) {
  const s = String(val == null ? '' : val);
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

// Export all swimmers as CSV — admin only
app.get('/api/export', requireAdmin, (_req, res) => {
  try {
    const swimmers = db.getAllSwimmers();
    const headers = ['Name', 'Age', 'Level', 'Initials', 'Notes', 'Date Added'];
    const rows = swimmers.map(s => [s.name, s.age, s.level, s.initials, s.notes, s.created_at]);
    const csv = [headers, ...rows].map(row => row.map(escCsv).join(',')).join('\r\n');
    const date = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="swimmers-${date}.csv"`);
    res.send(csv);
  } catch (err) {
    res.status(500).json({ error: 'Export failed.' });
  }
});

// Import swimmers from CSV — admin only
// Accepts a JSON array of row objects (parsed on the client)
const LEVEL_MAP = {
  'non-swimmer': 'non-swimmer', 'non swimmer': 'non-swimmer', 'nonsw': 'non-swimmer', 'red': 'non-swimmer', 'red band': 'non-swimmer',
  'beginner': 'beginner', 'beg': 'beginner', 'yellow': 'beginner', 'yellow band': 'beginner',
  'swimmer': 'swimmer', 'swim': 'swimmer', 'green': 'swimmer', 'green band': 'swimmer'
};

app.post('/api/import', requireAdmin, (req, res) => {
  const { rows } = req.body;
  if (!Array.isArray(rows) || rows.length === 0) {
    return res.status(400).json({ error: 'No rows to import.' });
  }

  const validRows = [];
  const errors = [];

  rows.forEach((row, i) => {
    const lineNum = i + 2; // +2 because row 1 is the header
    const name = (row.name || '').trim();
    const level = LEVEL_MAP[(row.level || '').trim().toLowerCase()];
    const ageNum = row.age ? parseInt(row.age) : 0;
    const initialsRaw = (row.initials || 'IMP').trim().toUpperCase().replace(/[^A-Z]/g, '');
    const initials = initialsRaw.slice(0, 5) || 'IMP';
    const notes = (row.notes || '').trim();
    const createdAt = row.created_at || null;

    if (!name)   { errors.push({ row: lineNum, msg: 'Name is required.' }); return; }
    if (!level)  { errors.push({ row: lineNum, msg: `Level "${row.level}" is not recognized. Use non-swimmer, beginner, or swimmer (or red, yellow, green).` }); return; }
    if (row.age && !isNaN(ageNum) && ageNum >= 14) {
      errors.push({ row: lineNum, msg: `Age ${ageNum}: swimmers 14 and older do not need to be entered.` }); return;
    }

    validRows.push({ name, age: ageNum, level, initials, notes, createdAt, lineNum });
  });

  try {
    const result = db.batchAddSwimmers(validRows);
    result.errors.forEach(e => {
      errors.push({ row: validRows[e.index]?.lineNum ?? '?', msg: e.msg });
    });
    res.json({ imported: result.imported, errors });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Import failed.' });
  }
});

// --- Admin Auth Routes ---

app.post('/api/admin/login', (req, res) => {
  const { password } = req.body;
  const admin = db.getAdmin();

  if (!admin) return res.status(500).json({ error: 'Admin not configured.' });

  const valid = bcrypt.compareSync(password, admin.password_hash);
  if (valid) {
    req.session.isAdmin = true;
    res.json({ success: true });
  } else {
    res.status(401).json({ error: 'Incorrect password.' });
  }
});

app.post('/api/admin/logout', (req, res) => {
  req.session.destroy();
  res.json({ success: true });
});

app.get('/api/admin/check', (req, res) => {
  res.json({ isAdmin: !!(req.session && req.session.isAdmin) });
});

app.post('/api/admin/change-password', requireAdmin, (req, res) => {
  const { newPassword } = req.body;
  if (!newPassword || newPassword.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }
  const hash = bcrypt.hashSync(newPassword, 10);
  db.updateAdminPassword(hash);
  res.json({ success: true });
});

// Serve admin page
app.get('/admin', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// Remove swimmers who were added more than 1 year ago
function runExpiry() {
  const removed = db.deleteExpiredSwimmers();
  if (removed > 0) console.log(`Removed ${removed} expired swimmer(s) (added more than 1 year ago — re-test required).`);
}

// Wait for DB to initialize before accepting requests
db.init().then(() => {
  runExpiry(); // clean up on startup
  setInterval(runExpiry, 24 * 60 * 60 * 1000); // then once per day

  app.listen(PORT, () => {
    console.log(`\nTest–Mark–Protect is running at http://localhost:${PORT}`);
    console.log(`Admin dashboard: http://localhost:${PORT}/admin`);
    console.log(`Default admin password: ymca1234  <-- change this after first login!\n`);
  });
}).catch(err => {
  console.error('Failed to initialize database:', err);
  process.exit(1);
});
