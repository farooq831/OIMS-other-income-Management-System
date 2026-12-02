import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { BILL_MAX_BYTES, PROOF_MAX_BYTES } from '@skans/shared';
import { config } from '../config.js';
import { badRequest } from '../errors.js';

// Files are kept in memory only until their content is checked, then written with a random name.
export const proofUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PROOF_MAX_BYTES, files: 1, fields: 5, fieldSize: 200_000 },
});

// Up to 5 receipt pictures for one deposit to the accounts office.
export const receiptsUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PROOF_MAX_BYTES, files: 5, fields: 5, fieldSize: 200_000 },
});

const proofDir = path.join(config.uploadDir, 'proofs');

// Trust the bytes, not the file name or the browser's claimed type.
function detectImage(buffer) {
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: 'image/jpeg', ext: '.jpg' };
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buffer.length > 8 && png.every((b, i) => buffer[i] === b)) return { mime: 'image/png', ext: '.png' };
  return null;
}

export async function saveProof(file) {
  const kind = detectImage(file.buffer);
  if (!kind) {
    const message = 'The payment picture must be a JPG or PNG photo or screenshot.';
    throw badRequest(message, { proof: message });
  }
  await fs.mkdir(proofDir, { recursive: true });
  const name = `${crypto.randomUUID()}${kind.ext}`;
  await fs.writeFile(path.join(proofDir, name), file.buffer, { flag: 'wx' });
  return { file: name, mime: kind.mime };
}

export async function removeProof(name) {
  if (!name) return;
  await fs.rm(proofPath(name), { force: true });
}

export function proofPath(name) {
  if (!/^[0-9a-f-]{36}\.(jpg|png)$/.test(name)) throw new Error('Invalid proof file name');
  return path.join(proofDir, name);
}

// ---------- Canteen bills: a JPG or PNG picture, or a PDF, kept in the system ----------

// One optional transfer picture ("proof") and up to 5 bills ("bills", one per bill line, in the same order).
export const billUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: BILL_MAX_BYTES, files: 6, fields: 5, fieldSize: 200_000 },
}).fields([
  { name: 'proof', maxCount: 1 },
  { name: 'bills', maxCount: 5 },
]);

const billDir = path.join(config.uploadDir, 'bills');

function detectBill(buffer) {
  const image = detectImage(buffer);
  if (image) return image;
  if (buffer.length > 5 && buffer.subarray(0, 5).toString('latin1') === '%PDF-') {
    return { mime: 'application/pdf', ext: '.pdf' };
  }
  return null;
}

export async function saveBill(file) {
  const kind = detectBill(file.buffer);
  if (!kind) {
    const message = 'The bill must be a JPG or PNG picture, or a PDF.';
    throw badRequest(message, { bills: message });
  }
  await fs.mkdir(billDir, { recursive: true });
  const name = `${crypto.randomUUID()}${kind.ext}`;
  await fs.writeFile(path.join(billDir, name), file.buffer, { flag: 'wx' });
  return { file: name, mime: kind.mime };
}

export async function removeBill(name) {
  if (!name) return;
  await fs.rm(billPath(name), { force: true });
}

export function billPath(name) {
  if (!/^[0-9a-f-]{36}\.(jpg|png|pdf)$/.test(name)) throw new Error('Invalid bill file name');
  return path.join(billDir, name);
}

// ---------- Scrap Sale: the PDF of the mail attachment (PDF only), kept in the system ----------

// One "mail" PDF and, for a bank transfer, one "proof" picture.
export const scrapUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: BILL_MAX_BYTES, files: 2, fields: 5, fieldSize: 200_000 },
}).fields([
  { name: 'mail', maxCount: 1 },
  { name: 'proof', maxCount: 1 },
]);

const mailDir = path.join(config.uploadDir, 'mail');

export async function saveMail(file) {
  if (!(file.buffer.length > 5 && file.buffer.subarray(0, 5).toString('latin1') === '%PDF-')) {
    const message = 'The mail attachment must be a PDF.';
    throw badRequest(message, { mail: message });
  }
  await fs.mkdir(mailDir, { recursive: true });
  const name = `${crypto.randomUUID()}.pdf`;
  await fs.writeFile(path.join(mailDir, name), file.buffer, { flag: 'wx' });
  return { file: name, mime: 'application/pdf' };
}

export async function removeMail(name) {
  if (!name) return;
  await fs.rm(mailPath(name), { force: true });
}

export function mailPath(name) {
  if (!/^[0-9a-f-]{36}\.pdf$/.test(name)) throw new Error('Invalid mail file name');
  return path.join(mailDir, name);
}
