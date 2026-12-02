import { badRequest } from '../errors.js';

// The NUL character (code 0) cannot be stored in the database and used to cause a server error (500). It is never
// wanted in typed text, so any input that has it is refused with a plain message, in one place for every module.
const hasNul = (v) =>
  typeof v === 'string'
    ? v.includes('\u0000')
    : Array.isArray(v)
      ? v.some(hasNul)
      : v !== null && typeof v === 'object'
        ? Object.entries(v).some(([k, x]) => k.includes('\u0000') || hasNul(x))
        : false;

// Parses input with a shared zod schema. On failure: 400 with one plain message per field.
export function validate(schema, data) {
  if (hasNul(data)) throw badRequest('Please remove the unusual characters from the text and try again.');
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const fields = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join('.') || '_';
    fields[key] ??= issue.message;
  }
  const first = result.error.issues[0]?.message ?? 'Please check the form.';
  throw badRequest(first, fields);
}

export function parseId(value, message = 'We could not find that.') {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw badRequest(message);
  return id;
}
