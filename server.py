"""
RFID Access Control — Web App Backend
Flask + SQLite with REST API + SPA frontend + Reset endpoints.

ESP endpoint (unchanged):
    GET /check_uid?uid=XXX  ->  "GRANTED" / "DENIED"
"""

from flask import Flask, request, jsonify, render_template, g
import sqlite3
import datetime
import os

app = Flask(__name__, static_folder='static', template_folder='templates')
DATABASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'access_control.db')


# ============ Database ============
def get_db():
    db = getattr(g, '_database', None)
    if db is None:
        db = g._database = sqlite3.connect(DATABASE)
        db.row_factory = sqlite3.Row
    return db


@app.teardown_appcontext
def close_connection(exception):
    db = getattr(g, '_database', None)
    if db is not None:
        db.close()


def init_db():
    with app.app_context():
        db = get_db()
        db.executescript('''
            CREATE TABLE IF NOT EXISTS users (
                uid          TEXT PRIMARY KEY,
                name         TEXT,
                authorized   INTEGER DEFAULT 1,
                created_at   TEXT,
                last_access  TEXT
            );
            CREATE TABLE IF NOT EXISTS logs (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                uid        TEXT,
                name       TEXT,
                timestamp  TEXT,
                result     TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_logs_ts ON logs(timestamp);
        ''')
        db.commit()
        print(f"[DB] Ready at: {DATABASE}")


# ============ ESP-compatible endpoint ============
@app.route('/check_uid')
def check_uid():
    uid = request.args.get('uid', '').upper().strip()
    if not uid:
        return "DENIED"

    db = get_db()
    row = db.execute(
        'SELECT name, authorized FROM users WHERE uid = ?', (uid,)
    ).fetchone()

    if row is None:
        result, name = "DENIED", "Unknown"
    elif row['authorized'] == 1:
        result, name = "GRANTED", row['name']
    else:
        result, name = "DENIED", row['name'] + " (revoked)"

    ts = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    db.execute(
        'INSERT INTO logs (uid, name, timestamp, result) VALUES (?, ?, ?, ?)',
        (uid, name, ts, result)
    )
    if row is not None:
        db.execute('UPDATE users SET last_access = ? WHERE uid = ?', (ts, uid))
    db.commit()

    print(f"[{ts}] UID={uid:<18} name={name:<22} -> {result}")
    return result


# ============ Stats ============
@app.route('/api/stats')
def api_stats():
    db = get_db()
    today = datetime.date.today().strftime("%Y-%m-%d")
    return jsonify({
        'total_users':   db.execute('SELECT COUNT(*) FROM users').fetchone()[0],
        'active_users':  db.execute('SELECT COUNT(*) FROM users WHERE authorized=1').fetchone()[0],
        'granted_today': db.execute(
            "SELECT COUNT(*) FROM logs WHERE result='GRANTED' AND timestamp LIKE ?",
            (today + "%",)).fetchone()[0],
        'denied_today':  db.execute(
            "SELECT COUNT(*) FROM logs WHERE result='DENIED' AND timestamp LIKE ?",
            (today + "%",)).fetchone()[0],
        'total_logs':    db.execute('SELECT COUNT(*) FROM logs').fetchone()[0],
    })


# ============ Users CRUD ============
@app.route('/api/users', methods=['GET'])
def api_list_users():
    db = get_db()
    rows = db.execute('SELECT * FROM users ORDER BY created_at DESC').fetchall()
    return jsonify([dict(r) for r in rows])


@app.route('/api/users', methods=['POST'])
def api_add_user():
    data = request.get_json(silent=True) or {}
    uid  = (data.get('uid') or '').upper().strip()
    name = (data.get('name') or '').strip()
    if not uid or not name:
        return jsonify({'error': 'Both UID and name are required'}), 400
    if len(uid) < 4 or len(uid) > 32:
        return jsonify({'error': 'UID must be 4–32 characters'}), 400

    db = get_db()
    now = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    exists = db.execute('SELECT 1 FROM users WHERE uid=?', (uid,)).fetchone()
    db.execute(
        'INSERT OR REPLACE INTO users (uid, name, authorized, created_at) VALUES (?, ?, 1, ?)',
        (uid, name, now)
    )
    db.commit()
    return jsonify({'ok': True, 'uid': uid, 'name': name,
                    'updated': bool(exists)})


