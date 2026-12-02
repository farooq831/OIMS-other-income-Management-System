// Books, course codes and students. These are shared by both campuses (no campus data in them).
import { Router } from 'express';
import { ROLES, deleteBookSchema, editBookSchema, searchSchema, vuIdSchema } from '@skans/shared';
import { PG_UNIQUE_VIOLATION, badRequest, conflict, notFound } from '../errors.js';
import { requireRole } from '../middleware/scope.js';
import { parseId, validate } from '../middleware/validate.js';
import { audit } from '../services/audit.js';

const escapeLike = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const BOOK_NOT_FOUND = 'We could not find that book. Please refresh the list.';

// One course code is one book, so a second book with the same code is refused.
const sameCodeMessage = (book, editing = false) =>
  editing
    ? `Another book already has this course code (${book.title ? `${book.course_code} — ${book.title}` : book.course_code}). To join them, delete this one and move its orders to the other book.`
    : `${book.title ? `${book.course_code} — ${book.title}` : book.course_code} is already in the list. Search for it above to edit it.`;
const bookView = (b) => ({ id: b.id, courseCode: b.course_code, title: b.title, totalPages: b.total_pages });

export function catalogRoutes({ db }) {
  const router = Router();

  // Every active book and course code, loaded once by the New Order screen so suggestions are instant.
  router.get('/books/catalog', requireRole(ROLES.STAFF, ROLES.CAMPUS_ADMIN), async (_req, res) => {
    const books = await db('books')
      .whereNull('merged_into_id')
      .orderBy(['course_code', 'title_key'])
      .select('id', 'course_code', 'title', 'total_pages');
    const courseCodes = await db('course_codes').orderBy('code').pluck('code');
    res.json({ books: books.map(bookView), courseCodes });
  });

  // Search for books and course codes (used where the full list is not loaded).
  router.get('/books/search', async (req, res) => {
    const q = String(req.query.q ?? '')
      .trim()
      .slice(0, 60);
    if (!q) return res.json({ books: [], courseCodes: [] });
    const upper = escapeLike(q.toUpperCase());
    const lower = escapeLike(q.toLowerCase().replace(/\s+/g, ' '));
    const books = await db('books')
      .whereNull('merged_into_id')
      .where((w) => w.where('course_code', 'like', `${upper}%`).orWhere('title_key', 'like', `%${lower}%`))
      .orderByRaw('(course_code = ?) DESC, course_code, title', [q.toUpperCase()])
      .limit(8)
      .select('id', 'course_code', 'title', 'total_pages');
    const courseCodes = await db('course_codes')
      .where('code', 'like', `${upper}%`)
      .orderBy('code')
      .limit(8)
      .pluck('code');
    res.json({
      books: books.map(bookView),
      courseCodes,
    });
  });

  router.get('/books', requireRole(ROLES.CAMPUS_ADMIN), async (req, res) => {
    const { q, page, pageSize } = validate(searchSchema, req.query);
    const base = db('books as b').whereNull('b.merged_into_id');
    if (q) {
      base.where((w) =>
        w
          .where('b.course_code', 'like', `${escapeLike(q.toUpperCase())}%`)
          .orWhere('b.title_key', 'like', `%${escapeLike(q.toLowerCase())}%`),
      );
    }
    // Books whose pages are not filled in yet (their receipts cannot show the full book price).
    const [{ missing }] = await db('books')
      .whereNull('merged_into_id')
      .whereNull('total_pages')
      .count({ missing: '*' });
    if (req.query.missingPages === '1') base.whereNull('b.total_pages');
    const [{ count }] = await base.clone().count({ count: '*' });
    const rows = await base
      .orderBy(['b.course_code', 'b.title_key'])
      .limit(pageSize)
      .offset((page - 1) * pageSize)
      .select(
        'b.id',
        'b.course_code',
        'b.title',
        'b.total_pages',
        'b.created_at',
        db.raw('(SELECT count(*) FROM order_lines WHERE book_id = b.id) AS used'),
      );
    res.json({
      total: Number(count),
      missingPages: Number(missing),
      page,
      pageSize,
      items: rows.map((b) => ({
        ...bookView(b),
        createdAt: b.created_at,
        used: b.used,
      })),
    });
  });

  // Add a book before anyone orders it (staff can still add books while taking an order).
  router.post('/books', requireRole(ROLES.CAMPUS_ADMIN), async (req, res) => {
    const input = validate(editBookSchema, req.body);
    const title = input.title.replace(/\s+/g, ' ');
    try {
      const book = await db.transaction(async (trx) => {
        // One course code is one book. The lock stops two people adding the same code at the same moment.
        await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`book:${input.courseCode}`]);
        const same = await trx('books').where({ course_code: input.courseCode }).whereNull('merged_into_id').first();
        if (same) throw conflict(sameCodeMessage(same));
        const [row] = await trx('books')
          .insert({
            course_code: input.courseCode,
            title,
            total_pages: input.totalPages ?? null,
            created_by: req.user.id,
          })
          .returning('*');
        await audit(trx, {
          req,
          action: 'book_created',
          entityType: 'book',
          entityId: row.id,
          after: { courseCode: row.course_code, title: row.title, totalPages: row.total_pages },
        });
        return row;
      });
      res.status(201).json({ book: bookView(book) });
    } catch (err) {
      if (err.code === PG_UNIQUE_VIOLATION) {
        throw conflict('This book is already in the list. Search for it above to edit it.');
      }
      throw err;
    }
  });

  // Fix a book's course code, title or page count. Orders already taken keep the code and title
  // printed on their receipts; new orders use the corrected book.
  router.put('/books/:id', requireRole(ROLES.CAMPUS_ADMIN), async (req, res) => {
    const id = parseId(req.params.id, BOOK_NOT_FOUND);
    const input = validate(editBookSchema, req.body);
    const title = input.title.replace(/\s+/g, ' ');
    try {
      const book = await db.transaction(async (trx) => {
        await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`book:${input.courseCode}`]);
        const before = await trx('books').where({ id }).whereNull('merged_into_id').forUpdate().first();
        if (!before) throw notFound(BOOK_NOT_FOUND);
        const same = await trx('books')
          .where({ course_code: input.courseCode })
          .whereNull('merged_into_id')
          .whereNot({ id })
          .first();
        if (same) throw conflict(sameCodeMessage(same, true));
        const [row] = await trx('books')
          .where({ id })
          .update({ course_code: input.courseCode, title, total_pages: input.totalPages ?? null })
          .returning('*');
        await audit(trx, {
          req,
          action: 'book_edited',
          entityType: 'book',
          entityId: id,
          before: { courseCode: before.course_code, title: before.title, totalPages: before.total_pages },
          after: { courseCode: row.course_code, title: row.title, totalPages: row.total_pages },
        });
        return row;
      });
      res.json({ book: bookView(book) });
    } catch (err) {
      if (err.code === PG_UNIQUE_VIOLATION) {
        throw conflict(
          'Another book already has this course code and title. To join them, delete this one and move its orders to the other book.',
        );
      }
      throw err;
    }
  });

  // Delete a book. A book that is on orders cannot simply disappear (order history must stay), so its
  // orders are moved to the correct book chosen by the admin, and the wrong one is hidden.
  router.delete('/books/:id', requireRole(ROLES.CAMPUS_ADMIN), async (req, res) => {
    const id = parseId(req.params.id, BOOK_NOT_FOUND);
    const { moveToBookId } = validate(deleteBookSchema, req.body ?? {});
    if (moveToBookId === id) throw badRequest('Choose a different book to move the orders to.');
    const result = await db.transaction(async (trx) => {
      const book = await trx('books').where({ id }).whereNull('merged_into_id').forUpdate().first();
      if (!book) throw notFound(BOOK_NOT_FOUND);
      const [{ used }] = await trx('order_lines').where({ book_id: id }).count({ used: '*' });
      const removed = { id, courseCode: book.course_code, title: book.title };

      if (Number(used) === 0) {
        // Old duplicates already joined into this book have no orders left either; remove them too.
        await trx('books').where({ merged_into_id: id }).del();
        await trx('books').where({ id }).del();
        await audit(trx, { req, action: 'book_deleted', entityType: 'book', entityId: id, before: removed });
        return { deleted: true, moved: 0 };
      }

      if (!moveToBookId) {
        const message = `This book is on ${used} order${Number(used) === 1 ? '' : 's'}. Choose the correct book to move ${Number(used) === 1 ? 'it' : 'them'} to.`;
        throw conflict(message, { moveToBookId: message, used: String(used) });
      }
      const into = await trx('books').where({ id: moveToBookId }).whereNull('merged_into_id').forUpdate().first();
      if (!into) throw notFound('The book to move the orders to no longer exists. Please refresh the list.');
      const moved = await trx('order_lines').where({ book_id: id }).update({ book_id: into.id });
      await trx('books').where({ merged_into_id: id }).update({ merged_into_id: into.id });
      await trx('books').where({ id }).update({ merged_into_id: into.id });
      await audit(trx, {
        req,
        action: 'book_deleted',
        entityType: 'book',
        entityId: id,
        before: removed,
        after: { ordersMovedTo: { id: into.id, courseCode: into.course_code, title: into.title } },
        details: { orderLinesMoved: moved },
      });
      return { deleted: true, moved };
    });
    res.json(result);
  });

  // Known student for autofill. VU ID is the key shared by both campuses.
  router.get('/students/:vuId', requireRole(ROLES.STAFF, ROLES.CAMPUS_ADMIN), async (req, res) => {
    const vuId = validate(vuIdSchema, req.params.vuId);
    const s = await db('students').where({ vu_id: vuId }).first('vu_id', 'name', 'phone');
    if (!s) throw notFound('New student.');
    res.json({ student: { vuId: s.vu_id, name: s.name, phone: s.phone } });
  });

  return router;
}
