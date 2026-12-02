import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import Receipt from '../components/Receipt.jsx';
import AccaReceipt from '../components/AccaReceipt.jsx';
import CanteenReceipt from '../components/CanteenReceipt.jsx';
import ScrapReceipt from '../components/ScrapReceipt.jsx';
import CbeReceipt from '../components/CbeReceipt.jsx';
import ShortReceipt from '../components/ShortReceipt.jsx';

let root;

// Puts the receipt into the hidden print area. The page size (C5) comes from the CSS in index.css.
// An ACCA sale has kind 'acca', a short-course booking has a course, a book order has lines.
export function renderReceipt(order) {
  root ??= createRoot(document.getElementById('print-root'));
  let receipt = <Receipt order={order} />;
  if (order.kind === 'acca') receipt = <AccaReceipt booking={order} />;
  else if (order.kind === 'cbe') receipt = <CbeReceipt booking={order} />;
  else if (order.kind === 'canteen') receipt = <CanteenReceipt booking={order} />;
  else if (order.kind === 'scrap') receipt = <ScrapReceipt booking={order} />;
  else if (order.course) receipt = <ShortReceipt booking={order} />;
  flushSync(() => root.render(receipt));
}

// Opens the browser's print dialog for the receipt, once the logo is ready.
export async function printReceipt(order) {
  renderReceipt(order);
  const pictures = [...document.querySelectorAll('#print-root img')];
  await Promise.all(pictures.map((img) => img.decode().catch(() => {})));
  const title = document.title;
  document.title = ' ';
  window.print();
  document.title = title;
}
