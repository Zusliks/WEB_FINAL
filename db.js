const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const file = process.env.DB_FILE || path.join(__dirname, 'school.db');
// check first, opening makes the file
const isNew = !fs.existsSync(file);
const db = new DatabaseSync(file);

// off by default in sqlite
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS subjects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    teacher TEXT
  );

  CREATE TABLE IF NOT EXISTS works (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subject_id INTEGER NOT NULL REFERENCES subjects(id),
    title TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('homework', 'test', 'project')),
    due_date TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1))
  );

  CREATE TABLE IF NOT EXISTS grades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
    value INTEGER NOT NULL CHECK (typeof(value) = 'integer' AND value BETWEEN 1 AND 10),
    graded_on TEXT NOT NULL,
    note TEXT
  );
`);

// today + n days
function daysFromToday(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

if (isNew) {
  const addSubject = db.prepare('INSERT INTO subjects (name, teacher) VALUES (?, ?)');
  const addWork = db.prepare('INSERT INTO works (subject_id, title, type, due_date, done) VALUES (?, ?, ?, ?, ?)');
  const addGrade = db.prepare('INSERT INTO grades (work_id, value, graded_on, note) VALUES (?, ?, ?, ?)');

  const dbs = addSubject.run('Datubāzes', 'I. Kalniņa').lastInsertRowid;
  const prog = addSubject.run('Programmēšana', 'J. Ozols').lastInsertRowid;
  const eng = addSubject.run('Angļu valoda', 'L. Bērziņa').lastInsertRowid;
  const math = addSubject.run('Matemātika', 'A. Liepa').lastInsertRowid;

  let w = addWork.run(dbs, 'ER diagramma bibliotēkai', 'homework', daysFromToday(-10), 1).lastInsertRowid;
  addGrade.run(w, 4, daysFromToday(-8), 'aizmirsu sasaistes');
  addGrade.run(w, 7, daysFromToday(-3), 'labojums');

  addWork.run(dbs, 'SQL vaicājumu kontroldarbs', 'test', daysFromToday(6), 0);
  addWork.run(prog, 'WEB CRUD projekts', 'project', daysFromToday(12), 0);
  addWork.run(prog, 'JavaScript masīvi', 'homework', daysFromToday(-2), 0);

  w = addWork.run(prog, 'Python cikli', 'homework', daysFromToday(-14), 1).lastInsertRowid;
  addGrade.run(w, 8, daysFromToday(-12), null);

  w = addWork.run(eng, 'Essay: my future job', 'homework', daysFromToday(-6), 1).lastInsertRowid;
  addGrade.run(w, 9, daysFromToday(-4), null);

  w = addWork.run(eng, 'Vārdu tests, 5. nodaļa', 'test', daysFromToday(-9), 1).lastInsertRowid;
  addGrade.run(w, 8, daysFromToday(-9), null);

  w = addWork.run(math, 'Atvasinājumi', 'test', daysFromToday(-5), 1).lastInsertRowid;
  addGrade.run(w, 6, daysFromToday(-5), null);

  addWork.run(math, 'Mājasdarbs, 112. lpp', 'homework', daysFromToday(3), 0);
}

module.exports = { db, daysFromToday };
