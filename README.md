# Test–Mark–Protect

Pool deck swimmer tracking app for the **Test–Mark–Protect** program.
Lifeguards use a phone or tablet to log swimmers; a separate password-protected admin dashboard handles records management.

---

## Quick Start

### Prerequisites
- [Node.js](https://nodejs.org) v18 or newer

### Install & Run

```bash
cd test-mark-protect
npm install
npm start
```

The app starts at **http://localhost:3000**
The admin dashboard is at **http://localhost:3000/admin**

---

## Default Admin Password

| URL      | Default Password |
|----------|-----------------|
| `/admin` | `ymca1234`      |

**Change the admin password immediately after first login.**
Admin Dashboard → Change Password button

---

## Features

### Lifeguard Interface (`/`)
- **Add Swimmer** — enter name, age, and swimming level; saves to database
- **Find Swimmer** — live search by name, shows wristband color and level

### Admin Dashboard (`/admin`)
- View, search, and filter all swimmer records
- Edit or delete individual records
- View totals by level (Non-Swimmer / Beginner / Swimmer)
- Export all records to a CSV file
- Import records in bulk from a CSV file
- Change the admin password

### Automatic Expiry
Swimmer records are automatically deleted 1 year after they were added. This prompts annual re-testing as required by the Test–Mark–Protect program. The cleanup runs when the server starts and once per day while running.

### Swimming Levels

| Level       | Band   | Shape    | Requirement                            |
|-------------|--------|----------|----------------------------------------|
| Non-Swimmer | Red    | Square   | Under 7, has not passed the swim test  |
| Beginner    | Yellow | Triangle | Age 7+, has not passed the swim test   |
| Swimmer     | Green  | Circle   | Any age, passed the 25-yard swim test  |

---

## Deployment

### Option A: Raspberry Pi on the facility network (recommended)

A Raspberry Pi 4 or 5 with a USB SSD works well as a low-cost, always-on server.
A small UPS protects against power outages.

```bash
# Install PM2 to keep the app running and auto-start on boot
sudo npm install -g pm2
pm2 start server.js --name swimmer-tracker
pm2 startup systemd    # follow the printed command
pm2 save
```

Lifeguards and admins connect from any device on the same WiFi:
`http://<pi-ip-address>:3000`

Find the Pi's IP with: `hostname -I`

### Option B: Any always-on computer

Same PM2 setup above works on any Mac, Windows (with WSL), or Linux machine.

### Option C: Cloud hosting (Railway.app)

1. Push the project to a GitHub repository
2. Connect the repo on [railway.app](https://railway.app) and deploy
3. Add a **Volume** mounted at `/app` so `swimmers.db` persists across deploys
4. Set environment variables (see below)

---

## Environment Variables

| Variable         | Required | Description                                      |
|------------------|----------|--------------------------------------------------|
| `SESSION_SECRET` | Yes (prod) | Random string used to sign session cookies. Set this to something long and random in production. |
| `PORT`           | No       | Port to listen on. Defaults to `3000`.           |

For Pi/local deployment, set it when starting with PM2 by creating an ecosystem file:

**ecosystem.config.js** (create this in the project folder):
```js
module.exports = {
  apps: [{
    name: 'swimmer-tracker',
    script: 'server.js',
    env: {
      SESSION_SECRET: 'replace-this-with-a-long-random-string',
      PORT: 3000
    }
  }]
};
```

Then start with:
```bash
pm2 start ecosystem.config.js
pm2 startup systemd   # follow the printed command
pm2 save
```

---

## Data & Backups

Swimmer records are stored in `swimmers.db` (SQLite) in the project folder.
**Back this file up regularly.**

Example cron job to back up daily and keep 14 days of history:
```
0 3 * * * cp /path/to/test-mark-protect/swimmers.db /path/to/backups/swimmers-$(date +\%Y\%m\%d).db
0 3 * * * find /path/to/backups -name "swimmers-*.db" -mtime +14 -delete
```

---

## Project Structure

```
test-mark-protect/
├── server.js          — Express server & API routes
├── database.js        — SQLite setup & all database queries
├── package.json
└── public/
    ├── index.html     — Lifeguard / pool deck interface
    ├── admin.html     — Administrator dashboard
    ├── style.css      — Shared styles
    └── Y_logo.png     — YMCA logo (used in both page headers)
```

`swimmers.db` is created automatically on first run and is excluded from version control.
