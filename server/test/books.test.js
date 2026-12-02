import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, login, makeContext, newOrder } from './helpers.js';

const { app, db } = makeContext();
let staff, admin;
beforeAll(async () => {
  staff = await login(app, 'zitm_staff', PASSWORD);
  admin = await login(app, 'zitm_admin', PASSWORD);
});
afterAll(() => db.destroy());

const tag = () => crypto.randomInt(10000, 99999);
const orderWith = async (courseCode, title, extra = {}) =>
  (await staff.post('/api/orders', newOrder({ lines: [{ courseCode, title, pageRanges: '1-5', ...extra }] }))).body
    .order;

describe('books (campus admin)', () => {
  it('remembers the pages in a new book and offers them in the catalog', async () => {
    const code = `PG${tag()}`;
    await orderWith(code, 'Paged Book', { bookTotalPages: 320 });
    const catalog = (await staff.get('/api/books/catalog')).body.books;
    expect(catalog.find((b) => b.courseCode === code)).toMatchObject({ title: 'Paged Book', totalPages: 320 });
  });

  it('takes an order with no title and reuses that untitled book next time', async () => {
    const code = `NT${tag()}`;
    const first = await orderWith(code, '');
    const second = await orderWith(code, undefined);
    expect(first.lines[0].title).toBe('');
    expect(second.lines[0].title).toBe('');
    const found = (await admin.get(`/api/books?q=${code}`)).body.items;
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ courseCode: code, title: '' });
  });

  it('adds a book from the Books page, refuses a duplicate, and only for the campus admin', async () => {
    const code = `AD${tag()}`;
    const res = await admin.post('/api/books', {
      courseCode: code.toLowerCase(),
      title: '  New   Book ',
      totalPages: 200,
    });
    expect(res.status).toBe(201);
    expect(res.body.book).toMatchObject({ courseCode: code, title: 'New Book', totalPages: 200 });
    expect((await staff.get('/api/books/catalog')).body.books.some((b) => b.courseCode === code)).toBe(true);
    expect((await admin.post('/api/books', { courseCode: code, title: 'new book', totalPages: 200 })).status).toBe(409);
    expect((await admin.post('/api/books', { courseCode: `${code}B`, totalPages: 50 })).status).toBe(201); // title is optional
    // The pages in the book are always needed when the admin adds a book.
    const noPages = await admin.post('/api/books', { courseCode: `${code}N`, title: 'No pages' });
    expect(noPages.status).toBe(400);
    expect(noPages.body.error.message).toMatch(/pages in the book/);
    expect((await admin.post('/api/books', { courseCode: '', totalPages: 10 })).status).toBe(400);
    expect((await staff.post('/api/books', { courseCode: `${code}C` })).status).toBe(403);
    const log = await db('audit_log')
      .where({ action: 'book_created', entity_id: String(res.body.book.id) })
      .first();
    expect(log.after.courseCode).toBe(code);
  });

  it('edits code, title and pages; old orders keep what was printed', async () => {
    const code = `ED${tag()}`;
    const order = await orderWith(code, 'Speling Mistake');
    const book = (await admin.get(`/api/books?q=${code}`)).body.items[0];
    const res = await admin.put(`/api/books/${book.id}`, {
      courseCode: `${code}x`.toLowerCase(),
      title: '  Spelling   Fixed ',
      totalPages: 150,
    });
    expect(res.status).toBe(200);
    expect(res.body.book).toMatchObject({ courseCode: `${code}X`, title: 'Spelling Fixed', totalPages: 150 });
    expect((await staff.get(`/api/orders/${order.id}`)).body.order.lines[0].title).toBe('Speling Mistake');
    const log = await db('audit_log')
      .where({ action: 'book_edited', entity_id: String(book.id) })
      .first();
    expect(log.before.title).toBe('Speling Mistake');
  });

  it('one course code is one book: no duplicate from the Books page or at the counter', async () => {
    const code = `DU${tag()}`;
    const first = await orderWith(code, 'First Title');
    // Staff typing the same code with another title use the book that is already there.
    const again = await orderWith(code.toLowerCase(), 'Another Title');
    expect(again.lines[0]).toMatchObject({ courseCode: code, title: 'First Title' });
    expect((await admin.get(`/api/books?q=${code}`)).body.items).toHaveLength(1);
    // The admin cannot add the same code again, with any title.
    const add = await admin.post('/api/books', { courseCode: code, title: 'Different', totalPages: 50 });
    expect(add.status).toBe(409);
    expect(add.body.error.message).toMatch(/already in the list/);
    expect((await admin.get(`/api/books?q=${code}`)).body.items).toHaveLength(1);
    expect(first.lines[0].title).toBe('First Title');
  });

  it('refuses an edit that gives a book the course code of another book', async () => {
    const codeA = `DA${tag()}`;
    const codeB = `DB${tag()}`;
    await orderWith(codeA, 'First');
    await orderWith(codeB, 'Second');
    const second = (await admin.get(`/api/books?q=${codeB}`)).body.items[0];
    const res = await admin.put(`/api/books/${second.id}`, { courseCode: codeA, title: 'Second', totalPages: 10 });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/Another book already has this course code/);
  });

  it('a book on orders needs the correct book to move them to (for a wrong code)', async () => {
    const wrongCode = `MV${tag()}`;
    const rightCode = `MR${tag()}`;
    await orderWith(wrongCode, 'Wrong Title');
    await db('books').insert({ course_code: rightCode, title: 'Right Title', created_by: admin.user.id });
    const wrong = (await admin.get(`/api/books?q=${wrongCode}`)).body.items[0];
    const right = (await admin.get(`/api/books?q=${rightCode}`)).body.items[0];
    const refused = await admin.delete(`/api/books/${wrong.id}`, {});
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toMatch(/is on 1 order/);
    const ok = await admin.delete(`/api/books/${wrong.id}`, { moveToBookId: right.id });
    expect(ok.body).toEqual({ deleted: true, moved: 1 });
    const after = (await admin.get(`/api/books?q=${rightCode}`)).body.items;
    expect(after.map((b) => b.title)).toEqual(['Right Title']);
    expect(after[0].used).toBe(1);
  });

  it('the database itself refuses a second book with the same course code', async () => {
    const code = `DB${tag()}`;
    await db('books').insert({ course_code: code, title: 'First', created_by: admin.user.id });
    await expect(db('books').insert({ course_code: code, title: 'Second', created_by: admin.user.id })).rejects.toThrow(
      /books_one_per_course_code/,
    );
  });
  it('really removes a book with no orders', async () => {
    const code = `RM${tag()}`;
    const [row] = await db('books')
      .insert({ course_code: code, title: 'Never Used', created_by: admin.user.id })
      .returning('id');
    const res = await admin.delete(`/api/books/${row.id}`, {});
    expect(res.body).toEqual({ deleted: true, moved: 0 });
    expect(await db('books').where({ id: row.id }).first()).toBeUndefined();
  });
});