@app.route('/api/users/<uid>', methods=['PUT'])
def api_update_user(uid):
    uid = uid.upper()
    data = request.get_json(silent=True) or {}
    db = get_db()

    if 'authorized' in data:
        db.execute('UPDATE users SET authorized=? WHERE uid=?',
                   (1 if data['authorized'] else 0, uid))
    if 'name' in data:
        db.execute('UPDATE users SET name=? WHERE uid=?',
                   (data['name'].strip(), uid))
    db.commit()
    return jsonify({'ok': True})


@app.route('/api/users/<uid>', methods=['DELETE'])
def api_delete_user(uid):
    db = get_db()
    db.execute('DELETE FROM users WHERE uid=?', (uid.upper(),))
    db.commit()
    return jsonify({'ok': True})


# ============ Logs ============
@app.route('/api/logs')
def api_logs():
    try:
        limit = max(1, min(int(request.args.get('limit', 100)), 500))
    except ValueError:
        limit = 100
    db = get_db()
    rows = db.execute(
        'SELECT * FROM logs ORDER BY id DESC LIMIT ?', (limit,)
    ).fetchall()
    return jsonify([dict(r) for r in rows])


@app.route('/api/recent_unknown')
def api_recent_unknown():
    """Recently scanned UIDs that are NOT registered — for quick-add."""
    db = get_db()
    rows = db.execute('''
        SELECT l.uid, MAX(l.timestamp) AS last_seen
        FROM logs l
        LEFT JOIN users u ON l.uid = u.uid
        WHERE l.result = 'DENIED' AND u.uid IS NULL
        GROUP BY l.uid
        ORDER BY last_seen DESC
        LIMIT 10
    ''').fetchall()
    return jsonify([dict(r) for r in rows])


# ============ RESET endpoints ============
@app.route('/api/reset/logs', methods=['POST'])
def reset_logs():
    """Delete all access logs. Keeps users, clears their last_access."""
    db = get_db()
    db.execute('DELETE FROM logs')
    try:
        db.execute("DELETE FROM sqlite_sequence WHERE name='logs'")
    except sqlite3.OperationalError:
        pass
    db.execute('UPDATE users SET last_access = NULL')
    db.commit()
    print("[RESET] All logs cleared")
    return jsonify({'ok': True, 'cleared': 'logs'})


@app.route('/api/reset/users', methods=['POST'])
def reset_users():
    """Delete all registered users. Keeps logs as history."""
    db = get_db()
    db.execute('DELETE FROM users')
    db.commit()
    print("[RESET] All users cleared")
    return jsonify({'ok': True, 'cleared': 'users'})


@app.route('/api/reset/all', methods=['POST'])
def reset_all():
    """Factory reset — wipes users AND logs."""
    db = get_db()
    db.execute('DELETE FROM logs')
    db.execute('DELETE FROM users')
    try:
        db.execute("DELETE FROM sqlite_sequence WHERE name='logs'")
    except sqlite3.OperationalError:
        pass
    db.commit()
    print("[RESET] FACTORY RESET — all data cleared")
    return jsonify({'ok': True, 'cleared': 'all'})


# ============ SPA route ============
@app.route('/')
def index():
    return render_template('index.html')


# ============ Main ============
if __name__ == '__main__':
    init_db()
    print("=" * 60)
    print("  RFID Access Control — Web App")
    print("=" * 60)
    print("  Open in browser:  http://localhost:5000")
    print("  ESP endpoint:     GET /check_uid?uid=XXXX  (unchanged)")
    print("=" * 60)
    app.run(host='0.0.0.0', port=5000, debug=False, use_reloader=False)