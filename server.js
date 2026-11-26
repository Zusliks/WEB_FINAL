const path = require('node:path');
const express = require('express');
const { db, daysFromToday } = require('./db');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, 'public')));

// 2026-11-26 to 26.11.2026
app.locals.fmtDate = (d) => d.split('-').reverse().join('.');

const TYPES = { homework: 'Mājasdarbs', test: 'Pārbaudes darbs', project: 'Projekts' };
app.locals.TYPES = TYPES;

// js turns feb 31 into march 3 so it wont match
function isDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}

// only digits, /subjects/abc is null
function getId(req) {
  return /^\d+$/.test(req.params.id) ? Number(req.params.id) : null;
}

function notFound(res) {
  res.status(404).render('404');
}

// same field sent twice comes as array, so make it empty
function text(v) {
  return typeof v === 'string' ? v.trim() : '';
}

// only newest grade counts, labojums replaces the old one
function averages() {
  return db.prepare(`
    SELECT s.id, s.name, s.teacher, ROUND(AVG(g.value), 1) AS avg
    FROM subjects s
    LEFT JOIN works w ON w.subject_id = s.id
    LEFT JOIN grades g ON g.work_id = w.id
      AND g.id = (SELECT g2.id FROM grades g2
                  WHERE g2.work_id = w.id
                  ORDER BY g2.graded_on DESC, g2.id DESC
                  LIMIT 1)
    GROUP BY s.id
    ORDER BY s.name
  `).all();
}

app.get('/', (req, res) => {
  // next 2 weeks + overdue
  const due = db.prepare(`
    SELECT w.*, s.name AS subject, w.due_date < date('now', 'localtime') AS overdue
    FROM works w
    JOIN subjects s ON s.id = w.subject_id
    WHERE w.done = 0 AND w.due_date <= date('now', 'localtime', '+14 days')
    ORDER BY w.due_date
  `).all();
  res.render('home', { due, subjects: averages() });
});

function validateSubject(body = {}, id = null) {
  const values = {
    name: text(body.name),
    teacher: text(body.teacher),
  };
  const errors = {};

  if (!values.name) errors.name = 'Nosaukums ir obligāts';
  else if (values.name.length > 50) errors.name = 'Nosaukums var būt līdz 50 simboliem';
  else {
    const same = db.prepare('SELECT id FROM subjects WHERE name = ? AND id != ?').get(values.name, id ?? 0);
    if (same) errors.name = 'Šāds priekšmets jau ir';
  }
  if (values.teacher.length > 50) errors.teacher = 'Skolotāja vārds var būt līdz 50 simboliem';

  return { errors, values };
}

app.get('/subjects/new', (req, res) => {
  res.render('subject-form', { id: null, values: {}, errors: {} });
});

app.post('/subjects', (req, res) => {
  const { errors, values } = validateSubject(req.body);
  if (Object.keys(errors).length) {
    return res.status(400).render('subject-form', { id: null, values, errors });
  }
  const r = db.prepare('INSERT INTO subjects (name, teacher) VALUES (?, ?)').run(values.name, values.teacher || null);
  res.redirect(`/subjects/${r.lastInsertRowid}`);
});

app.get('/subjects/:id', (req, res) => {
  const id = getId(req);
  const subject = id && averages().find((s) => s.id === id);
  if (!subject) return notFound(res);

  // works + newest grade
  const works = db.prepare(`
    SELECT w.*,
      (SELECT g.value FROM grades g WHERE g.work_id = w.id
       ORDER BY g.graded_on DESC, g.id DESC LIMIT 1) AS grade
    FROM works w
    WHERE w.subject_id = ?
    ORDER BY w.due_date DESC
  `).all(id);
  res.render('subject', { subject, works, msg: req.query.msg });
});

app.get('/subjects/:id/edit', (req, res) => {
  const subject = db.prepare('SELECT * FROM subjects WHERE id = ?').get(getId(req));
  if (!subject) return notFound(res);
  res.render('subject-form', { id: subject.id, values: subject, errors: {} });
});

app.post('/subjects/:id/edit', (req, res) => {
  const subject = db.prepare('SELECT * FROM subjects WHERE id = ?').get(getId(req));
  if (!subject) return notFound(res);

  const { errors, values } = validateSubject(req.body, subject.id);
  if (Object.keys(errors).length) {
    return res.status(400).render('subject-form', { id: subject.id, values, errors });
  }
  db.prepare('UPDATE subjects SET name = ?, teacher = ? WHERE id = ?').run(values.name, values.teacher || null, subject.id);
  res.redirect(`/subjects/${subject.id}`);
});

app.post('/subjects/:id/delete', (req, res) => {
  const subject = db.prepare('SELECT * FROM subjects WHERE id = ?').get(getId(req));
  if (!subject) return notFound(res);

  // dont delete if it still has works
  const works = db.prepare('SELECT COUNT(*) AS n FROM works WHERE subject_id = ?').get(subject.id).n;
  if (works > 0) return res.redirect(`/subjects/${subject.id}?msg=has-works`);

  db.prepare('DELETE FROM subjects WHERE id = ?').run(subject.id);
  res.redirect('/');
});

function validateWork(body = {}) {
  const values = {
    subject_id: Number(text(body.subject_id)),
    title: text(body.title),
    type: text(body.type),
    due_date: text(body.due_date),
  };
  const errors = {};

  const subject = db.prepare('SELECT id FROM subjects WHERE id = ?').get(values.subject_id || 0);
  if (!subject) errors.subject_id = 'Izvēlies priekšmetu';
  if (!values.title) errors.title = 'Nosaukums ir obligāts';
  else if (values.title.length > 100) errors.title = 'Nosaukums var būt līdz 100 simboliem';
  // hasOwn bc TYPES['constructor'] exists too
  if (!Object.hasOwn(TYPES, values.type)) errors.type = 'Nepareizs darba veids';
  if (!isDate(values.due_date)) errors.due_date = 'Nepareizs datums';

  return { errors, values };
}

