import { Card, PageHeader } from '../components/ui.jsx';

export default function ComingSoonPage({ title, phase }) {
  return (
    <>
      <PageHeader title={title} />
      <Card>
        <p className="text-lg text-muted">This part is not ready yet. It will be added in {phase}.</p>
      </Card>
    </>
  );
}
