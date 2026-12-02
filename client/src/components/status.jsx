import { LINE_STATUS_LABELS } from '@skans/shared';
import { Badge } from './ui.jsx';

const LINE_TONES = { booked: 'gray', with_vendor: 'blue', delivered: 'green', handed_over: 'gray' };

export const LineStatus = ({ status }) => <Badge tone={LINE_TONES[status]}>{LINE_STATUS_LABELS[status]}</Badge>;

// One label for the whole order, based on its books.
export function OrderStatus({ statuses }) {
  if (!statuses?.length) return null;
  if (statuses.length === 1) return <LineStatus status={statuses[0]} />;
  return (
    <Badge tone="blue">
      Partly {LINE_STATUS_LABELS[statuses.find((s) => s !== 'booked') ?? statuses[0]].toLowerCase()}
    </Badge>
  );
}