function workForm(res, status, id, values, errors) {
  const subjects = db.prepare('SELECT id, name FROM subjects ORDER BY name').all();
  res.status(status).render('work-form', { id, values, errors, subjects });
}

app.get('/works/new', (req, res) => {
  workForm(res, 200, null, { subject_id: Number(req.query.subject), type: 'homework' }, {});
});

app.post('/works', (req, res) => {
  const { errors, values } = validateWork(req.body);
  if (Object.keys(errors).length) return workForm(res, 400, null, values, errors);

  const r = db.prepare('INSERT INTO works (subject_id, title, type, due_date) VALUES (?, ?, ?, ?)')
    .run(values.subject_id, values.title, values.type, values.due_date);
  res.redirect(`/works/${r.lastInsertRowid}`);
});

// used again when the grade form has errors
function workPage(res, status, work, values, errors) {
  // first one counts
  const grades = db.prepare('SELECT * FROM grades WHERE work_id = ? ORDER BY graded_on DESC, id DESC').all(work.id);
  res.status(status).render('work', { work, grades, values, errors });
}

function findWork(id) {
  return db.prepare(`
    SELECT w.*, s.name AS subject
    FROM works w JOIN subjects s ON s.id = w.subject_id
    WHERE w.id = ?
  `).get(id);
}

app.get('/works/:id', (req, res) => {
  const work = findWork(getId(req));
  if (!work) return notFound(res);
  workPage(res, 200, work, { graded_on: daysFromToday(0) }, {});
});

app.get('/works/:id/edit', (req, res) => {
  const work = db.prepare('SELECT * FROM works WHERE id = ?').get(getId(req));
  if (!work) return notFound(res);
  workForm(res, 200, work.id, work, {});
});

app.post('/works/:id/edit', (req, res) => {
  const work = db.prepare('SELECT * FROM works WHERE id = ?').get(getId(req));
  if (!work) return notFound(res);

  const { errors, values } = validateWork(req.body);
  if (Object.keys(errors).length) return workForm(res, 400, work.id, values, errors);

  db.prepare('UPDATE works SET subject_id = ?, title = ?, type = ?, due_date = ? WHERE id = ?')
    .run(values.subject_id, values.title, values.type, values.due_date, work.id);
  res.redirect(`/works/${work.id}`);
});

app.post('/works/:id/done', (req, res) => {
  const work = db.prepare('SELECT * FROM works WHERE id = ?').get(getId(req));
  if (!work) return notFound(res);

  db.prepare('UPDATE works SET done = 1 - done WHERE id = ?').run(work.id);
  // home button sends from=home
  res.redirect(req.body?.from === 'home' ? '/' : `/works/${work.id}`);
});

app.post('/works/:id/delete', (req, res) => {
  const work = db.prepare('SELECT * FROM works WHERE id = ?').get(getId(req));
  if (!work) return notFound(res);

  // cascade deletes the grades too
  db.prepare('DELETE FROM works WHERE id = ?').run(work.id);
  res.redirect(`/subjects/${work.subject_id}`);
});

function validateGrade(body = {}) {
  const values = {
    value: text(body.value),
    graded_on: text(body.graded_on),
    note: text(body.note),
  };
  const errors = {};

  const n = Number(values.value);
  if (!Number.isInteger(n) || n < 1 || n > 10) errors.value = 'Atzīme ir no 1 līdz 10';
  if (!isDate(values.graded_on)) errors.graded_on = 'Nepareizs datums';

  if (values.note.length > 200) errors.note = 'Piezīme var būt līdz 200 simboliem';
  return { errors, values };
}

app.post('/works/:id/grades', (req, res) => {
  const work = findWork(getId(req));
  if (!work) return notFound(res);

  const { errors, values } = validateGrade(req.body);
  if (Object.keys(errors).length) return workPage(res, 400, work, values, errors);

  // 2nd grade = labojums
  db.prepare('INSERT INTO grades (work_id, value, graded_on, note) VALUES (?, ?, ?, ?)')
    .run(work.id, Number(values.value), values.graded_on, values.note || null);
  res.redirect(`/works/${work.id}`);
});

app.get('/grades/:id/edit', (req, res) => {
  const grade = db.prepare('SELECT * FROM grades WHERE id = ?').get(getId(req));
  if (!grade) return notFound(res);
  res.render('grade-form', { grade, values: grade, errors: {} });
});

app.post('/grades/:id/edit', (req, res) => {
  const grade = db.prepare('SELECT * FROM grades WHERE id = ?').get(getId(req));
  if (!grade) return notFound(res);

  const { errors, values } = validateGrade(req.body);
  if (Object.keys(errors).length) {
    return res.status(400).render('grade-form', { grade, values, errors });
  }
  db.prepare('UPDATE grades SET value = ?, graded_on = ?, note = ? WHERE id = ?')
    .run(Number(values.value), values.graded_on, values.note || null, grade.id);
  res.redirect(`/works/${grade.work_id}`);
});

app.post('/grades/:id/delete', (req, res) => {
  const grade = db.prepare('SELECT * FROM grades WHERE id = ?').get(getId(req));
  if (!grade) return notFound(res);

  db.prepare('DELETE FROM grades WHERE id = ?').run(grade.id);
  res.redirect(`/works/${grade.work_id}`);
});

app.use((req, res) => notFound(res));

// needs all 4 arguments or express wont use it for errors
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).render('error');
});

if (require.main === module) {
  app.listen(PORT, () => console.log(`http://localhost:${PORT}`));
}

module.exports = app;
